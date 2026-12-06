using System.Diagnostics;
using System.Reflection;
using Microsoft.Extensions.Logging;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Abstractions.Storage;
using Raven.Client.Documents;
using Raven.Client.Documents.Indexes;
using Raven.Client.Documents.Operations.Indexes;

namespace MintPlayer.Spark.Services;

/// <summary>RavenDB's <see cref="ISparkIndexDeployment"/>: <c>IndexCreation.CreateIndexes</c>, per assembly.</summary>
[Register(typeof(ISparkIndexDeployment), ServiceLifetime.Singleton)]
internal sealed partial class RavenIndexDeployment : ISparkIndexDeployment
{
    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly ILogger<RavenIndexDeployment> logger;

    /// <summary>How long deployment waits, in all, for the views new to the database to catch up (#756 A5).</summary>
    internal TimeSpan NewViewBuildBound { get; init; } = TimeSpan.FromMinutes(5);

    public void Deploy(IReadOnlyList<Assembly> assemblies, Func<Type, bool>? deploymentFilter)
    {
        foreach (var assembly in assemblies)
        {
            try
            {
                if (deploymentFilter is null)
                {
                    IndexCreation.CreateIndexes(assembly, store);
                    logger.LogInformation("RavenDB indexes created/updated from assembly {Assembly}", assembly.GetName().Name);
                    continue;
                }

                var candidates = DeployableIndexTypes(assembly);
                var tasks = candidates
                    .Where(deploymentFilter)
                    .Select(t => (IAbstractIndexCreationTask)Activator.CreateInstance(t)!)
                    .ToList();

                if (tasks.Count > 0)
                    IndexCreation.CreateIndexes(tasks, store);
                logger.LogInformation(
                    "RavenDB indexes created/updated from assembly {Assembly} ({Deployed} of {Candidates}, deployment filter set)",
                    assembly.GetName().Name,
                    tasks.Count,
                    candidates.Count);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Could not create the RavenDB indexes of assembly {Assembly}", assembly.GetName().Name);
            }
        }

        DeployViews(assemblies, deploymentFilter);
    }

