using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using MintPlayer.Spark.Abstractions.Builder;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.InMemory;
using MintPlayer.Spark.Storage.InMemory;
using MintPlayer.SourceGenerators.Attributes;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark;

/// <summary>What <see cref="SparkInMemoryExtensions.UseInMemory"/> starts the store with.</summary>
public sealed class InMemoryOptions
{
    internal List<Func<ISparkSession, CancellationToken, Task>> Seeds { get; } = [];

    /// <summary>
    /// Adds data written once, when the host starts, in one unit of work of its own: the store is empty on every start.
    /// Seeds run in the order they were added, each committed before the next.
    /// </summary>
    public InMemoryOptions Seed(Func<ISparkSession, CancellationToken, Task> seed)
    {
        ArgumentNullException.ThrowIfNull(seed);
        Seeds.Add(seed);
        return this;
    }
}

/// <summary>
/// <c>UseInMemory()</c>: the process's memory as the application's store (#551 D14). Documents live in a dictionary,
/// queries run as LINQ-to-objects, and the change feed, subscriptions (#536 D39) and revisions (S8) are in-process; there
/// are no indexes, attachments, expiration or full-text search. <b>Data resets on restart</b>: for demos, prototypes and
/// tests.
/// </summary>
public static class SparkInMemoryExtensions
{
    /// <summary>Uses an in-memory store, seeded by <paramref name="configure"/>.</summary>
    [global::MintPlayer.Spark.Abstractions.Storage.SparkStoreProvider(global::MintPlayer.Spark.Abstractions.Storage.SparkStoreProviders.InMemory, global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.ChangeNotifications | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Subscriptions | global::MintPlayer.Spark.Abstractions.Storage.SparkStoreCapabilities.Revisions)]
    public static ISparkBuilder UseInMemory(this ISparkBuilder builder, Action<InMemoryOptions>? configure = null)
    {
        // A host that boots the application to test it chose another store (#756 A7).
        if (!global::MintPlayer.Spark.Abstractions.Builder.SparkStoreOverride.Claims(builder))
            return builder;

        var options = new InMemoryOptions();
        configure?.Invoke(options);

        var services = builder.Services;
        services.AddSingleton(options);
        services.AddScoped<ISparkSession>(sp => sp.GetRequiredService<ISparkStore>().OpenSession());

        // The database, store, query provider, change feed and seeder ([Register]ed in this package).
        services.AddSparkInMemoryServices();
        return builder;
    }
}

/// <summary>Announces the store and runs the seeds, before the host serves its first request.</summary>
[Register(typeof(IHostedService), ServiceLifetime.Singleton, Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class InMemorySeeder : IHostedService
{
    [MintPlayer.SourceGenerators.Attributes.Inject] private readonly ISparkStore store;
    [MintPlayer.SourceGenerators.Attributes.Inject] private readonly InMemoryOptions options;
    [MintPlayer.SourceGenerators.Attributes.Inject] private readonly ILogger<InMemorySeeder> logger;

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        logger.LogWarning("Spark store: in-memory. Data resets on restart.");
        foreach (var seed in options.Seeds)
        {
            using var session = store.OpenSession();
            using (session.IgnoreMaxRequests())
            {
                await seed(session, cancellationToken);
                await session.SaveChangesAsync(cancellationToken);
            }
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
