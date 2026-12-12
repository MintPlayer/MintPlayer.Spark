using CodeCoverage.Entities;
using CodeCoverage.Indexes;
using Microsoft.Extensions.DependencyInjection;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;

namespace CodeCoverage.Services;

/// <summary>
/// The application's side of <see cref="IGitHubIndexQueries"/>: the GitHub integration's queries,
/// written against the views generated here, which is the only project that has them (#388).
/// Stateless; every call runs on the caller's session.
/// </summary>
/// <remarks>
/// A view yields rows (#756 M8i), and the integration changes the repositories and projects it finds, so each query
/// reads the rows and loads their documents.
/// </remarks>
[Register(typeof(IGitHubIndexQueries), ServiceLifetime.Singleton)]
public sealed class GitHubIndexQueries : IGitHubIndexQueries
{
    public async Task<List<Repository>> RepositoriesNamedAsync(ISparkSession session, string fullName, int take, CancellationToken cancellationToken)
    {
        var rows = await session.ToListAsync(session.Query<VRepository, Repositories_Overview_View>()
            .Where(r => r.FullName == fullName)
            .Take(take), cancellationToken);
        return await session.LoadDocumentsAsync<Repository>(rows.Select(r => r.Id), cancellationToken);
    }

    public async Task<List<Repository>> RepositoriesPreviouslyNamedAsync(ISparkSession session, string fullName, int take, CancellationToken cancellationToken)
    {
        var rows = await session.ToListAsync(session.Query<VRepository, Repositories_Overview_View>()
            .Where(r => r.PreviousFullNames.Any(previous => previous == fullName))
            .Take(take), cancellationToken);
        return await session.LoadDocumentsAsync<Repository>(rows.Select(r => r.Id), cancellationToken);
    }

    public Task<bool> AccountExistsAsync(ISparkSession session, string ownerKey, CancellationToken cancellationToken)
        => session.AnyAsync(session.Query<VAccount, Accounts_Overview_View>()
            .Where(a => a.OwnerKey == ownerKey), cancellationToken);

    public async Task<List<Repository>> RepositoriesOfAccountAsync(ISparkSession session, string accountId, int take, CancellationToken cancellationToken)
    {
        var rows = await session.ToListAsync(session.Query<VRepository, Repositories_Overview_View>()
            .Where(r => r.Account == accountId)
            .Take(take), cancellationToken);
        return await session.LoadDocumentsAsync<Repository>(rows.Select(r => r.Id), cancellationToken);
    }

    public async Task<List<GitHubProject>> ProjectsOfAccountAsync(ISparkSession session, string accountId, int take, CancellationToken cancellationToken)
    {
        var rows = await session.ToListAsync(session.Query<VGitHubProject, GitHubProjects_Overview_View>()
            .Where(p => p.Account == accountId)
            .Take(take), cancellationToken);
        return await session.LoadDocumentsAsync<GitHubProject>(rows.Select(r => r.Id), cancellationToken);
    }
}
