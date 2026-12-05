using Microsoft.Extensions.DependencyInjection.Extensions;
using MintPlayer.AspNetCore.Endpoints;
using MintPlayer.Spark.Abstractions;
using MintPlayer.Spark.Abstractions.Interceptors;
using MintPlayer.Spark.Messaging;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Replication.Capture;
using MintPlayer.Spark.Replication.Endpoints;
using MintPlayer.Spark.Replication.Feeds;
using MintPlayer.Spark.Replication.Messages;
using MintPlayer.Spark.Replication.Projection;
using MintPlayer.Spark.Replication.Registry;
using MintPlayer.Spark.Replication.Services;

namespace MintPlayer.Spark.Replication;

internal static class SparkReplicationExtensions
{
    internal static IServiceCollection AddSparkReplication(this IServiceCollection services, Action<SparkReplicationOptions> configure)
    {
        services.Configure(configure);
        services.AddMintPlayerSparkReplication();
        services.TryAddSingleton(TimeProvider.System);

        // D7: the replication queues are named per peer module, so Messaging creates them as messages arrive.
        services.Configure<SparkMessagingOptions>(o => o.DynamicQueuePrefixes.Add(ReplicationQueues.Prefix));

        // Registry (D11) and the module's own view of what it copies and what it feeds.
        services.AddSingleton<RegistryStore>();
        services.AddSingleton<IReplicationRegistry, ReplicationRegistry>();
        services.AddSingleton<ReplicaCopies>();
        services.AddSingleton<OwnerFeeds>();
        services.AddSingleton<OwnerSources>();
        services.AddSingleton<EtlFeeds>();
        services.AddSingleton<FeedAuthorization>();
        services.AddSingleton<WriteBackRefusals>();

        // Outbound calls carry this module's certificate (R2-C1/C2), one client per target, honouring per-target overrides.
        services.AddSingleton<IReplicationHttpClientProvider, ReplicationHttpClientProvider>();
        services.AddSingleton<ModuleClient>();

        // The module endpoints' caller: the certificate against the registry's pin (D11).
        services.AddScoped<ModuleAuthentication>();
        services.AddScoped<ReplicaValues>();
        services.AddScoped<ReplicaPusher>();
        services.AddScoped<Reconciler>();

        // Capture (D6): the save pipeline, and the writes that go around it.
        services.AddSparkInterceptor<ReplicaCapture>();
        services.AddScoped<ISparkUncheckedWriteObserver>(sp => sp.GetRequiredService<ReplicaCapture>());
        services.AddSparkInterceptor<RefusalBadge>();

        // Delivery (D7): coalesced per row, retried for as long as it takes.
        services.AddSingleton<IMessageCoalescer<ReplicaWriteBack>, ReplicaWriteBackCoalescer>();
        services.AddSingleton<IMessageCoalescer<ReplicaPush>, ReplicaPushCoalescer>();
        services.AddScoped<IRecipient<ReplicaWriteBack>, WriteBackRecipient>();
        services.AddScoped<IRecipient<ReplicaPush>, PushRecipient>();

        services.AddSingleton<FeedManager>();
        services.AddSingleton<ISparkReplicationControl>(sp => sp.GetRequiredService<FeedManager>());
        services.AddHostedService(sp => sp.GetRequiredService<FeedManager>());

        return services;
    }

    internal static IEndpointRouteBuilder MapSparkReplication(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapSparkReplicationEndpoints();
        return endpoints;
    }
}
