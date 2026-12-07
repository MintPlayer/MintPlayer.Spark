using MintPlayer.Spark.Abstractions.Storage;
using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Services;

namespace CodeCoverage.Tests;

/// <summary>
/// Resolves <c>owner/name</c> by the live full name only — no aliases, no GitHub.
/// <para>
/// The controller tests care about what a controller does once it has a repository, not about how
/// the name was resolved; that is <c>RepositoryResolverTests</c>'s job. Giving them the real
/// resolver would drag an installation service and a memory cache into five harnesses and let a
/// network call appear in a controller test, so they get the behaviour these tests always assumed:
/// exact name, or nothing.
/// </para>
/// </summary>
public sealed class TestRepositoryResolver(ISparkSession? session) : IRepositoryResolver
{
    /// <remarks>
    /// The provider is accepted and ignored: this stub resolves by FullName against a seeded
    /// session, and the seed is single-forge. Ignoring it here is safe precisely because the real
    /// resolver does not - see RepositoryResolver, where it selects the document id.
    /// </remarks>
    public async Task<RepositoryResolution> ResolveAsync(
        EForgeProvider provider, string owner, string name, Func<Repository, bool> isVisible,
        CancellationToken cancellationToken = default)
    {
        if (session is null) return RepositoryResolution.None;

        // The view the app reads names through (GitHubIndexQueries): every store has it, where only RavenDB has the native index.
        var repository = (await new GitHubIndexQueries().RepositoriesNamedAsync(session, $"{owner}/{name}", 1, cancellationToken)).FirstOrDefault();

        // The visibility is honoured, because controllers now authorize THROUGH it (#453): ignoring
        // it here would make every refusal test pass a repository the controller never sees.
        return repository is null || !isVisible(repository)
            ? RepositoryResolution.None
            : new RepositoryResolution(repository, false);
    }
}
