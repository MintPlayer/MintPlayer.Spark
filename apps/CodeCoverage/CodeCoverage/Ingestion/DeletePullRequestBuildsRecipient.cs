using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Indexes;
using MintPlayer.Spark;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;

namespace CodeCoverage.Ingestion;

/// <summary>
/// Deletes a merged PR's build data: each commit's builds (their report attachments die with them),
/// FileCoverage, per-flag documents, tree summaries and assembly, each in its own collection under the
/// commit's id (#777). The Commit itself
/// survives with its display summary; <see cref="Commit.LatestBuildId"/> is
/// cleared so nothing dangles, and the base resolver's tree-liveness check
/// makes any lingering reference degrade to a walk, not a wrong answer.
/// Default-branch commits are never touched — a PR's merge commit is the
/// repository's history, not the PR's scratch space.
/// </summary>
public partial class DeletePullRequestBuildsRecipient : IRecipient<DeletePullRequestBuildsMessage>
{
    [Inject] private readonly ISparkSession session;
    [Inject] private readonly ILogger<DeletePullRequestBuildsRecipient> logger;

    public async Task HandleAsync(DeletePullRequestBuildsMessage message, CancellationToken cancellationToken = default)
    {
        using var requestScope = session.IgnoreMaxRequests(logger: logger);

        var repository = await session.LoadAsync<Repository>(Repository.DocumentId(EForgeProvider.GitHub, message.RepositoryGitHubId), cancellationToken);
        var repositoryId = repository is { Id.IsEmpty: false } ? repository.Id.Value : Repository.DocumentId(EForgeProvider.GitHub, message.RepositoryGitHubId);

        var commitsRows = await session.ToListAsync(session.Query<VCommit, Commits_ByRepository>()
            .Where(r => r.Repository == repositoryId && r.PullRequestNumber == message.PullRequestNumber)
            .Take(256), cancellationToken);
        var commits = await session.LoadDocumentsAsync<Commit>(commitsRows.Select(r => r.Id), cancellationToken);

        var deleted = 0;
        foreach (var commit in commits)
        {
            if (commit.Id.IsEmpty)
                continue;
            // ⚠️ The default-branch exemption must not apply to fork-contributed coverage. A fork's
            // head branch is very often literally `main`, because contributors fork and commit on
            // their own default branch — so on a repository whose default branch is also `main`,
            // this comparison matches a branch in somebody ELSE's repository and retains the data
            // forever. Nothing else would ever clean it up: there is no quota and no timer, and the
            // exemption exists to protect THIS repository's own history, which a fork commit is
            // never part of.
            if (!commit.ContributedFromFork
                && repository?.DefaultBranch is not null
                && string.Equals(commit.Branch, repository.DefaultBranch, StringComparison.Ordinal))
                continue;

            // The builds, their files, flags and trees, and the assembly: each collection under its own prefix (#777).
            var commitId = commit.Id.Value;
            deleted += await DeleteStartingWithAsync<Build>(Build.PrefixFor(commitId), cancellationToken);
            deleted += await DeleteStartingWithAsync<FileCoverage>($"{FileCoverage.Prefix}{commitId}/", cancellationToken);
            deleted += await DeleteStartingWithAsync<BuildTreeSummary>($"{BuildTreeSummary.Prefix}{commitId}/", cancellationToken);
            deleted += await DeleteStartingWithAsync<CommitAssembly>(CommitAssembly.DocumentId(commitId), cancellationToken);
            commit.LatestBuildId = null;
        }

        await session.SaveChangesAsync(cancellationToken);
        logger.LogInformation("PR #{Number} on {Repo} merged: deleted {Deleted} build document(s) across {Commits} commit(s)",
            message.PullRequestNumber, repositoryId, deleted, commits.Count);
    }

    /// <summary>Marks every <typeparamref name="T"/> whose id starts with <paramref name="prefix"/> deleted, and returns how many.</summary>
    private async Task<int> DeleteStartingWithAsync<T>(string prefix, CancellationToken cancellationToken) where T : class
    {
        var ids = new List<string>();
        await foreach (var streamed in session.StreamStartingWithAsync<T>(prefix, cancellationToken))
            if (streamed.Id is { } id)
                ids.Add(id);
        foreach (var id in ids)
            session.Delete(typeof(T), id);
        return ids.Count;
    }
}
