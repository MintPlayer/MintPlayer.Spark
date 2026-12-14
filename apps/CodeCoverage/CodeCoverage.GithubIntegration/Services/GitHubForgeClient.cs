using CodeCoverage.Entities;
using CodeCoverage.Forge;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.Logging;

namespace CodeCoverage.Services;

/// <summary>
/// The GitHub implementation of <see cref="IForgeClient"/>: resolves the App installation for a
/// repository, then delegates to the GitHub-specific diff and content services.
/// </summary>
/// <remarks>
/// <para>
/// The installation lookup used to live at every call site — five copies of "if the repository has
/// an account, load it and read its InstallationId". It lives here now, once, and is memoized per
/// request because the feedback pipeline asks for access and then immediately performs two or three
/// reads against the same repository.
/// </para>
/// <para>
/// A null installation is not an error. Public repositories are readable through
/// <c>raw.githubusercontent.com</c> with no credential at all, which is why the read methods still
/// pass a nullable installation id down rather than refusing early — only callers that need to
/// *write* (the feedback pipeline) treat its absence as terminal, and they ask
/// <see cref="CheckAccessAsync"/> first.
/// </para>
/// </remarks>
[Register(typeof(IForgeClient), ServiceLifetime.Scoped)]
public partial class GitHubForgeClient : IForgeClient
{
    [Inject] private readonly IGitHubDiffService diffService;
    [Inject] private readonly IGitHubContentService contentService;
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly MintPlayer.Spark.Webhooks.GitHub.Services.IGitHubInstallationService installationService;
    [Inject] private readonly ILogger<GitHubForgeClient> logger;

    /// <summary>Per-request memo, keyed by repository document id. Null value means "resolved, and there is none".</summary>
    private readonly Dictionary<string, long?> installations = [];

    public EForgeProvider Provider => EForgeProvider.GitHub;

    public async Task<ForgeAccess> CheckAccessAsync(Repository repository, CancellationToken cancellationToken = default)
    {
        var installationId = await ResolveInstallationAsync(repository, cancellationToken);
        return installationId is null
            ? ForgeAccess.No("No GitHub App installation for this repository.")
            : ForgeAccess.Yes;
    }

    public async Task<CommitComparison?> CompareAsync(Repository repository, string baseRef, string headSha, CancellationToken cancellationToken = default)
        => await diffService.CompareAsync(
            repository, await ResolveInstallationAsync(repository, cancellationToken), baseRef, headSha, cancellationToken);

    public async Task<string?> GetFirstParentAsync(Repository repository, string sha, CancellationToken cancellationToken = default)
        => await diffService.GetFirstParentAsync(
            repository, await ResolveInstallationAsync(repository, cancellationToken), sha, cancellationToken);

    public async Task<string?> GetFileContentAsync(Repository repository, string sha, string path, CancellationToken cancellationToken = default)
        => await contentService.GetFileContentAsync(
            repository, await ResolveInstallationAsync(repository, cancellationToken), sha, path, cancellationToken);

