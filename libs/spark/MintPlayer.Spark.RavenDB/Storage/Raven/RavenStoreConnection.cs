using Microsoft.Extensions.Hosting;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Configuration;
using Raven.Client.Documents;
using Raven.Client.ServerWide.Operations;

namespace MintPlayer.Spark.Storage.Raven;

/// <summary>
/// Waits for the RavenDB server, which may start after the application (docker-compose), and creates the database in Development or
/// with <see cref="RavenDbOptions.EnsureDatabaseCreated"/>.
/// </summary>
internal sealed partial class RavenStoreConnection : ISparkStoreConnection
{
    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly RavenDbOptions options;
    [Inject] private readonly IHostEnvironment environment;

    public async Task ConnectAsync(CancellationToken cancellationToken = default)
    {
        await WaitForServerAsync(store, options, cancellationToken);

        if (!environment.IsDevelopment() && !options.EnsureDatabaseCreated)
            return;

        var names = await store.Maintenance.Server.SendAsync(new GetDatabaseNamesOperation(0, int.MaxValue), cancellationToken);
        if (!names.Contains(store.Database, StringComparer.OrdinalIgnoreCase))
        {
            await store.Maintenance.Server.SendAsync(
                new CreateDatabaseOperation(o => o.Regular(store.Database).WithReplicationFactor(1)), cancellationToken);
        }
    }

    /// <summary>Asks the server until it answers, <see cref="RavenDbOptions.MaxConnectionRetries"/> times. Zero asks nothing.</summary>
    internal static async Task WaitForServerAsync(IDocumentStore store, RavenDbOptions options, CancellationToken cancellationToken = default)
    {
        var delay = TimeSpan.FromSeconds(Math.Max(options.RetryDelaySeconds, 1));
        for (var attempt = 1; attempt <= options.MaxConnectionRetries; attempt++)
        {
            try
            {
                await store.Maintenance.Server.SendAsync(new GetDatabaseNamesOperation(0, 1), cancellationToken);
                if (attempt > 1)
                    Console.WriteLine($"Successfully connected to RavenDB after {attempt} attempts.");
                return;
            }
            catch (Exception ex) when (attempt < options.MaxConnectionRetries && !cancellationToken.IsCancellationRequested)
            {
                Console.WriteLine($"Waiting for RavenDB to become available (attempt {attempt}/{options.MaxConnectionRetries}): {ex.Message}");
                await Task.Delay(delay, cancellationToken);
            }
        }
    }
}
