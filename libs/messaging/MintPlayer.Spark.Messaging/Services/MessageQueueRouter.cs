using System.Collections.Concurrent;
using System.Threading.Channels;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Messaging.Services;

/// <summary>
/// Fans claimed messages out to one in-process FIFO lane per queue name, and runs a pump per lane.
/// <para>
/// This is what replaces one-RavenDB-subscription-per-queue. A single subscription delivers every
/// queue's messages to <see cref="MessageFeeder"/>, which claims each one and hands it here; the
/// per-queue lanes restore the two properties the old design got from the server:
/// </para>
/// <list type="bullet">
/// <item><b>FIFO within a queue</b> — one lane is one channel drained by exactly one pump with at
/// most one message in flight, so message order within a queue is the order the feeder saw, which
/// is document etag order.</item>
/// <item><b>Isolation between queues</b> — lanes are independent tasks, so a handler blocking for
/// ten minutes on the report-parsing queue does not delay a card move on another queue. This was
/// the explicit requirement: large jobs must not hinder small ones.</item>
/// </list>
/// <para>
/// What it does <i>not</i> reproduce is server-side isolation: every queue's documents now travel
/// through one subscription and one feeder. <see cref="ESubscriptionMode.SubscriptionPerQueue"/>
/// remains available for deployments that want that back and have the licence headroom.
/// </para>
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class MessageQueueRouter : IAsyncDisposable
{
    /// <summary>
    /// Claimed-but-unprocessed messages held per lane. Only ids travel, so the memory cost is
    /// small; the bound exists to stop an unbounded backlog of claims whose TTLs are all ticking.
    /// Reaching it applies backpressure to the feeder, which is the correct response — the claims
    /// already taken are more urgent than accepting more.
    /// </summary>
    private const int LaneCapacity = 512;

    [Inject] private readonly MessageProcessor processor;
    [Inject] private readonly ISparkStore documentStore;
    [Inject] private readonly IOptions<SparkMessagingOptions> optionsAccessor;
    [Inject] private readonly ILogger<MessageQueueRouter> logger;

    // Lazy, not Lane, and the difference matters: ConcurrentDictionary.GetOrAdd may invoke its
    // factory more than once under contention and discard the losers. The factory here *starts a
    // pump task*, so a discarded lane would leak a task reading a channel nothing ever writes to.
    // Lazy<T> with ExecutionAndPublication guarantees the pump is created exactly once per queue.
    private readonly ConcurrentDictionary<string, Lazy<Lane>> lanes = new(StringComparer.Ordinal);
    private CancellationTokenSource? lifetime;

    private SparkMessagingOptions Options => optionsAccessor.Value;

    /// <summary>Number of live lanes. For tests and diagnostics.</summary>
    internal int LaneCount => lanes.Count;

    /// <summary>
    /// Starts a lease's worth of routing. Called once per lease held: a host that loses the lease and takes it back
    /// calls it again, after <see cref="StopAsync"/> has emptied the lanes of the previous lease.
    /// </summary>
    public void Start(CancellationToken stoppingToken)
    {
        // A lifetime left over means StopAsync did not run; cancel it rather than leak its pumps.
        if (Interlocked.Exchange(ref lifetime, CancellationTokenSource.CreateLinkedTokenSource(stoppingToken)) is { } stale)
        {
            stale.Cancel();
            stale.Dispose();
        }
    }

    /// <summary>
    /// Routes a claimed message to its queue's lane, creating the lane on first use. Completes when
    /// the message has been accepted into the lane, not when it has been processed — awaiting it
    /// applies the feeder backpressure described on <see cref="LaneCapacity"/>.
    /// </summary>
    public ValueTask RouteAsync(string queueName, string messageId, CancellationToken cancellationToken)
        => RouteAsync(queueName, messageId, expedite: false, cancellationToken);

    /// <summary>
    /// <see cref="RouteAsync(string, string, CancellationToken)"/> for a message that may be expedited
    /// (<see cref="Models.SparkMessage.Expedite"/>, R29): the lane serves it before the normal ids it holds,
    /// within the starvation cap of <see cref="LaneBuffer"/>.
    /// </summary>
    public async ValueTask RouteAsync(string queueName, string messageId, bool expedite, CancellationToken cancellationToken)
    {
        var lane = lanes.GetOrAdd(
            queueName,
            static (name, self) => new Lazy<Lane>(
                () => self.CreateLane(name), LazyThreadSafetyMode.ExecutionAndPublication),
            this).Value;

        await lane.Buffer.WriteAsync(messageId, expedite, cancellationToken);
        Routed?.Invoke(queueName, messageId);
    }

    /// <summary>Ids routed to <paramref name="queueName"/>'s lane and not yet taken by a pump. For tests and diagnostics.</summary>
    internal int BufferedCount(string queueName)
        => lanes.TryGetValue(queueName, out var lane) && lane.IsValueCreated ? lane.Value.Buffer.Count : 0;

    /// <summary>
    /// Raised after a message is accepted into its lane, in the order the feeder served it. For tests
    /// and spikes that pin the feeder's serve order; lanes run concurrently, so handler start times cannot.
    /// </summary>
    internal event Action<string, string>? Routed;

    private Lane CreateLane(string queueName)
    {
        // MaxConcurrency > 1 trades this queue's FIFO for throughput: N pumps drain one channel.
        var pumps = Math.Max(1, Options.QueueOptionsFor(queueName)?.MaxConcurrency ?? 1);

        // Expedited and normal ids share the one capacity (R29); the pumps share one starvation counter.
        var buffer = new LaneBuffer(LaneCapacity);

        logger.LogInformation("Started {Pumps} message pump(s) for queue '{QueueName}'", pumps, queueName);
        var lane = new Lane(buffer);
        var token = lifetime?.Token ?? CancellationToken.None;
        lane.PumpTask = pumps == 1
            ? PumpAsync(queueName, buffer, token)
            : Task.WhenAll(Enumerable.Range(0, pumps).Select(_ => PumpAsync(queueName, buffer, token)));
        return lane;
    }

    /// <summary>Number of lanes whose pump has actually been started. For tests and diagnostics.</summary>
    internal int StartedLaneCount => lanes.Values.Count(l => l.IsValueCreated);

    /// <summary>
    /// Drains one lane, strictly serially. One message in flight at a time is what makes a queue
    /// FIFO; parallelism across queues comes from there being one of these per queue. The only
    /// exception is a queue configured with <see cref="SparkQueueOptions.MaxConcurrency"/> above 1,
    /// which runs that many of these on one channel and is FIFO no longer.
    /// </summary>
    private async Task PumpAsync(string queueName, LaneBuffer buffer, CancellationToken cancellationToken)
    {
        await foreach (var messageId in buffer.ReadAllAsync(cancellationToken))
        {
            try
            {
                // Claim renewal + HandlerTimeout, shared with the per-queue worker.
                await ClaimedExecution.RunAsync(
                    documentStore, Options, logger, messageId, Options.HandlerTimeoutFor(queueName),
                    (writes, token) => processor.ProcessAsync(messageId, MessageClaims.NodeId, token, cancellationToken, writes),
                    cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                // Shutting down. The message stays claimed and is reclaimed by the sweeper once
                // its TTL lapses, so it is not lost.
                logger.LogInformation(
                    "Pump for queue '{QueueName}' cancelled while processing {MessageId}; it will be reclaimed",
                    queueName, messageId);
                break;
            }
            catch (Exception ex)
            {
                // MessageProcessor already parks a message whose handlers threw, so reaching here
                // means the failure was in the claim/renewal plumbing itself. Never let it kill the
                // pump: one poisoned message must not take a whole queue down with it.
                logger.LogError(ex, "Pump for queue '{QueueName}' failed on message {MessageId}", queueName, messageId);
            }
        }

        logger.LogInformation("Message pump for queue '{QueueName}' stopped", queueName);
    }

    /// <summary>
    /// Stops accepting work and waits for in-flight messages to finish, up to
    /// <paramref name="timeout"/>. Called before the lease is released, so the incoming host cannot
    /// start the same queues while this one is still draining them.
    /// </summary>
    public async Task DrainAsync(TimeSpan timeout)
    {
        // Only lanes already created — never .Value on an unrealized Lazy, which would start a pump
        // during shutdown.
        var live = lanes.Values.Where(l => l.IsValueCreated).Select(l => l.Value).ToArray();

        foreach (var lane in live)
            lane.Buffer.TryComplete();

        var pumps = live.Select(l => l.PumpTask).OfType<Task>().ToArray();
        if (pumps.Length == 0)
            return;

        await Task.WhenAny(Task.WhenAll(pumps), Task.Delay(timeout));

        if (!pumps.All(p => p.IsCompleted))
        {
            logger.LogWarning(
                "Message pumps did not drain within {Timeout}; remaining messages stay claimed and "
                + "will be reclaimed after SparkMessagingOptions.ClaimTtl", timeout);
        }
    }

    /// <summary>
    /// The failure bound on waiting for cancelled pumps to unwind in <see cref="DisposeAsync"/>. A cancelled
    /// handler normally ends in milliseconds (its HTTP request or database call is cancelled, the processor records
    /// the outcome); one that ignores its token is abandoned after this, with a warning.
    /// </summary>
    internal static readonly TimeSpan PumpStopTimeout = TimeSpan.FromSeconds(5);

    public ValueTask DisposeAsync() => new(StopAsync());

    /// <summary>
    /// Cancels the pumps, waits for them (bounded by <see cref="PumpStopTimeout"/>) and drops every lane, so the
    /// router is empty again. Runs at the end of every messaging teardown, not only at disposal: the lanes'
    /// channels were completed by <see cref="DrainAsync"/>, and a host that takes the lease back after losing it
    /// would otherwise route into a completed channel (<c>ChannelClosedException</c>; Q-M11e follow-up,
    /// docs/seo_analyzer_PRD.md §12). The next <see cref="Start"/> then builds fresh lanes on first use.
    /// </summary>
    public async Task StopAsync()
    {
        // The pumps, taken before ownership: a concurrent disposer clears the lanes.
        var pumps = lanes.Values.Where(l => l.IsValueCreated).Select(l => l.Value.PumpTask).OfType<Task>().ToArray();

        // ⚠️ Take ownership atomically. Disposal happens twice by design (MessageSubscriptionManager.
        // StopAsync and the container that owns this singleton), and a check-then-act across the
        // await let both callers through, so the second dereferenced a field the first had cleared.
        var owned = Interlocked.Exchange(ref lifetime, null);
        if (owned is not null)
        {
            await owned.CancelAsync();

            // Wait for the cancelled pumps to unwind. Without this they ran on after StopAsync returned and
            // logged their handlers' cancellations into a host that had been disposed meanwhile (Q-M11e,
            // docs/seo_analyzer_PRD.md §12): no pump may outlive the stop that cancelled it.
            if (pumps.Length > 0)
            {
                await Task.WhenAny(Task.WhenAll(pumps), Task.Delay(PumpStopTimeout));
                if (!pumps.All(p => p.IsCompleted))
                {
                    logger.LogWarning(
                        "Message pumps did not stop within {Timeout} of being cancelled; a handler is ignoring its "
                        + "cancellation token, and its message is reclaimed after SparkMessagingOptions.ClaimTtl", PumpStopTimeout);
                }
            }

            owned.Dispose();
        }

        lanes.Clear();
    }

    private sealed class Lane(LaneBuffer buffer)
    {
        public LaneBuffer Buffer { get; } = buffer;
        public Task? PumpTask { get; set; }
    }
}
