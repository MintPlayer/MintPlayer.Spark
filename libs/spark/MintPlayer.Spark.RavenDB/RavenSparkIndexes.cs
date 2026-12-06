using System.Reflection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using MintPlayer.Spark.Services;
using Raven.Client.Documents;

namespace MintPlayer.Spark;

/// <summary>
/// Deploys an assembly's RavenDB indexes the way <c>UseSpark()</c> does at startup: its native index classes, and its
/// Spark views as indexes of the same names (#756 PRD D7).
/// </summary>
/// <remarks>
/// For code that sets up a store without booting the app, such as a test's store. RavenDB's own
/// <c>IndexCreation.CreateIndexes</c> finds only <c>AbstractIndexCreationTask</c> classes, so a view would be missing
/// and its query would answer <c>IndexDoesNotExistException</c>.
/// </remarks>
public static class RavenSparkIndexes
{
    /// <summary>
    /// Creates or updates the indexes of <paramref name="assemblies"/> in <paramref name="store"/>'s database, and waits
    /// for each new view to catch up. A failure is logged to <paramref name="logger"/>, as at startup, and the index is
    /// left out.
    /// </summary>
    public static void Deploy(IDocumentStore store, IReadOnlyList<Assembly> assemblies, ILogger? logger = null)
        => new RavenIndexDeployment(store, logger as ILogger<RavenIndexDeployment> ?? NullLogger<RavenIndexDeployment>.Instance)
            .Deploy(assemblies, deploymentFilter: null);

    /// <summary>The names of the indexes the Spark views of <paramref name="assemblies"/> deploy as.</summary>
    public static IReadOnlyCollection<string> ViewIndexNames(params Assembly[] assemblies)
        => [.. assemblies
            .SelectMany(Abstractions.Views.SparkViewEntries.ViewTypes)
            .Select(type => Indexes.RavenViewIndexes.Render(type).IndexName)
            .Distinct(StringComparer.OrdinalIgnoreCase)];
}
