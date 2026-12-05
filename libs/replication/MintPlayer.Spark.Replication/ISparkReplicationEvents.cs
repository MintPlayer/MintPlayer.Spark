namespace MintPlayer.Spark.Replication;

/// <summary>
/// What an app hears about replication, on the consumer (D12). Register an implementation to tell the editing user, for
/// example with <c>ISparkNotifier</c>: Replication does not depend on the notification package.
/// </summary>
public interface ISparkReplicationEvents
{
    /// <summary>
    /// The owner refused an edit of a copy for good: a right, a validation rule, a reference it doesn't know, a row it
    /// deleted. The owner sends its own row back, which reverts the copy, and the copy shows the reason until the next
    /// edit of the row is accepted. Runs in a scope of its own; save what you store.
    /// </summary>
    ValueTask OnWriteBackRefusedAsync(SparkWriteBackRefusal refusal, CancellationToken cancellationToken);
}

/// <summary>A refused edit of a copy.</summary>
/// <param name="Owner">The module that refused it.</param>
/// <param name="Collection">The copy's collection.</param>
/// <param name="DocumentId">The row.</param>
/// <param name="InitiatorId">The user who made the edit, when it was made by one.</param>
/// <param name="Reason">The owner's reason, for the user.</param>
public sealed record SparkWriteBackRefusal(string Owner, string Collection, string DocumentId, string? InitiatorId, string Reason);
