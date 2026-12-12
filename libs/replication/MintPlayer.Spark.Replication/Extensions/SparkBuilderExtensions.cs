using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Abstractions;

namespace MintPlayer.Spark.Replication;

public static class SparkBuilderReplicationExtensions
{
    private const string ConfigurationSection = "Spark:Replication";

    /// <summary>
    /// Copies of other modules' entities (<c>[Replicated]</c>) and feeds of this module's entities to the modules that copy
    /// them, on any store (#766). Owner to consumer runs through RavenDB ETL when both modules are on RavenDB and the
    /// owner's licence has ETL, over HTTP otherwise; a consumer's edit goes back to the owner as a write-back. Needs
    /// <c>AddMessaging</c> and a registry (<see cref="SparkReplicationOptions.UseRegistry"/>).
    /// </summary>
    [SparkRequiresStore("Spark.Replication")]
    public static ISparkBuilder AddReplication(this ISparkBuilder builder, Action<SparkReplicationOptions> configure)
    {
        // D14: nothing store-specific; delivery is Messaging's, which declares what it needs itself.
        builder.RequireStore("Spark.Replication");

        var section = builder.Configuration?.GetSection(ConfigurationSection);
        builder.Services.AddSparkReplication(options =>
        {
            section?.Bind(options);
            configure(options);
        });

        builder.Registry.AddMiddleware(app =>
        {
            if (!HasMessageBus(app.ApplicationServices))
                throw new InvalidOperationException("Spark Replication delivers through Spark Messaging: call AddMessaging() as well.");
        });
        builder.Registry.AddEndpoints(endpoints => SparkReplicationExtensions.MapSparkReplication(endpoints));
        return builder;
    }

    // IMessageBus is scoped, and a Development host validates scopes: ask whether it is registered instead of resolving it.
    private static bool HasMessageBus(IServiceProvider services)
    {
        if (services.GetService<IServiceProviderIsService>() is { } isService)
            return isService.IsService(typeof(IMessageBus));
        using var scope = services.CreateScope();
        return scope.ServiceProvider.GetService<IMessageBus>() is not null;
    }
}