    /// <inheritdoc />
    /// <remarks>
    /// Deliberately requires an installation rather than falling back to the App JWT, although the
    /// JWT can read a public repository's pull requests. The fork-upload design requires the app
    /// installed on the target repository, and an implicit anonymous fallback here would quietly
    /// undo that: the endpoint would start answering for repositories whose owner never installed
    /// anything, which is the consent the installation represents.
    /// </remarks>
    public async Task<ForgePullRequest?> GetPullRequestAsync(Repository repository, int number, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(repository);

        var installationId = await ResolveInstallationAsync(repository, cancellationToken);
        if (installationId is null)
        {
            logger.LogDebug("No installation for {FullName}; cannot read pull request #{Number}.",
                repository.FullName, number);
            return null;
        }

        try
        {
            var client = await installationService.CreateInstallationClientAsync(installationId.Value);
            var pull = await client.PullRequest.Get(repository.OwnerLogin, repository.Name, number);

            return new ForgePullRequest(
                Number: pull.Number,
                HeadSha: pull.Head.Sha,
                // GitHub reports the head branch bare here, unlike the `ref` on a push payload.
                HeadRef: pull.Head.Ref,
                // ⚠️ Null when the fork was deleted after the pull request was opened. Carried
                // through as null rather than coalesced to the base id, because `IsFromFork` must
                // read "cannot tell" as "fork" and coalescing would make it read the opposite.
                HeadRepositoryId: pull.Head.Repository?.Id,
                BaseRef: pull.Base.Ref,
                BaseRepositoryId: pull.Base.Repository.Id,
                BaseRepositoryDefaultBranch: pull.Base.Repository.DefaultBranch,
                IsOpen: pull.State.Value == Octokit.ItemState.Open)
            {
                BaseSha = pull.Base.Sha,
                HeadRepositoryFullName = pull.Head.Repository?.FullName,
                MaintainerCanModify = pull.MaintainerCanModify ?? false,
                IsDraft = pull.Draft,
                AuthorLogin = pull.User?.Login,
                MergeableState = pull.MergeableState?.StringValue,
                Title = pull.Title,
                Body = pull.Body,
            };
        }
        catch (Octokit.NotFoundException)
        {
            // A number that does not exist, or a repository this installation can no longer see.
            // Both are "no" to the caller, and neither should be distinguishable from outside.
            return null;
        }
        catch (Exception ex)
        {
            // Rate limited, GitHub down, credential broken. ⚠️ Not knowing must not read as a pass:
            // the fork-upload path treats null as a refusal, which is why this returns null rather
            // than rethrowing into a 500 that would invite a retry loop against GitHub.
            logger.LogWarning(ex, "Could not read pull request #{Number} on {FullName}.",
                number, repository.FullName);
            return null;
        }
    }

    /// <summary>
    /// The repository's owning account's installation id, or null when the repository has no
    /// account or the account has no installation.
    /// </summary>
    /// <remarks>
    /// Memoized including the null result, so a repository with no installation does not re-load
    /// the account document on every read within a request.
    /// </remarks>
    /// <remarks>
    /// Two requests: the branch, for the commit it points at, then that commit's tree with
    /// <c>?recursive=1</c>. Listing by the commit sha rather than the branch name pins the snapshot
    /// the caller then reads files from. GitHub truncates a recursive listing beyond 100,000 entries
    /// or 7 MB and says so in <c>truncated</c>, which is passed through rather than hidden.
    /// <para>
    /// ⚠️ Installation only. Public repositories have an anonymous fallback for file content, but
    /// not here: an anonymous tree listing spends the 60-requests-per-hour per-IP budget the whole
    /// server shares, and a repository we are not installed on has nothing to scan for anyway.
    /// </para>
    /// </remarks>
    public async Task<ForgeTree?> GetTreeAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(repository);

        var installationId = await ResolveInstallationAsync(repository, cancellationToken);
        if (installationId is null)
        {
            logger.LogDebug("No installation for {FullName}; cannot list its tree.", repository.FullName);
            return null;
        }

