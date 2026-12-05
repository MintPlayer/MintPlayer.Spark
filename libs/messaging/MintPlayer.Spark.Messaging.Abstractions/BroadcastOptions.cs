namespace MintPlayer.Spark.Messaging.Abstractions;

/// <summary>
/// Per-publish settings for <see cref="IMessageBus.BroadcastAsync{TMessage}(TMessage, BroadcastOptions, CancellationToken)"/>.
/// Every property is optional; an empty instance behaves exactly like a plain
/// <see cref="IMessageBus.BroadcastAsync{TMessage}(TMessage, CancellationToken)"/>.
/// </summary>
public sealed record BroadcastOptions
{
    /// <summary>
    /// Enqueue at most once for this key: a second publish of the same message type with the same
    /// key does nothing while the first document exists (see
    /// <see cref="IMessageBus.BroadcastOnceAsync{TMessage}(TMessage, string, CancellationToken)"/>).
    /// <para>
    /// The key is <b>namespaced by message type</b> and <b>hashed</b> into the document id, so two
    /// message types may use the same key, and two keys that differ only in characters an id cannot
    /// hold (<c>a:b</c> and <c>a/b</c>) or in letter case no longer collide.
    /// </para>
    /// </summary>
    public string? DeduplicationKey { get; init; }

    /// <summary>Do not deliver before this much time has passed.</summary>
    public TimeSpan? Delay { get; init; }

    /// <summary>
    /// Attempts per handler before it is dead-lettered. Overrides the queue's
    /// <c>SparkQueueOptions.MaxAttempts</c> and the global <c>SparkMessagingOptions.MaxAttempts</c>.
    /// </summary>
    public int? MaxAttempts { get; init; }

    /// <summary>
    /// After this instant the message is never handled: it is dead-lettered with reason
    /// <c>Expired</c> instead — when it is picked up after the instant, when a retry or a throttle
    /// slot would fall after it, whichever comes first. The motivating case is a password-reset mail
    /// whose token expires: sending it late is worse than not sending it.
    /// </summary>
    public DateTime? ExpiresAtUtc { get; init; }

    /// <summary>
    /// Publish onto this queue instead of the one the message type declares
    /// (<see cref="MessageQueueAttribute"/>, or the derived type name). The queue must be declared
    /// under <c>SparkMessagingOptions.Queues</c> (<c>Spark:Messaging:Queues:{name}</c>) — an
    /// undeclared name is refused at publish, because a queue that no consumer knows about is a
    /// queue whose messages are never handled. A name under one of
    /// <c>SparkMessagingOptions.DynamicQueuePrefixes</c> needs no declaration (a lane is made per queue on demand).
    /// </summary>
    public string? Queue { get; init; }

    /// <summary>
    /// Coalesce by this key (#766 D7): the messages on one queue that share a key are applied in the order they were
    /// queued, never an older after a newer one, and the open ones are merged into one before a handler runs. The
    /// message type must have an <see cref="IMessageCoalescer{TMessage}"/>.
    /// <para>
    /// When a message with a key is about to be handled, every other message on its queue with the same key that has not
    /// finished is merged into it, in queue order, through the coalescer, and ends as <c>Superseded</c>. A failed message
    /// is therefore folded into the next one for its key instead of being retried after it, and a burst of messages is
    /// handled once. A message of the key that another process holds holds this one back until it settles.
    /// </para>
    /// <para>
    /// Unlike <see cref="DeduplicationKey"/>, a key changes nothing at publish: the message is stored as usual (in the
    /// caller's unit of work with <see cref="IMessageBus.EnqueueAsync{TMessage}"/>), so it can never fail the caller's
    /// write. The two cannot be combined.
    /// </para>
    /// </summary>
    public string? CoalesceKey { get; init; }

    /// <summary>
    /// Replace the stored payload with an empty string once the message reaches a terminal status
    /// (Completed or DeadLettered). For payloads carrying secrets — reset or confirmation tokens —
    /// that would otherwise sit in the database for the whole retention window. A scrubbed
    /// dead-letter cannot be replayed; that is the price.
    /// </summary>
    public bool ScrubPayloadOnTerminal { get; init; }

    /// <summary>
    /// Expedite the message within its queue: the queue's lane takes its oldest expedited message before
    /// any normal one. <b>Use only for rare, human-triggered messages</b> — somebody clicked a button and
    /// is waiting for the result (an onboarding click, "run now", an <c>approve</c> comment). Never for
    /// fan-outs, schedules or webhook traffic: the flag on bulk work only holds up everything else.
    /// <para>
    /// The lane stays serial (<c>SparkQueueOptions.MaxConcurrency</c> is unchanged), so this reorders,
    /// never parallelises. Normal messages are not starved: after 10 expedited messages in a row, one
    /// ready normal message goes next. The feeder also pulls expedited messages ahead within a queue
    /// priority (the queue's <c>SparkQueueOptions.Priority</c> still ranks first). Persisted on the
    /// message (<c>SparkMessage.Expedite</c>), so a retry keeps it. Named apart from the queue-level
    /// priority on purpose: this is the R29 "priority" bool of the dependency-updates PRD.
    /// <c>SingleSubscription</c> mode only; in <c>SubscriptionPerQueue</c> mode each queue is delivered in
    /// commit order and this is ignored.
    /// </para>
    /// </summary>
    public bool Expedite { get; init; }
}
