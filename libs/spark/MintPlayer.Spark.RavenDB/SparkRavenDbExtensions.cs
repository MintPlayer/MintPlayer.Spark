using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.RavenDB;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Configuration;
using MintPlayer.Spark.Storage.Raven;
using Raven.Client.Documents;
using Raven.Client.Documents.Session;

namespace MintPlayer.Spark;

/// <summary>
/// <c>UseRavenDb()</c>: RavenDB as the application's store (#551 D17/D18). Registers the document store, the
/// request-scoped sessions, the storage seam (<see cref="ISparkStore"/>, <see cref="ISparkSession"/>,
/// <see cref="ISparkQueryProvider"/>) and the provider's capabilities: change feed, expiration, index catalog and
/// deployment, the Data Protection key store and the row-key scan.
/// </summary>
public static class SparkRavenDbExtensions
{
    /// <summary>Uses RavenDB, configured from <c>Spark:RavenDb</c>, then by <paramref name="configure"/>.</summary>
    [global::MintPlayer.Spark.Abstractions.Storage.SparkStoreProvider(global::MintPlayer.Spark.Abstractions.Storage.SparkStoreProviders.RavenDb, global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Subscriptions | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Revisions | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.FullTextSearch | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Attachments | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Expiration | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.ChangeNotifications | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Indexes)]
    public static ISparkBuilder UseRavenDb(this ISparkBuilder builder, Action<RavenDbOptions>? configure = null)
    {
        // A host that boots the application to test it chose another store (#756 A7).
        if (!global::MintPlayer.Spark.Abstractions.Builder.SparkStoreOverride.Claims(builder))
            return builder;

        var options = new RavenDbOptions();
        builder.Configuration?.GetSection(RavenDbOptions.SectionName).Bind(options);
        configure?.Invoke(options);

        var services = builder.Services;
        services.AddSingleton(options);

        services.AddSingleton<IDocumentStore>(_ =>
        {
            var store = new DocumentStore
            {
                Urls = options.Urls.Length > 0 ? options.Urls : ["http://localhost:8080"],
                Database = options.Database,
            };

            // One call, shared with the test drivers. Configuring a store by hand here is how
            // production and the suite drifted apart -- see SparkStoreConfiguration.
            store.ApplySparkConventions();

            // A secured server: the client certificate and a private server authority, from
            // Spark:RavenDb. Nothing configured = nothing changes (local dev, the tests).
            SparkRavenDbSecurity.Apply(store, options);

            // Initializing opens no connection. ISparkStoreConnection does, at startup.
            store.Initialize();
            return store;
        });

        AddRavenDbSessions(services);
        services.AddSingleton<ISparkStoreConnection, RavenStoreConnection>();
        services.AddSingleton<ISparkStoreBootstrap, RavenStoreBootstrap>();
        return builder;
    }

    /// <summary>
    /// The request-scoped sessions and the storage seam over an <see cref="IDocumentStore"/> registered by the caller.
    /// <see cref="UseRavenDb"/> calls it; a test host that brings its own store calls it directly.
    /// </summary>
    public static IServiceCollection AddRavenDbSessions(this IServiceCollection services)
    {
        // Request-scoped Raven sessions. One session per HTTP request, disposed when the
        // DI scope ends. MaxNumberOfRequestsPerSession stays at Raven's default (30) — if
        // a single method needs more headroom, use SessionExtensions.IgnoreMaxRequests().
        services.AddScoped<IAsyncDocumentSession>(sp => sp.GetRequiredService<IDocumentStore>().OpenAsyncSession());
        services.AddScoped<IDocumentSession>(sp => sp.GetRequiredService<IDocumentStore>().OpenSession());

        // The storage seam (docs/spark_editor_PRD.md D2/D3). The request-scoped ISparkSession wraps the request's own
        // Raven session, so code still holding IAsyncDocumentSession shares its unit of work.
        services.AddScoped<ISparkSession>(sp => new RavenSparkSession(sp.GetRequiredService<IAsyncDocumentSession>()));

        // Store, query provider, change feed, expiration, index catalog + deployment, key store, row-key scan
        // ([Register]ed in this package).
        services.AddSparkRavenDbServices();
        return services;
    }
}
