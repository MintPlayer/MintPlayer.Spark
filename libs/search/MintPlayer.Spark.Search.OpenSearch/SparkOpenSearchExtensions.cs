using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Search.OpenSearch;

/// <summary>
/// <c>s.UseOpenSearch(...)</c> inside <c>spark.AddSearch(s =&gt; ...)</c> (<c>docs/spark_search_PRD.md</c> D6): an
/// OpenSearch engine answers searches, kept in sync from the app's <c>Spark_Search</c> index, which keeps answering
/// while the engine is unreachable.
/// </summary>
/// <remarks>
/// Needs Spark Messaging (<c>spark.AddMessaging()</c>): hard deletes reach the engine as durable messages. Needs RavenDB:
/// the sync reads RavenDB's <c>Spark_Search</c> index, which no other store has (#536 D44; on SQL the collections are
/// searched directly).
/// </remarks>
public static class SparkOpenSearchExtensions
{
    /// <summary>The feature name the store check reports.</summary>
    internal const string Feature = "Spark.Search.OpenSearch";

    [SparkRequiresStore(Feature, Provider = SparkStoreProviders.RavenDb)]
    public static SparkSearchOptions UseOpenSearch(this SparkSearchOptions search, Action<SparkOpenSearchOptions> configure)
    {
        var options = new SparkOpenSearchOptions();
        configure(options);
        options.Validate();

        return search.UseProvider<OpenSearchSearchProvider>(services =>
        {
            services.AddSingleton(new SparkStoreRequirement(Feature, SparkStoreCapabilities.None, SparkStoreProviders.RavenDb));
            services.AddSingleton(options);
            services.AddHttpClient(OpenSearchEngine.HttpClientName, client =>
            {
                client.BaseAddress = options.Uri!.AbsoluteUri.EndsWith('/') ? options.Uri : new Uri(options.Uri.AbsoluteUri + "/");
                client.Timeout = options.RequestTimeout;
            });
            // [Register] on each class: the engine, the sync (one instance, also the hosted service) and the reindex.
            services.AddSparkOpenSearchServices();
            services.AddSparkInterceptor<OpenSearchDeleteInterceptor>();
        });
    }
}

/// <summary>Rebuilds the engine index from <c>Spark_Search</c>, e.g. after the search model changed.</summary>
public interface ISparkSearchReindex
{
    /// <summary>Drops the engine index; the sync fills a new one from the start. Searches use RavenDB meanwhile.</summary>
    Task ReindexAsync(CancellationToken cancellationToken = default);
}

[Register(typeof(ISparkSearchReindex), ServiceLifetime.Singleton)]
internal sealed partial class OpenSearchReindex : ISparkSearchReindex
{
    [Inject] private readonly OpenSearchEngine engine;
    [Inject] private readonly OpenSearchSync sync;

    public async Task ReindexAsync(CancellationToken cancellationToken = default)
    {
        await engine.DropAsync(cancellationToken);
        await sync.SyncOnceAsync(cancellationToken);
    }
}
