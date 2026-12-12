namespace MintPlayer.Spark.Messaging;

/// <summary>
/// Durable-messaging settings, bound from the <c>Spark:Messaging</c> configuration section and then
/// overridable in code.
/// </summary>
/// <remarks>
/// <b>Never give a collection property a non-empty initializer here.</b> The rule is about
/// <i>collections</i>, not about initializers in general — the binder treats the two kinds
/// differently:
/// <list type="bullet">
/// <item>
/// <b>Scalars</b> (<c>int</c>, <c>TimeSpan</c>, <c>string</c>) — the binder <b>replaces</b> the value.
/// Initialize them freely; <c>MaxAttempts = 5</c> below is correct and a configured <c>1</c> wins.
/// </item>
/// <item>
/// <b>Collections</b> (<c>T[]</c>, <c>List&lt;T&gt;</c>) — the binder <b>appends</b> to whatever is
/// already there. A non-empty initializer therefore survives binding and stays <b>first</b>, which is
/// the position that usually decides behaviour.
/// </item>
/// </list>
/// Note that <c>= []</c> on a collection is not optional politeness: without it the property is
/// <see langword="null"/> and the <c>Resolved*</c> member below would throw.
/// <para>
/// That is not a theoretical concern. It shipped once already, as <b>F14</b>: a configured
/// <c>SparkModulesUrls</c> landed behind the hardcoded <c>http://localhost:8080</c>, and since
/// <c>DocumentStore</c> connects to the first URL, every deployment that configured where its module
/// registry lived was still talking to localhost — with no error and a config file that said
/// otherwise. It was found from the far end, days later, by two processes that could not see each
/// other's data.
/// </para>
/// <para>
/// The pattern to follow instead is <see cref="BackoffDelays"/>: default the property to empty, put
/// the real default in a separate <c>Default*</c> constant, and expose a <c>Resolved*</c> member that
/// picks one. Consumers read the resolved member; nothing reads the raw property.
/// </para>
/// </remarks>
public class SparkMessagingOptions
{
    public int MaxAttempts { get; set; } = 5;

    /// <summary>
    /// How many rate-limit parks (<c>RetryAfterException</c>) cost one attempt of <see cref="MaxAttempts"/>.
    /// A handler is dead-lettered when <c>AttemptCount + RateLimitParks / RateLimitParksPerAttempt &gt;= MaxAttempts</c>
    /// (integer division): with the defaults, 5 genuine errors, 25 parks, or a mix such as 2 errors and 15
    /// parks. Default 5; values below 1 count as 1. Overridable per queue
    /// (<see cref="SparkQueueOptions.RateLimitParksPerAttempt"/>); read it through
    /// <see cref="RateLimitParksPerAttemptFor"/>.
    /// </summary>
    public int RateLimitParksPerAttempt { get; set; } = DefaultRateLimitParksPerAttempt;

    /// <summary>The <see cref="RateLimitParksPerAttempt"/> used when nothing is configured.</summary>
    public const int DefaultRateLimitParksPerAttempt = 5;