    /// <summary>
    /// The <see cref="Abstractions.Views.SparkView{TRow}"/> declarations (#536 D32), rendered as static indexes. A view
    /// that a native index of the same name shadows is skipped, as the catalog skips it.
    /// </summary>
    /// <remarks>
    /// Each view deploys on its own (#716 D2): RavenDB applies a batch all or nothing, so in one batch a single refused
    /// view kept every other view out of the database, messaging's <c>SparkMessages_ByState</c> among them.
    /// </remarks>
    private void DeployViews(IReadOnlyList<Assembly> assemblies, Func<Type, bool>? deploymentFilter)
    {
        var nativeTypes = assemblies.SelectMany(DeployableIndexTypes).ToList();
        var native = nativeTypes.Select(t => t.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        List<Type> viewTypes;
        try
        {
            viewTypes = assemblies.SelectMany(Abstractions.Views.SparkViewEntries.ViewTypes)
                .Where(t => deploymentFilter?.Invoke(t) != false)
                .ToList();
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not find the Spark views to create as RavenDB indexes");
            return;
        }

        if (viewTypes.Count == 0)
            return;

        string[] existing;
        try
        {
            existing = store.Maintenance.Send(new GetIndexNamesOperation(0, int.MaxValue));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not list the RavenDB indexes, so no index a Spark view replaces is deleted");
            existing = [];
        }

        HashSet<string>? declared = null;
        var deployed = new List<string>();
        foreach (var viewType in viewTypes)
        {
            string? indexName = null;
            try
            {
                var view = Indexes.RavenViewIndexes.Render(viewType);
                indexName = view.IndexName;
                if (native.Contains(indexName))
                    continue;

                var replaced = existing.Where(name => Replaces(indexName, name)).ToList();
                if (replaced.Count > 0)
                {
                    declared ??= DeclaredIndexNames(nativeTypes);
                    foreach (var name in replaced.Where(name => !declared.Contains(name)))
                    {
                        store.Maintenance.Send(new DeleteIndexOperation(name));
                        logger.LogInformation(
                            "Deleted the RavenDB index {Replaced}: the Spark view {View} replaces it, and RavenDB keeps both names in one folder",
                            name,
                            indexName);
                    }
                }

                view.Execute(store);
                deployed.Add(indexName);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Could not create the RavenDB index of Spark view {View}", indexName ?? viewType.FullName);
            }
        }

        if (deployed.Count > 0)
            logger.LogInformation("RavenDB indexes created/updated from {Count} Spark view(s): {Views}", deployed.Count, string.Join(", ", deployed));

        WaitForNewViews(deployed.Where(name => !existing.Contains(name, StringComparer.OrdinalIgnoreCase)).ToList());
    }

    /// <summary>
    /// Waits, at most <see cref="NewViewBuildBound"/> in all, until each view the database did not hold before has caught
    /// up (#756 A5, PRD D7).
    /// </summary>
    /// <remarks>
    /// <para>
    /// A view new to the database builds from scratch. A native index that becomes a view takes a new name (<c>X/Y</c>
    /// becomes <c>X_Y</c>), so RavenDB's side-by-side replacement, where the old index serves until the new one has caught
    /// up, does not apply. Until it has caught up, a query reads part of its rows, and code that writes what it reads
    /// writes something wrong: CodeCoverage's ingestion resolves comparison bases through <c>Commits_ByRepository</c>.
    /// Deployment runs inside <c>UseSpark</c>, before Kestrel and the hosted services start, so waiting here keeps every
    /// request, cron job and message recipient off a partial view.
    /// </para>
    /// <para>
    /// A view whose definition changed keeps its name, and RavenDB replaces it side-by-side, so it needs no wait. On a
    /// fresh database a new view has nothing to index and the wait returns at once. A build that outlasts the bound, or an
    /// index in error, is logged and startup goes on: a stuck index must not keep the site down.
    /// </para>
    /// </remarks>
    private void WaitForNewViews(List<string> views)
    {
        if (views.Count == 0)
            return;

        var clock = Stopwatch.StartNew();
        var building = new List<string>(views);
        // Short first: on a fresh database (every test host) a new view has nothing to index and catches up within
        // milliseconds, so a long first sleep would only slow each boot. Then up to a fifth of a second between reads.
        var pause = TimeSpan.FromMilliseconds(10);
        while (true)
        {
            building.RemoveAll(HasCaughtUp);
            if (building.Count == 0)
            {
                logger.LogInformation("The new Spark view(s) {Views} caught up in {Elapsed}", string.Join(", ", views), clock.Elapsed);
                return;
            }
            if (clock.Elapsed >= NewViewBuildBound)
                break;
            Thread.Sleep(pause);
            pause = TimeSpan.FromTicks(Math.Min(pause.Ticks * 2, MaxNewViewPause.Ticks));
        }

        foreach (var view in building)
        {
            logger.LogError(
                "The RavenDB index of Spark view {View} is still building after {Bound}: until it catches up, a query reads part of its rows",
                view,
                NewViewBuildBound);
        }
    }

    private static readonly TimeSpan MaxNewViewPause = TimeSpan.FromMilliseconds(200);

    /// <summary>Whether the index of <paramref name="view"/> needs no more waiting: caught up, or unable to catch up (logged).</summary>
    private bool HasCaughtUp(string view)
    {
        try
        {
            var stats = store.Maintenance.Send(new GetIndexStatisticsOperation(view));
            if (stats.State is IndexState.Error or IndexState.Disabled)
            {
                logger.LogError("The RavenDB index of Spark view {View} is {State}, so it will not catch up", view, stats.State);
                return true;
            }
            return !stats.IsStale;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not read whether the RavenDB index of Spark view {View} has caught up", view);
            return true;
        }
    }

    /// <summary>
    /// Whether the view <paramref name="view"/> replaces the existing index <paramref name="existing"/> (#716 D1): a
    /// class-based index is named after its class with <c>_</c> turned into <c>/</c>, and RavenDB stores an index in a
    /// folder named after it with <c>/</c> turned into <c>_</c>. So the class <c>X_Y</c> deployed as <c>X/Y</c>, and the
    /// view <c>X_Y</c> that took the class's name is refused while <c>X/Y</c> exists ("would result in directory name
    /// collision"). While the class is still declared, it shadows the view, so in the normal case only a leftover matches.
    /// </summary>
    private static bool Replaces(string view, string existing)
        => !string.Equals(existing, view, StringComparison.OrdinalIgnoreCase)
            && string.Equals(existing.Replace('/', '_'), view, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// The names the application's native index tasks deploy under, which a view never deletes: a task can name its index
    /// itself (an <c>IndexName</c> override), and then the class name no longer shadows the view.
    /// </summary>
    private static HashSet<string> DeclaredIndexNames(IEnumerable<Type> nativeTypes)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var type in nativeTypes)
        {
            try
            {
                names.Add(((IAbstractIndexCreationTask)Activator.CreateInstance(type)!).IndexName);
            }
            catch (Exception)
            {
                // RavenDB cannot create it either (IndexCreation instantiates it the same way), so it deploys no index.
            }
        }
        return names;
    }

