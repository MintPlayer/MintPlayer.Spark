using CodeCoverage.Entities;
using CodeCoverage.Forge;

namespace CodeCoverage.Tests.Services;

/// <summary>
/// The forge without a forge: answers from a script, or (default) with null — the exact shape a
/// repository with no API access produces, which is what most tests want so the resolver falls
/// through to the walk.
/// </summary>
/// <remarks>
/// <para>
/// Named for the diff it scripts rather than for the interface it implements, because that is what
/// every test using it cares about. It also stands in for file-content reads, which return null
/// unless scripted: a test that wants no <c>coverage.yml</c> gets exactly that, the overwhelmingly
/// common case.
/// </para>
/// <para>
/// <b>It is also its own resolver.</b> Production code selects an integration per repository
/// through <see cref="IForgeIntegrationResolver"/>; a test has exactly one forge and no interest in
/// selection, so implementing both lets a call site keep passing a single
/// <c>new ScriptedDiffService()</c> and get the same object back from every lookup. The selection
/// logic itself is tested against the real resolver, not here.
/// </para>
/// </remarks>
public sealed class ScriptedDiffService(CommitComparison? comparison = null)
    : IForgeIntegration, IForgeIntegrationResolver
{
    public List<(string BaseRef, string HeadSha)> Calls { get; } = [];

    /// <summary>Scripted git parents by sha; anything unlisted answers null (no API path).</summary>
    public Dictionary<string, string> Parents { get; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Scripted file content keyed by <c>{sha}/{path}</c>; anything unlisted answers null.</summary>
    public Dictionary<string, string> Files { get; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Owners the scripted viewer may manage. Empty unless a test says otherwise.</summary>
    public List<ForgeOwner> Owners { get; } = [];

    /// <summary>
    /// Scripted pull requests by number; anything unlisted answers null.
    /// </summary>
    /// <remarks>
    /// ⚠ Null is a REFUSAL in this contract, not an absence — the fork-upload path treats it as
    /// "cannot accept". So the default of "no pull requests scripted" makes a test that forgot to
    /// script one fail closed, which is the direction a security test should fail in.
    /// </remarks>
    public Dictionary<int, ForgePullRequest> PullRequests { get; } = [];

    /// <summary>
    /// Whether the scripted forge claims a usable credential. Defaults to true so the feedback
    /// pipeline proceeds past its access check; set false to exercise the Unavailable branch.
    /// </summary>
    public bool AccessAvailable { get; set; } = true;

    public Task<ForgePullRequest?> GetPullRequestAsync(Repository repository, int number, CancellationToken cancellationToken = default)
        => Task.FromResult(PullRequests.TryGetValue(number, out var pull) ? pull : null);

    /// <summary>Accounts this scripted forge was asked to reconcile, in order, for assertions.</summary>
    public List<string> Reconciled { get; } = [];

    public Task ReconcileAsync(Account account, CancellationToken cancellationToken = default)
    {
        Reconciled.Add(account.Id.IsEmpty ? account.OwnerKey : account.Id.Value);
        return Task.CompletedTask;
    }

    /// <summary>Statuses published against this forge, in order, for assertions.</summary>
    public List<(string Sha, string Name, ForgeVerdict Verdict)> Statuses { get; } = [];

    /// <summary>Comments published against this forge, in order, for assertions.</summary>
    public List<(int PullRequestNumber, string Sha, string Body)> Comments { get; } = [];

    /// <summary>
    /// The forge this stands in for. Settable, and GitHub unless a test says otherwise: almost
    /// every test has one forge and does not care which, but a test about the boundary BETWEEN
    /// forges needs two of these and they must disagree.
    /// </summary>
    public EForgeProvider Provider { get; set; } = EForgeProvider.GitHub;

    /// <summary>What this forge declares. Settable: the merge queue's tests stand it in for GitHub, check buttons included.</summary>
    public EForgeCapability[] Capabilities { get; set; } = [EForgeCapability.Statuses, EForgeCapability.Comments, EForgeCapability.GitMirror];

    /// <summary>
    /// What <see cref="GetGitAccessAsync"/> answers, per repository document id; a repository not
    /// listed gets anonymous access to a made-up clone URL. Null in the map means "no path".
    /// </summary>
    /// <remarks>Keyed ignoring case: a loaded repository's id is lower case, the tests name it in its legacy casing (#536 D7).</remarks>
    public Dictionary<string, ForgeGitAccess?> GitAccess { get; } = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>How many times git access was asked for.</summary>
    public int GitAccessCalls { get; private set; }

    /// <summary>When set, <see cref="GetGitAccessAsync"/> throws it: an App credential the forge refused.</summary>
    public Exception? GitAccessFailure { get; set; }

    public Task<ForgeGitAccess?> GetGitAccessAsync(Repository repository, CancellationToken cancellationToken = default)
    {
        GitAccessCalls++;
        if (GitAccessFailure is not null) return Task.FromException<ForgeGitAccess?>(GitAccessFailure);
        return Task.FromResult(!repository.Id.IsEmpty && GitAccess.TryGetValue(repository.Id.Value, out var access)
            ? access
            : ForgeGitAccess.Anonymous($"https://forge.example.invalid/{repository.FullName}.git"));
    }

    // ── IForgeIntegrationResolver: one forge, so every lookup is the same object ─────────────────

    public IForgeIntegration? For(EForgeProvider provider) => provider == Provider ? this : null;

    public IForgeIntegration For(Repository repository) => this;

    public IReadOnlyList<IForgeIntegration> All => [this];

    public Task<IReadOnlyList<EForgeProvider>> GetLinkedProvidersAsync(CancellationToken cancellationToken = default)
        => Task.FromResult<IReadOnlyList<EForgeProvider>>([Provider]);

    // ── IForgeIntegration ────────────────────────────────────────────────────────────────────────

    /// <summary>The credential health this forge reports. Defaults to healthy.</summary>
    public EForgeCredentialState State { get; set; } = EForgeCredentialState.Ok;

    public Task<ForgeVisibility> GetVisibilityAsync(CancellationToken cancellationToken = default)
        => Task.FromResult(new ForgeVisibility([.. Owners], State));

    public Task<ForgeOwner[]> GetAllowedOwnersAsync(CancellationToken cancellationToken = default)
        => Task.FromResult<ForgeOwner[]>([.. Owners]);

    public Task<bool> IsOwnerAllowedAsync(ForgeOwner owner, CancellationToken cancellationToken = default)
        => Task.FromResult(Owners.Any(o => o.Matches(owner)));

    /// <summary>
    /// Owners the scripted viewer MANAGES (R39, D-O12); null (the default) means every one of <see cref="Owners"/>, which is
    /// what tests written before the two questions split assumed. Script it to model a read-only organization member.
    /// </summary>
    public List<ForgeOwner>? Managed { get; set; }

    public Task<bool> ManagesOwnerAsync(ForgeOwner owner, CancellationToken cancellationToken = default)
        => Task.FromResult(Owners.Any(o => o.Matches(owner)) && (Managed ?? Owners).Any(o => o.Matches(owner)));

    public Task InvalidateAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

    public Task<ForgeAccess> CheckAccessAsync(Repository repository, CancellationToken cancellationToken = default)
        => Task.FromResult(AccessAvailable
            ? ForgeAccess.Yes
            : ForgeAccess.No("No GitHub App installation for this repository."));

    public Task<string?> GetFirstParentAsync(Repository repository, string sha, CancellationToken cancellationToken = default)
        => Task.FromResult(Parents.TryGetValue(sha, out var parent) ? parent : null);

    /// <summary>What <see cref="CompareAsync"/> answers; the constructor's value until a test scripts another.</summary>
    public CommitComparison? Comparison { get; set; } = comparison;

    /// <summary>Answers for one (base, head) pair, ahead of <see cref="Comparison"/>.</summary>
    public Dictionary<(string Base, string Head), CommitComparison?> Comparisons { get; } = [];

    /// <summary>When set, <see cref="CompareAsync"/> throws it: a forge that cannot compare right now.</summary>
    public Exception? CompareFailure { get; set; }

    public Task<CommitComparison?> CompareAsync(Repository repository, string baseRef, string headSha, CancellationToken cancellationToken = default)
    {
        Calls.Add((baseRef, headSha));
        if (CompareFailure is { } failure) throw failure;
        return Task.FromResult(Comparisons.TryGetValue((baseRef, headSha), out var scripted) ? scripted : Comparison);
    }

    /// <summary>When set, <see cref="GetFileContentAsync"/> throws it: a forge that cannot serve the file right now.</summary>
    public Exception? FileFailure { get; set; }

    public Task<string?> GetFileContentAsync(Repository repository, string sha, string path, CancellationToken cancellationToken = default)
        => FileFailure is not null
            ? Task.FromException<string?>(FileFailure)
            : Task.FromResult(Files.TryGetValue($"{sha}/{path}", out var content) ? content : null);

    /// <summary>Trees by branch name; an unscripted branch lists as null (unavailable).</summary>
    public Dictionary<string, ForgeTree> Trees { get; } = new(StringComparer.Ordinal);

    public Task<ForgeTree?> GetTreeAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
        => Task.FromResult(Trees.TryGetValue(branch, out var tree) ? tree : null);

    /// <summary>Branches this forge was asked to delete, in order.</summary>
    public List<string> DeletedBranches { get; } = [];

    public Task DeleteBranchAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
    {
        DeletedBranches.Add(branch);
        return Task.CompletedTask;
    }

    /// <summary>Branches the scripted forge calls protected.</summary>
    public HashSet<string> ProtectedBranches { get; } = new(StringComparer.Ordinal);

    public Task<bool> IsBranchProtectedAsync(Repository repository, string branch, CancellationToken cancellationToken = default)
        => Task.FromResult(ProtectedBranches.Contains(branch));

    /// <summary>Every retarget this forge was asked for, in order, with how many branches were deleted before it.</summary>
    public List<(string From, string To, string Comment, int DeletedBefore)> Retargets { get; } = [];

    /// <summary>False when an open pull request stays on the old base.</summary>
    public bool RetargetSucceeds { get; set; } = true;

    public Task<bool> RetargetPullRequestsAsync(Repository repository, string fromBranch, string toBranch, string comment, CancellationToken cancellationToken = default)
    {
        Retargets.Add((fromBranch, toBranch, comment, DeletedBranches.Count));
        return Task.FromResult(RetargetSucceeds);
    }

    public Task<long> PublishStatusAsync(Repository repository, string sha, string name, ForgeVerdict verdict, long? existingId, CancellationToken cancellationToken = default)
    {
        Statuses.Add((sha, name, verdict));
        // Echo the id back on an update so a re-publish is distinguishable from a create.
        return Task.FromResult(existingId ?? Statuses.Count);
    }

    public Task PublishCommentAsync(Repository repository, int pullRequestNumber, string sha, string body, CancellationToken cancellationToken = default)
    {
        Comments.Add((pullRequestNumber, sha, body));
        return Task.CompletedTask;
    }
}