        try
        {
            var client = await installationService.CreateInstallationClientAsync(installationId.Value);
            var head = await client.Repository.Branch.Get(repository.GitHubId, branch);
            var tree = await client.Git.Tree.GetRecursive(repository.GitHubId, head.Commit.Sha);

            var entries = tree.Tree
                .Where(item => item.Type.StringValue == "blob")
                .Select(item => new ForgeTreeEntry(item.Path, item.Size))
                .ToList();

            return new ForgeTree(head.Commit.Sha, tree.Sha, entries, tree.Truncated);
        }
        catch (Octokit.NotFoundException)
        {
            // A branch that no longer exists, an empty repository (no commits, so no tree), or one
            // this installation can no longer see. All three mean "nothing to list".
            logger.LogInformation("No tree for {FullName}@{Branch}: not found.", repository.FullName, branch);
            return null;
        }
        catch (Octokit.ApiException ex)
        {
            // P16: only a 404 is an absence. A throttled tree read is a 403 (R37's capture a2), and answering it with null
            // built the onboarding pull request from an empty tree; every other failure is thrown, neutrally, for a retry.
            throw ForgeFailure(ex, $"the tree of {repository.FullName}@{branch}");
        }
    }

    /// <summary>
    /// An Octokit failure other than a 404, as the neutral exception: a rate limit is a <see cref="ForgeRequestException"/>
    /// (429) carrying the <see cref="ForgeRateLimitedException"/> (D-O1), a 401 or a permission 403 a
    /// <see cref="ForgeAccessDeniedException"/>, anything else a <see cref="ForgeRequestException"/>.
    /// </summary>
    internal static Exception ForgeFailure(Octokit.ApiException ex, string what)
    {
        if (GitHubRateLimits.FromOctokit(ex, DateTimeOffset.UtcNow, what) is { } limited)
            return new ForgeRequestException($"GitHub rate limit reached reading {what}.", 429, limited);
        return ex.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden
            ? new ForgeAccessDeniedException($"GitHub refused {what}: {ex.Message}")
            : new ForgeRequestException($"GitHub answered {(int)ex.StatusCode} reading {what}: {ex.Message}", (int)ex.StatusCode, ex);
    }

    /// <inheritdoc />
    /// <remarks>
    /// <para>
    /// The installation token as the password of <c>x-access-token</c>, which is how GitHub accepts
    /// an App installation token over https. A public repository with no installation is cloned
    /// anonymously (D6); a private one with no installation has no path at all.
    /// </para>
    /// <para>
    /// ⚠️ The clone URL is composed from <see cref="Repository.FullName"/>, which came from GitHub,
    /// and is still checked against GitHub's own name grammar before it is used, so a document
    /// written by something else can never steer the clone at another host or path.
    /// </para>
    /// </remarks>
    /// <summary>
    /// The least lifetime a token handed to a git process must have left: the installed fetch quota
    /// (<c>CommitGraph:Installed:TimeoutSeconds</c>, 600 s) plus the 60 s call margin, with room to spare.
    /// GitHub issues tokens for an hour, so a quota raised past ~45 minutes cannot be covered.
    /// </summary>
    internal static readonly TimeSpan GitAccessMinLifetime = TimeSpan.FromMinutes(15);

    public async Task<ForgeGitAccess?> GetGitAccessAsync(Repository repository, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(repository);
        if (!GitHubFullName().IsMatch(repository.FullName)) return null;

        var cloneUrl = $"https://github.com/{repository.FullName}.git";
        if (await ResolveInstallationAsync(repository, cancellationToken) is { } installationId)
        {
            // The token comes from the shared cache, which by default serves one with only 60 s left; the
            // sidecar holds it for the whole clone. Ask for enough life to outlast the installed quota.
            var token = await installationService.GetInstallationTokenAsync(installationId, GitAccessMinLifetime, cancellationToken);
            return new ForgeGitAccess(cloneUrl, "x-access-token", token, $"github:{installationId}");
        }

        return repository.IsPrivate ? null : ForgeGitAccess.Anonymous(cloneUrl);
    }

    /// <summary>
    /// <c>owner/name</c> as GitHub allows them: an owner of letters, digits and single hyphens, a
    /// name of letters, digits, <c>.</c>, <c>_</c> and <c>-</c> that is not <c>.</c> or <c>..</c>.
    /// </summary>
    [System.Text.RegularExpressions.GeneratedRegex(@"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$")]
    internal static partial System.Text.RegularExpressions.Regex GitHubFullName();

    private async Task<long?> ResolveInstallationAsync(Repository repository, CancellationToken cancellationToken)
    {
        if (!repository.Id.IsEmpty && installations.TryGetValue(repository.Id.Value, out var memoized))
            return memoized;

        long? installationId = null;
        if (repository.Account is not null)
            installationId = (await session.LoadAsync<Account>(repository.Account, cancellationToken))?.InstallationId;

        if (!repository.Id.IsEmpty)
            installations[repository.Id.Value] = installationId;

        return installationId;
    }

    /// <inheritdoc />
    /// <remarks>
    /// The three outcomes are logged apart on purpose. Collapsing them is how a permanently dead
    /// feature looks healthy: a missing <c>contents: write</c> is not a transient fault, and
    /// "already gone" is not a failure at all.
    /// </remarks>
    public async Task DeleteBranchAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
    {
        var installationId = await ResolveInstallationAsync(repository, cancellationToken);
        if (installationId is null)
        {
            logger.LogWarning("No installation for {FullName}; cannot delete branch {Branch}.",
                repository.FullName, branch);
            return;
        }

        try
        {
            var client = await installationService.CreateInstallationClientAsync(installationId.Value);
            await client.Git.Reference.Delete(repository.OwnerLogin, repository.Name, $"heads/{branch}");
            logger.LogInformation("Deleted branch {Owner}/{Repo}:{Branch}.",
                repository.OwnerLogin, repository.Name, branch);
        }
        catch (Octokit.ApiException ex) when (ex.StatusCode == System.Net.HttpStatusCode.Forbidden)
        {
            // Almost always a `contents` permission raised after the installation was created and
            // never accepted — in which case the feature is inert everywhere, not just here, and
            // still looks enabled in the UI.
            //
            // Caught on StatusCode rather than ForbiddenException because Octokit raises a bare
            // ApiException for some 403s.
            logger.LogError(ex,
                "Not permitted to delete branch {Owner}/{Repo}:{Branch}. The GitHub App installation "
                + "is missing `contents: write` — a raised permission must be accepted per "
                + "installation before branch deletion can work.",
                repository.OwnerLogin, repository.Name, branch);
        }
        catch (Octokit.NotFoundException)
        {
            // Usually a race with GitHub's own delete_branch_on_merge, or a hand deletion — the
            // intended state is reached either way.
            //
            // ⚠️ But not always: GitHub answers 404 rather than 403 for some refs a token may not
            // write, so this arm can also be a permission failure wearing the wrong status. The
            // message says both, because logging "already gone" at Information for a permission
            // problem is how a dead feature looks healthy.
            logger.LogInformation(
                "Branch {Owner}/{Repo}:{Branch} was already gone, or the installation may not write it.",
                repository.OwnerLogin, repository.Name, branch);
        }
        catch (Exception ex)
        {
            // Never throws: this runs after the merge has landed, and failing the caller would cost
            // the event and change nothing about the merge.
            logger.LogWarning(ex, "Failed to delete branch {Owner}/{Repo}:{Branch}.",
                repository.OwnerLogin, repository.Name, branch);
        }
    }

    /// <inheritdoc />
    /// <remarks>GitHub's <c>protected</c> flag is true for a ruleset as well as for classic protection (measured 2026-12-14).</remarks>
    public async Task<bool> IsBranchProtectedAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
    {
        try
        {
            if (await ResolveInstallationAsync(repository, cancellationToken) is not { } installationId) return true;
            var client = await installationService.CreateInstallationClientAsync(installationId);
            return (await client.Repository.Branch.Get(repository.OwnerLogin, repository.Name, branch)).Protected;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not read whether {Owner}/{Repo}:{Branch} is protected; taking it as protected.",
                repository.OwnerLogin, repository.Name, branch);
            return true;
        }
    }

    /// <inheritdoc />
    /// <remarks>
    /// One at a time, and on to the next after a failure: each one that moved is saved, whatever happens to the branch. A
    /// second run finds only those that are still on the old base, so nothing is moved or commented on twice. GitHub answers
    /// 422 when the same head already has a pull request into the new base.
    /// </remarks>
    public async Task<bool> RetargetPullRequestsAsync(Repository repository, string fromBranch, string toBranch, string comment, CancellationToken cancellationToken = default)
    {
        Octokit.IGitHubClient client;
        IReadOnlyList<Octokit.PullRequest> dependents;
        try
        {
            if (await ResolveInstallationAsync(repository, cancellationToken) is not { } installationId) return false;
            client = await installationService.CreateInstallationClientAsync(installationId);
            dependents = await client.PullRequest.GetAllForRepository(repository.OwnerLogin, repository.Name,
                new Octokit.PullRequestRequest { State = Octokit.ItemStateFilter.Open, Base = fromBranch });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Could not list the pull requests based on {Owner}/{Repo}:{Branch}.",
                repository.OwnerLogin, repository.Name, fromBranch);
            return false;
        }

        var allMoved = true;
        foreach (var number in dependents.Select(dependent => dependent.Number))
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await client.PullRequest.Update(repository.OwnerLogin, repository.Name, number, new Octokit.PullRequestUpdate { Base = toBranch });
                logger.LogInformation("Moved {Owner}/{Repo}#{Number} from {From} to {To}.",
                    repository.OwnerLogin, repository.Name, number, fromBranch, toBranch);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                allMoved = false;
                logger.LogWarning(ex, "Could not move {Owner}/{Repo}#{Number} from {From} to {To}.",
                    repository.OwnerLogin, repository.Name, number, fromBranch, toBranch);
                continue;
            }

            try
            {
                await client.Issue.Comment.Create(repository.OwnerLogin, repository.Name, number, comment);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Could not comment on the moved {Owner}/{Repo}#{Number}.", repository.OwnerLogin, repository.Name, number);
            }
        }

        return allMoved;
    }
}
