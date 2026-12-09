using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Services;

namespace MintPlayer.Spark.Messaging;

internal static class SparkMessagingExtensions
{
    internal static IServiceCollection AddSparkMessaging(
        this IServiceCollection services,
        Action<SparkMessagingOptions>? configure = null)
    {
        if (configure != null)
        {
            services.Configure(configure);
        }

        // The documents messaging stores, so a relational provider maps a table for each (#536 D40).
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Models.SparkMessage>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoredTypeServiceCollectionExtensions.AddSparkStoredType<Models.SparkMessageProgress>(services);
        global::MintPlayer.Spark.Abstractions.Storage.SparkStoreReadinessServiceCollectionExtensions.AddSparkStoreReadiness(services);

        // [Register] on each class (Services/): the bus (one instance as IMessageBus and IMessageOutbox), the open
        // messages, the durable after-commit interceptors' outbox and recipient (#482, D17), the per-message checkpoint,
        // context and progress, the type allow-list (R2-H6), the recipient registry, the processor, the per-queue FIFO
        // lanes, the lease, and the two hosted services: the subscription manager and the retry sweeper (#233).
        services.AddSparkMessagingServices();

        // Register IServiceCollectionAccessor so the manager can discover queues at runtime
        services.AddSingleton<IServiceCollectionAccessor>(new ServiceCollectionAccessor(services));

        return services;
    }

}
