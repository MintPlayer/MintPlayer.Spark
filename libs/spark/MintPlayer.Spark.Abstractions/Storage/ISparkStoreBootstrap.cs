namespace MintPlayer.Spark.Abstractions.Storage;

/// <summary>
/// Makes a store usable for the framework's own values, without an app model: it creates the database when it is
/// missing and, on a relational store, the framework tables (<see cref="ISparkAtomicValues"/> among them). Never the
/// app's migrations.
/// </summary>
/// <remarks>
/// For a store a library keeps beside the app's, such as Replication's shared registry (#766 D11), whose only state is
/// compare-and-swap values. A provider that needs nothing (InMemory) registers none.
/// </remarks>
public interface ISparkStoreBootstrap
{
    Task EnsureFrameworkAsync(CancellationToken cancellationToken = default);
}
