using MintPlayer.Spark.Abstractions.Storage;
using Raven.Client.Documents;
using Raven.Client.Exceptions;
using Raven.Client.ServerWide.Operations;

namespace MintPlayer.Spark.Storage.Raven;

/// <summary>
/// Creates the database when the server lacks it (<see cref="ISparkStoreBootstrap"/>), in every environment: the store
/// it serves holds only framework values, such as Replication's registry. RavenDB needs no tables.
/// </summary>
internal sealed class RavenStoreBootstrap : ISparkStoreBootstrap
{
    private readonly IDocumentStore store;

    public RavenStoreBootstrap(IDocumentStore store) => this.store = store;

    public async Task EnsureFrameworkAsync(CancellationToken cancellationToken = default)
    {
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
