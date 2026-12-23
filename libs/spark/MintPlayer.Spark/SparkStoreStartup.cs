using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Services;

namespace MintPlayer.Spark;

/// <summary>
/// Readies a Spark store with no web host (#777 D3): the store-facing half of <c>UseSpark()</c>, which calls it too.
/// A test driver calls it on a plain service provider, and so does <c>--spark-migrate</c>.
/// </summary>
/// <remarks>
/// <para>In order:</para>
/// <list type="number">
/// <item>The connection (#912): it waits for the server, and creates the database where the options ask for it. Creating the
/// store does neither, so a command that reads no data needs no server.</item>
/// <item>The schema (#536 D33). It is applied, or refused while migrations are pending and
/// <c>Spark:Database:ApplyMigrations</c> is false. A store without a schema (RavenDB, in-memory) skips it.</item>
/// <item>The views. The index catalog is filled and frozen, and the provider deploys them (#551 D20).</item>
/// <item>Document expiration: the model is checked, the <c>@expires</c> stamper installed, and the store's sweep
/// enabled when something needs it.</item>
/// <item>Live updates: the options are checked, the app-stream queries marked, and the in-process change source
/// installed.</item>
/// </list>
/// <para>Not here, because a test store needs none of them: data migrations and module starters (the
/// <c>AfterSpark</c> stage), hosted services, HTTP, and the startup checks of the application's model hash, security
/// and menus.</para>
/// </remarks>
public static class SparkStoreStartup
{
    /// <summary>Readies the store <paramref name="services"/> holds: schema, views, expiration and live updates.</summary>
    /// <exception cref="InvalidOperationException">The schema has pending migrations it may not apply, or the model
    /// or options are invalid for expiration or live updates.</exception>
    public static Task PrepareAsync(IServiceProvider services, CancellationToken cancellationToken = default)
        => PrepareAsync(services, alwaysApplySchema: false, cancellationToken);

    /// <param name="services">The application's root provider.</param>
    /// <param name="alwaysApplySchema">
    /// <see langword="true"/> for <c>--spark-migrate</c>: it applies the schema even where the app runs with
    /// <c>ApplyMigrations=false</c>, since applying it with a login that may is what the command is for.
    /// </param>
    /// <param name="cancellationToken">Cancels the schema step.</param>
    internal static async Task PrepareAsync(IServiceProvider services, bool alwaysApplySchema, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(services);
        var registry = services.GetRequiredService<SparkModuleRegistry>();

        // The background services waiting on ISparkStoreReadiness may start once the schema is there (D41); they see
        // a failure too.
        var readiness = services.GetService<SparkStoreReadiness>();
        try
        {
            if (services.GetService<ISparkStoreConnection>() is { } connection)
                await connection.ConnectAsync(cancellationToken);

            if (alwaysApplySchema && services.GetService<ISparkSchemaMigrator>() is { } migrator)
                await migrator.ApplyAsync(cancellationToken);
            else
                await SparkSchemaStartup.RunAsync(services, cancellationToken);
            readiness?.SetReady();
        }
        catch (Exception ex)
        {
            readiness?.SetFailed(ex);
            throw;
        }

        SparkExtensions.DeploySparkIndexes(services, registry.ResolveIndexAssemblies(), registry.IndexDeploymentFilter);

        // Before the module tasks, so their startup writes are stamped too (seo_analyzer_PRD X1).
        Expiration.ExpirationStartup.Run(services, registry);

        // Before the module tasks too, so their writes are seen (seo_analyzer_PRD X4).
        Live.LiveStartup.Run(services);
    }
}
