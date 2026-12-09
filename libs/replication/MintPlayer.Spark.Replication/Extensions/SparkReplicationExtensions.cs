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
        // [Register] on each class: the registry (D11) and the module's own view of what it copies and what it feeds;
        // the outbound calls, which carry this module's certificate (R2-C1/C2), one client per target; the module
        // endpoints' caller, checked against the registry's pin (D11); delivery (D7), coalesced per row and retried for
        // as long as it takes; and the feed manager (one instance as ISparkReplicationControl and the hosted service).
        services.AddMintPlayerSparkReplication();
        services.TryAddSingleton(TimeProvider.System);

        // D7: the replication queues are named per peer module, so Messaging creates them as messages arrive.
        services.Configure<SparkMessagingOptions>(o => o.DynamicQueuePrefixes.Add(ReplicationQueues.Prefix));

        // Capture (D6): the save pipeline, and the writes that go around it.
        services.AddSparkInterceptor<ReplicaCapture>();
        services.AddScoped<ISparkUncheckedWriteObserver>(sp => sp.GetRequiredService<ReplicaCapture>());
        services.AddSparkInterceptor<RefusalBadge>();

        return services;
    }

    internal static IEndpointRouteBuilder MapSparkReplication(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapSparkReplicationEndpoints();
        return endpoints;
    }
}
