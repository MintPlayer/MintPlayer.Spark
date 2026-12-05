namespace MintPlayer.Spark.Messaging.Abstractions;

/// <summary>
/// Merges two messages that share a <see cref="BroadcastOptions.CoalesceKey"/> (#766 D7). Register one per message type
/// that is published with a key; a publish with a key and no coalescer is refused.
/// </summary>
/// <typeparam name="TMessage">The message type.</typeparam>
public interface IMessageCoalescer<TMessage>
{
    /// <summary>
    /// One message with the effect of handling <paramref name="older"/> and then <paramref name="newer"/>. Where the two
    /// disagree, <paramref name="newer"/> wins. Called in queue order, so a merge of three is
    /// <c>Merge(Merge(first, second), third)</c>. Must not change its arguments.
    /// </summary>
    TMessage Merge(TMessage older, TMessage newer);
}