    /// <summary>
    /// How often <c>MessageRetrySweeper</c> wakes up messages whose retry backoff or
    /// broadcast delay has elapsed, by setting their <c>WakeUp</c> gate so the queue
    /// subscriptions re-evaluate and redeliver them. This is the redelivery granularity:
    /// a due message is picked up at most this long after <c>NextAttemptAtUtc</c>.
    /// </summary>
    public TimeSpan FallbackPollInterval { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>
    /// How long to wait before each retry, indexed by attempt. Read it through
    /// <see cref="ResolvedBackoffDelays"/>, never directly.
    /// </summary>
    /// <remarks>
    /// Empty by default <b>on purpose</b>, and the reason is the same one that produced F14 in the
    /// replication options: .NET's configuration binder does not replace a collection that already has
    /// elements, it <i>appends</i> to it. A hardcoded initializer here would survive binding and stay
    /// first, so an app configuring a faster schedule would still wait the default five seconds on its
    /// first retry — silently, with a config file that said otherwise. Applying the default at the
    /// point of use is what keeps a configured value from queueing up behind it.
    /// </remarks>
    public TimeSpan[] BackoffDelays { get; set; } = [];

    /// <summary>The schedule used when nothing is configured: 5s, 30s, 2m, 10m, 1h.</summary>
    public static readonly TimeSpan[] DefaultBackoffDelays =
    [
        TimeSpan.FromSeconds(5),
        TimeSpan.FromSeconds(30),
        TimeSpan.FromMinutes(2),
        TimeSpan.FromMinutes(10),
        TimeSpan.FromHours(1),
    ];

    /// <summary>The delays to actually use: what was configured, or the default when nothing was.</summary>
    public TimeSpan[] ResolvedBackoffDelays =>
        BackoffDelays.Length > 0 ? BackoffDelays : DefaultBackoffDelays;

    public int RetentionDays { get; set; } = 7;

    /// <summary>
    /// How long a pump's claim on a message stays valid before <c>MessageRetrySweeper</c> treats the
    /// message as abandoned and returns it to <see cref="Models.EMessageStatus.Pending"/>.
    /// <para>
    /// Renewed at <see cref="ClaimRenewInterval"/> while a handler is running, so this bounds how
    /// long an <i>abandoned</i> message waits — not how long a handler may take. It must still
    /// exceed the container's <c>terminationGracePeriodSeconds</c>, or a pod stopped mid-handler has
    /// its message reclaimed while it is still draining.
    /// </para>
    /// </summary>
    public TimeSpan ClaimTtl { get; set; } = TimeSpan.FromMinutes(5);

    /// <summary>
    /// How often a held claim is renewed while its handler runs. Must be comfortably shorter than
    /// <see cref="ClaimTtl"/>; a third of it is a reasonable ratio.
    /// </summary>
    public TimeSpan ClaimRenewInterval { get; set; } = TimeSpan.FromSeconds(60);

    /// <summary>
    /// Whether each queue gets its own RavenDB data subscription, or all queues share one.
    /// </summary>
    public ESubscriptionMode SubscriptionMode { get; set; } = ESubscriptionMode.SingleSubscription;

    /// <summary>
    /// How long a single message may occupy its queue's pump before it is cancelled and parked.
    /// <para>
    /// This bounds the one failure mode that a retry budget cannot: a handler that <b>hangs</b>. A
    /// handler that throws is parked and the pump moves straight on to the next message, so
    /// failures interleave rather than blocking the head of the lane, and
    /// <see cref="MaxAttempts"/> eventually dead-letters them. But a handler that never returns —
    /// an HTTP call with no timeout, a deadlock, an unbounded loop — holds its lane for ever, and
    /// nothing else rescues it: one message is in flight at a time by design, and the claim is
    /// renewed while it runs, so even the sweeper's reclaim never fires.
    /// </para>
    /// <para>
    /// Generous by default, because the cost of cutting a legitimately slow handler short is worse
    /// than a stuck lane: report parsing and commit assembly are minutes-long by nature. Raise it
    /// for a workload with a genuinely longer tail rather than lowering it to catch hangs sooner —
    /// a hang blocks one queue, while a too-short timeout corrupts every slow message on it.
    /// </para>
    /// <para>
    /// Cancellation is cooperative: it cancels the token the handler was given. A handler that
    /// ignores its <see cref="CancellationToken"/> cannot be interrupted, which is worth knowing
    /// before assuming this makes lanes unblockable.
    /// </para>
    /// <para>
    /// A queue overrides it with <see cref="SparkQueueOptions.HandlerTimeout"/>
    /// (<c>Spark:Messaging:Queues:{name}:HandlerTimeout</c>), so one slow lane does not raise the bound
    /// for every other.
    /// </para>
    /// </summary>
    public TimeSpan HandlerTimeout { get; set; } = TimeSpan.FromMinutes(10);

    /// <summary>
    /// Per-queue settings — throttling, concurrency, attempts, backoff — keyed by queue name
    /// (<c>Spark:Messaging:Queues:{name}</c>). A queue with no entry behaves exactly as before.
    /// Declaring a queue here also makes it a valid <c>BroadcastOptions.Queue</c> target and, in
    /// <see cref="ESubscriptionMode.SubscriptionPerQueue"/> mode, gives it a worker.
    /// <para>
    /// Empty by default (a dictionary is merged by the binder, so an initializer would be kept, not
    /// replaced). Configuration is applied over code for this property; see <see cref="SparkQueueOptions"/>.
    /// </para>
    /// </summary>
    public Dictionary<string, SparkQueueOptions> Queues { get; set; } = new(StringComparer.Ordinal);

    /// <summary>
    /// Queue-name prefixes a library publishes onto without declaring each queue (#766): replication makes a queue per
    /// peer module, named after a module it discovers at run time. The single subscription makes a lane per queue on
    /// demand, so such a queue is handled with the defaults of an undeclared queue (<c>MaxConcurrency</c> 1). Refused in
    /// <see cref="ESubscriptionMode.SubscriptionPerQueue"/> mode, where an undeclared queue would have no worker.
    /// </summary>
    public HashSet<string> DynamicQueuePrefixes { get; } = new(StringComparer.Ordinal);

    /// <summary>Whether <paramref name="queueName"/> starts with one of <see cref="DynamicQueuePrefixes"/>.</summary>
    public bool IsDynamicQueue(string queueName)
        => DynamicQueuePrefixes.Any(prefix => queueName.StartsWith(prefix, StringComparison.Ordinal));

    /// <summary>
    /// How long a coalesced message waits when another process still holds an older message with its key (#766 D7):
    /// a lease that moved, or a dead host's claim not yet reclaimed. The sweeper wakes it at the end.
    /// </summary>
    public TimeSpan CoalesceDeferral { get; set; } = TimeSpan.FromSeconds(2);

    /// <summary>
    /// How long the coalesce step waits for RavenDB's index to include every committed message (#766 D7). Past it the
    /// message is deferred by <see cref="CoalesceDeferral"/> rather than handled on an answer that may miss one.
    /// </summary>
    public TimeSpan CoalesceQueryWait { get; set; } = TimeSpan.FromSeconds(5);

    /// <summary>
    /// The single feeder's page size (#460, M16/M16b): on each subscription wake-up the feeder reads
    /// this many claimable messages from the sorted index (<c>Priority desc, Sequence asc</c>), merges
    /// them with the subscription batch (also at most this many), and claims the lot highest priority
    /// first, deferring messages a throttled queue cannot start yet without routing them, in one write
    /// per priority. Default 256; clamped to 1–4096. Up to twice this many claims are taken per wake-up,
    /// so it should stay well below what the lanes drain within <see cref="ClaimTtl"/>.
    /// <see cref="ESubscriptionMode.SingleSubscription"/> only.
    /// </summary>
    public int FeederBatchSize { get; set; } = DefaultFeederBatchSize;

    /// <summary>The page size used when nothing is configured.</summary>
    public const int DefaultFeederBatchSize = 256;

    /// <summary>The settings for <paramref name="queueName"/>, or null when the queue has none.</summary>
    public SparkQueueOptions? QueueOptionsFor(string queueName)
        => Queues.TryGetValue(queueName, out var queue) ? queue : null;

    /// <summary>The handler timeout of <paramref name="queueName"/>: its <see cref="SparkQueueOptions.HandlerTimeout"/>, or <see cref="HandlerTimeout"/>.</summary>
    public TimeSpan HandlerTimeoutFor(string queueName)
        => QueueOptionsFor(queueName)?.HandlerTimeout ?? HandlerTimeout;

    /// <summary>
    /// The rate-limit parks per attempt of <paramref name="queueName"/>: its
    /// <see cref="SparkQueueOptions.RateLimitParksPerAttempt"/>, or <see cref="RateLimitParksPerAttempt"/>; at least 1.
    /// </summary>
    public int RateLimitParksPerAttemptFor(string queueName)
        => Math.Max(1, QueueOptionsFor(queueName)?.RateLimitParksPerAttempt ?? RateLimitParksPerAttempt);

    /// <summary>The priority of <paramref name="queueName"/>: its setting, or <see cref="SparkQueuePriority.Normal"/>.</summary>
    public SparkQueuePriority PriorityFor(string queueName)
        => QueueOptionsFor(queueName)?.Priority ?? SparkQueuePriority.Normal;
}

/// <summary>
/// How the messaging host maps queues onto RavenDB data subscriptions.
/// </summary>
public enum ESubscriptionMode
{
    /// <summary>
    /// One subscription (<c>SparkMessaging</c>) for every queue, with per-queue FIFO provided by
    /// in-process pumps. The default, because RavenDB caps subscriptions per database — 3 on a
    /// Community licence — so one-per-queue turned "how many queues may this app have?" into a
    /// licensing question, and exceeding it killed queues silently.
    /// </summary>
    SingleSubscription = 0,

    /// <summary>
    /// One subscription per queue name (<c>SparkMessaging-{queue}</c>), the behaviour before the
    /// single-subscription rework. Costs one subscription per queue, and is worth it only where the
    /// licence has headroom and server-side per-queue isolation is genuinely wanted — a queue whose
    /// documents are never even delivered to this process cannot be delayed by a busy feeder.
    /// </summary>
    SubscriptionPerQueue = 1,
}
