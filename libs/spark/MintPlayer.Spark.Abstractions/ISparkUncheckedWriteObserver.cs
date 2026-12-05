namespace MintPlayer.Spark.Abstractions;

/// <summary>
/// Observes a write that bypasses the persistent-object pipeline (and with it the interceptors): the unchecked helpers
/// of <see cref="IDatabaseAccess"/> (#766 D6). Replication uses it to send such a write to the other modules.
/// </summary>
/// <remarks>
/// Called after the write is in the request's <see cref="Storage.ISparkSession"/> and before its commit. What the observer
/// stores in that session commits with the write, or not at all. A write made through a session directly is not
/// observed; Replication's reconciliation repairs what it misses.
/// </remarks>
public interface ISparkUncheckedWriteObserver
{
    /// <summary>Whether writes to <paramref name="entityType"/> interest this observer.</summary>
    bool Observes(Type entityType);

    /// <summary><paramref name="entity"/> is about to be committed, created or replaced.</summary>
    ValueTask OnStoringAsync(object entity, CancellationToken cancellationToken = default);

    /// <summary>The document <paramref name="id"/> of <paramref name="entityType"/> is about to be deleted.</summary>
    ValueTask OnDeletingAsync(Type entityType, string id, CancellationToken cancellationToken = default);
}
