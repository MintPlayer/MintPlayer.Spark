using System.Linq.Expressions;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// The bot commands on the repository page (#660): who wrote which command, how it ended, and a link to its log. A command
/// is visible iff its repository is, like a backport attempt, and <c>security.json</c> grants only <c>QueryRead</c>: the
/// command lifecycle writes them, never Spark.
/// </summary>
public partial class CommandInvocationActions : DefaultPersistentObjectActions<CommandInvocation>
{
    [Inject] private readonly ISparkVisibility visibility;
    [Inject] private readonly ISparkSession session;

    public override async Task<Expression<Func<CommandInvocation, bool>>?> GetRowFilterAsync(string action)
    {
        // Contains over the visible set: the RavenDB query rewriter turns it into an In, the other stores translate it, and
        // a loaded row asks the set, which ignores case (ISparkVisibility.GetVisibleRepositoryIdsAsync).
        var repoIds = await visibility.GetVisibleRepositoryIdsAsync();
        return c => repoIds.Contains(c.Repository);
    }

    /// <summary>
    /// Custom query: a repository's commands, newest first. Source: "Custom.Repository_CommandInvocations". Streamed by the
    /// repository's id prefix, so it builds no index (D-O22's rule for this app).
    /// </summary>
    public async Task<IQueryable<CommandInvocation>> Repository_CommandInvocations(CustomQueryArgs args)
    {
        args.EnsureParent("Repository");
        if (await session.LoadAsync<Repository>(args.Parent!.Id) is not { } repository) return Enumerable.Empty<CommandInvocation>().AsQueryable();

        var commands = new List<CommandInvocation>();
        await foreach (var streamed in session.StreamStartingWithAsync<CommandInvocation>(CommandInvocation.ForRepository(repository.Provider, repository.GitHubId)))
            if (streamed.Document is { } command && string.Equals(command.Repository, repository.Id.Value, StringComparison.OrdinalIgnoreCase)) commands.Add(command);
        return commands.OrderByDescending(c => c.ReceivedAtUtc).AsQueryable();
    }
}
