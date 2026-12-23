using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Configuration;
using Raven.Client.Documents;
using Raven.Client.Exceptions;
using Raven.Client.ServerWide.Operations;

namespace MintPlayer.Spark.Storage.Raven;

/// <summary>
/// Waits for the server, and creates the database when it lacks it (<see cref="ISparkStoreBootstrap"/>), in every environment: the store
/// it serves holds only framework values, such as Replication's registry. RavenDB needs no tables.
/// </summary>
internal sealed partial class RavenStoreBootstrap : ISparkStoreBootstrap
{
    [Inject] private readonly IDocumentStore store;
    [Inject] private readonly RavenDbOptions options;

    public async Task EnsureFrameworkAsync(CancellationToken cancellationToken = default)
    {
        await RavenStoreConnection.WaitForServerAsync(store, options, cancellationToken);

        var record = await store.Maintenance.Server.SendAsync(new GetDatabaseRecordOperation(store.Database), cancellationToken);
        if (record is not null)
            return;

        try
        {
            await store.Maintenance.Server.SendAsync(
                new CreateDatabaseOperation(o => o.Regular(store.Database).WithReplicationFactor(1)), cancellationToken);
        }
        catch (ConcurrencyException)
        {
            // Another instance created it first.
        }
    }
}
