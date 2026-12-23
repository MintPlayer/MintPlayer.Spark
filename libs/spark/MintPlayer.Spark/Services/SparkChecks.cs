using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Actions;
using MintPlayer.Spark.Abstractions.Authorization;
using MintPlayer.Spark.Abstractions.Commands;
using MintPlayer.Spark.Abstractions.Storage;

namespace MintPlayer.Spark.Services;

/// <summary>Core's own <see cref="SparkCheck"/>s, and how startup runs them (#912, D19).</summary>
internal static class SparkChecks
{
    internal const string AccessRules = "access rules";

    internal static IServiceCollection AddSparkCoreChecks(this IServiceCollection services)
    {
        // Mistakes in the declarations, a type without a rule or a stated reason, and a granted write without a rule (#912, D5, D6).
        services.AddSparkCheck(AccessRules, static sp =>
        [
            .. sp.GetService<IAccessRuleCatalog>()?.Problems ?? [],
            .. sp.GetService<IAccessRuleCoverage>()?.Validate(sp.GetRequiredService<ISecurityConfigurationLoader>().GetConfiguration()) ?? [],
        ]);

        // Reading the queries also builds their alias index, which refuses a duplicate alias.
        // A parentReference that names nothing would make a sub-query's New silently fill nothing (#460, D19).
        services.AddSparkCheck("sub-query parentReference", static sp => SparkSubQueries.ValidateParentReferences(Types(sp), Queries(sp)));

        // A lookup of another type than the reference targets would make a picker store the wrong type (reference add-new PRD D13, D17).
        services.AddSparkCheck("Reference attributes", static sp =>
            SparkReferences.Validate(Types(sp), Queries(sp), sp.GetRequiredService<ISparkTypeResolver>().Resolve));

        // Two sections of one type with one id would make a #fragment link reach either (#721, Dec7).
        services.AddSparkCheck("section ids", static sp => SparkSectionIds.Validate(Types(sp), Queries(sp)));

        // A custom action named like a reserved verb would share that verb's right (#460 contributions, Q2). SPARK023 says it at build
        // time for the application's own classes; this also catches an action that a referenced library ships.
        services.AddSparkCheck("reserved action names", static _ => SparkReservedActionRegistry.Collisions(
            CustomActionResolver.DiscoveredActionTypes.Select(action => (action.Key, action.Value)), SparkReservedActionRegistry.All));

        // MCP PRD D6: Write without Read, whether or not the MCP package is there to read it.
        services.AddSparkCheck("agent permissions", static sp => AgentPermissionsCheck.Problems(Types(sp)));

        // These two load the composed files. A layer that does not compose, or a menu item without a target, throws in its own words.
        services.AddSparkCheck("actions catalogue", static sp =>
        {
            sp.GetRequiredService<IActionsCatalogueLoader>().GetCatalogue();
            return [];
        });
        services.AddSparkCheck("menu", static sp =>
        {
            sp.GetRequiredService<IProgramUnitsLoader>().GetProgramUnits();
            return [];
        });

        services.AddSparkCheck("keys of stored embedded rows", StoredRowKeys, needsDatabase: true);
        return services;
    }

    /// <summary>The registered checks, the last one of a name, in the order of registration.</summary>
    internal static IReadOnlyList<SparkCheck> Of(IServiceProvider services)
        => [.. services.GetServices<SparkCheck>().GroupBy(check => check.Name, StringComparer.OrdinalIgnoreCase).Select(group => group.Last())];

    /// <summary>Refuses startup when a check finds a problem. Every problem of every check is in one message.</summary>
    internal static void RefuseProblems(IServiceProvider services, bool needsDatabase)
    {
        using var scope = services.CreateScope();
        var refusals = new List<string>();
        foreach (var check in Of(services).Where(check => check.NeedsDatabase == needsDatabase))
        {
            var problems = check.Problems(scope.ServiceProvider);
            if (problems.Count > 0)
                refusals.Add($"Spark check '{check.Name}':{Environment.NewLine}{string.Join(Environment.NewLine, problems.Select(p => "  - " + p))}");
        }
        if (refusals.Count > 0)
            throw new InvalidOperationException(string.Join(Environment.NewLine, refusals));
    }

    private static IEnumerable<EntityTypeDefinition> Types(IServiceProvider services) => services.GetRequiredService<IModelLoader>().GetEntityTypes();

    private static IEnumerable<SparkQuery> Queries(IServiceProvider services) => services.GetRequiredService<IQueryLoader>().GetQueries();

    /// <summary>
    /// Refuses while a stored embedded row has no key. See <see cref="ValueObjectKeyVerifier"/> for why this asks the database and
    /// not the model, and why it refuses instead of warning.
    /// </summary>
    private static IReadOnlyList<string> StoredRowKeys(IServiceProvider services)
    {
        // A store that cannot hold a keyless row has nothing to scan, and an application without a context has no model to walk.
        if (services.GetService<ISparkStoreRowKeyScan>() is not { } scan || services.GetService<SparkContext>() is not { } context)
            return [];

        ValueObjectKeyVerifier
            .VerifyAsync(context.GetType(), services.GetRequiredService<ISparkStore>(), scan, Console.WriteLine, CancellationToken.None)
            .GetAwaiter()
            .GetResult();
        return [];
    }
}
