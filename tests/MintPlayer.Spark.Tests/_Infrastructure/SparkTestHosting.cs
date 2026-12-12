using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Testing;

namespace MintPlayer.Spark.Tests._Infrastructure;

/// <summary>
/// Spark on a test database, for a host a test builds itself rather than through <see cref="SparkEndpointFactory{TContext}"/>
/// (#777 D7): the auth module's hosts, the MCP hosts. The store is the driver's <c>Database</c>, so the host runs on
/// whichever store the assembly's line names.
/// </summary>
internal static class SparkTestHosting
{
    /// <summary>
    /// Every document type nested in <paramref name="container"/> (a public class with an <c>Id</c>), as stored types: a
    /// service-level test with no model declares its documents this way, so a relational store maps a table for each.
    /// </summary>
    public static IServiceCollection AddStoredTypesNestedIn(this IServiceCollection services, Type container)
    {
        var documents = container.GetNestedTypes()
            .Where(type => type is { IsClass: true, IsAbstract: false } && type.GetProperty("Id") is not null)
            .ToList();
        return services.Configure<SparkStoredTypeOptions>(options => options.Types.UnionWith(documents));
    }

    /// <summary>
    /// The store of <paramref name="readied"/> (a driver's <c>Services</c>) in a container a test builds itself, for a
    /// background service under test (messaging, cron): the store, its subscriptions and atomic values, and a session
    /// per scope, which is all they run on (#536 D40). The container has no schema step, so its readiness is immediate.
    /// </summary>
    public static IServiceCollection AddStoreOf(this IServiceCollection services, IServiceProvider readied)
    {
        var store = readied.GetRequiredService<ISparkStore>();
        services.AddSingleton(store);
        services.AddSingleton(readied.GetRequiredService<ISparkSubscriptions>());
        services.AddSingleton(readied.GetRequiredService<ISparkAtomicValues>());
        services.AddScoped(_ => store.OpenSession());
        return services;
    }

    /// <summary>
    /// <c>AddSpark</c> with the database's provider and <typeparamref name="TContext"/>, then the database's services. A
    /// module goes in <paramref name="configure"/>, as an application adds it. Start the host with
    /// <see cref="StartReadiedAsync"/>, which readies the store first.
    /// </summary>
    public static IServiceCollection AddSparkOn<TContext>(this IServiceCollection services, ISparkTestDatabase database, Action<ISparkBuilder>? configure = null)
        where TContext : SparkContext
    {
        ArgumentNullException.ThrowIfNull(database);
        services.AddSpark(spark =>
        {
            database.UseProvider(spark);
            spark.UseContext<TContext>();
            configure?.Invoke(spark);
        });
        database.ConfigureServices(services);
        return services;
    }

    /// <inheritdoc cref="AddSparkOn{TContext}"/>
    public static IServiceCollection AddSparkOn(this IServiceCollection services, ISparkTestDatabase database, Action<ISparkBuilder>? configure = null)
        => services.AddSparkOn<EmptySparkContext>(database, configure);

    /// <summary>
    /// Builds the host, readies its store as <c>UseSpark</c> does (the schema the registered modules need, the views),
    /// then starts it. A relational store has no tables before this.
    /// </summary>
    public static async Task<IHost> StartReadiedAsync(this IHostBuilder builder, CancellationToken cancellationToken = default)
    {
        var host = builder.Build();
        try
        {
            await host.StartReadiedAsync(cancellationToken);
            return host;
        }
        catch
        {
            host.Dispose();
            throw;
        }
    }

    /// <summary>Readies a built host's store as <c>UseSpark</c> does, then starts the host.</summary>
    public static async Task StartReadiedAsync(this IHost host, CancellationToken cancellationToken = default)
    {
        await SparkStoreStartup.PrepareAsync(host.Services, cancellationToken);
        await host.StartAsync(cancellationToken);
    }
}
