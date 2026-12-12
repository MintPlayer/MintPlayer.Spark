using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Relational.Storage;

namespace MintPlayer.Spark.Relational.Schema;

/// <summary>The database and the framework migrations, under the migration guard; never the app's (<see cref="ISparkStoreBootstrap"/>).</summary>
internal sealed class RelationalStoreBootstrap : ISparkStoreBootstrap
{
    private readonly RelationalSparkStore store;

    public RelationalStoreBootstrap(RelationalSparkStore store) => this.store = store;

    public async Task EnsureFrameworkAsync(CancellationToken cancellationToken = default)
    {
        await using var guard = await store.Setup.Dialect.AcquireMigrationGuardAsync(store.ConnectionString, cancellationToken);
        await RelationalSchema.ApplyFrameworkAsync(store, cancellationToken);
    }
}
