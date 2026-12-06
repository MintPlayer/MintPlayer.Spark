using System.Linq.Expressions;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// The versioning history on the repository page (#153 M12). A run is visible iff its repository is, like a commit, and
/// security.json grants only <c>QueryRead</c>: the runs are written by the versioning endpoint, never through Spark.
/// </summary>
public partial class VersioningRunActions : DefaultPersistentObjectActions<VersioningRun>
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly ISparkSession session;

    public override async Task<Expression<Func<VersioningRun, bool>>?> GetRowFilterAsync(string action)
    {
        // Contains over the visible set: the RavenDB query rewriter turns it into an In, the other stores translate it, and
        // a loaded row asks the set, which ignores case (ISparkVisibility.GetVisibleRepositoryIdsAsync).
        var repoIds = await visibility.GetVisibleRepositoryIdsAsync();
        return r => repoIds.Contains(r.Repository);
    }

    /// <summary>
    /// Custom query: a repository's runs, newest first. Source: "Custom.Repository_VersioningRuns". Streamed by the
    /// repository's id prefix, so it builds no index (D-O22's rule for this app).
    /// </summary>
    public async Task<IQueryable<VersioningRun>> Repository_VersioningRuns(CustomQueryArgs args)
    {
        args.EnsureParent("Repository");
        if (await session.LoadAsync<Repository>(args.Parent!.Id) is not { } repository) return Enumerable.Empty<VersioningRun>().AsQueryable();

        var runs = new List<VersioningRun>();
        await foreach (var streamed in session.StreamStartingWithAsync<VersioningRun>(VersioningRun.ForRepository(repository.Provider, repository.GitHubId)))
            if (streamed.Document is { } run && string.Equals(run.Repository, repository.Id.Value, StringComparison.OrdinalIgnoreCase)) runs.Add(run);
        return runs.OrderByDescending(r => r.StartedAtUtc).AsQueryable();
    }
}
