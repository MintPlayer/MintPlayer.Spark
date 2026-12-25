using CodeCoverage.Forge;
using CodeCoverage.Entities;
using CodeCoverage.Services;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Actions;
using MintPlayer.Spark.Queries;

namespace CodeCoverage.Actions;

/// <summary>
/// The builds of a commit. Which ones a caller sees: <c>CodeCoverageAccessRules</c>.
/// </summary>
public partial class BuildActions : DefaultPersistentObjectActions<Build>
{
    [Inject] private readonly ISparkSession session;

    public override IReadOnlyCollection<string>? GetDefaultIncludes() => [nameof(Build.Commit)];

    /// <summary>
    /// Custom query: builds of a commit, parent-scoped. Source: "Custom.Commit_Builds".
    /// A Custom.* source because Database.* queries drop parentId upstream (Spark#242).
    /// Build.Commit holds the exact commit document id, so equality suffices (no
    /// prefix filtering — FileCoverage/BuildTreeSummary share the id prefix but are
    /// different collections and never enter this query).
    /// </summary>
    public IQueryable<Build> Commit_Builds(CustomQueryArgs args)
    {
        args.EnsureParent("Commit");
        // The view's entities, not its rows: the grid reads every attribute of the document, and a row carries only the
        // indexed ones. On RavenDB the index answers, so the query makes no auto-index (D-O18, #756 M8i).
        return session.Query<Build, Indexes.Builds_Overview_View>()
            .Where(b => b.Commit == args.Parent!.Id);
    }
}
