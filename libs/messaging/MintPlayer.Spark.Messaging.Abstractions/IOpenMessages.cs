namespace MintPlayer.Spark.Messaging.Abstractions;

/// <summary>
/// The messages of a coalesce key that have not been handled yet (#766 D17): pending, in flight, or failed and waiting
/// for their retry. Replication reads it to leave an incoming change alone while the user's own change to the same row
/// is still on its way.
/// </summary>
public interface IOpenMessages
{
    /// <summary>The open messages of <typeparamref name="TMessage"/> under <paramref name="coalesceKey"/>, oldest first.</summary>
    /// <exception cref="TimeoutException">The store's index of messages did not catch up, so the answer could miss a message.</exception>
    Task<IReadOnlyList<SparkOpenMessage<TMessage>>> GetAsync<TMessage>(string coalesceKey, CancellationToken cancellationToken = default);
}

/// <summary>An open message and whether its recipient is handling it right now.</summary>
/// <param name="Message">The payload.</param>
/// <param name="IsProcessing">
/// A recipient is handling it at this moment. Its outcome may already be decided elsewhere: a reply to it can arrive before
/// the handler returns, as Replication's revert of a refused write-back does.
/// </param>
public sealed record SparkOpenMessage<TMessage>(TMessage Message, bool IsProcessing);