    /// <summary>
    /// The types <c>IndexCreation.CreateIndexes(assembly, store)</c> would deploy from
    /// <paramref name="assembly"/>, by RavenDB's own criterion, so a filtered deployment is a strict
    /// subset of the unfiltered one rather than a second opinion about what an index is.
    /// </summary>
    /// <remarks>
    /// RavenDB 7.2 (<c>IndexCreation.GetAllInstancesOfType</c>): a non-abstract class implementing
    /// <see cref="IAbstractIndexCreationTask"/>, instantiated with <see cref="Activator.CreateInstance(Type)"/>
    /// — so a type without a public parameterless constructor fails the same way in both paths.
    /// Deliberately not <see cref="RavenIndexHierarchy.IsIndex"/>: that is Spark's discovery gate and
    /// covers only <c>AbstractIndexCreationTask</c>, while RavenDB also deploys JavaScript, counters
    /// and time-series index tasks.
    /// </remarks>
    /// <summary>
    /// The names the views of <paramref name="assemblies"/> deploy as: every view's, but for one a native index of the
    /// same name shadows, which <see cref="DeployViews"/> skips (a <c>[GenerateIndex]</c> twin on RavenDB).
    /// </summary>
    internal static IReadOnlyCollection<string> DeployedViewNames(IReadOnlyList<Assembly> assemblies)
    {
        var native = assemblies.SelectMany(DeployableIndexTypes).Select(t => t.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return [.. assemblies
            .SelectMany(Abstractions.Views.SparkViewEntries.ViewTypes)
            .Select(type => Indexes.RavenViewIndexes.Render(type).IndexName)
            .Where(name => !native.Contains(name))
            .Distinct(StringComparer.OrdinalIgnoreCase)];
    }

    internal static IReadOnlyList<Type> DeployableIndexTypes(Assembly assembly)
        => ReflectionCache.GetOrAdd<(string Op, Assembly Asm), IReadOnlyList<Type>>(
            ("RavenIndexDeployment.DeployableIndexTypes", assembly),
            static k => LoadableTypes(k.Asm)
                .Where(t => t.IsClass && !t.IsAbstract && typeof(IAbstractIndexCreationTask).IsAssignableFrom(t))
                .ToArray());

    private static IEnumerable<Type> LoadableTypes(Assembly assembly)
    {
        try
        {
            return assembly.GetTypes();
        }
        catch (ReflectionTypeLoadException ex)
        {
            return ex.Types.Where(t => t is not null).Select(t => t!);
        }
    }
}
