using System.Runtime.ExceptionServices;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Storage;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.SubscriptionWorker;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

namespace MintPlayer.Spark.Messaging.Services;

/// <summary>
/// Owns the messaging host's lifecycle: prunes legacy subscriptions, competes for the messaging
/// lease, and while it holds the lease runs either the single feeder plus per-queue pumps
/// (<see cref="ESubscriptionMode.SingleSubscription"/>) or one worker per queue
/// (<see cref="ESubscriptionMode.SubscriptionPerQueue"/>).
/// </summary>
[Register(typeof(IHostedService), ServiceLifetime.Singleton, Mode = ERegistrationMode.TryAddEnumerable)]
internal sealed partial class MessageSubscriptionManager : BackgroundService
{
    [Inject] private readonly IServiceProvider serviceProvider;
    [Inject] private readonly ISparkStore documentStore;
    [Inject] private readonly ISparkSubscriptions subscriptions;
    [Inject] private readonly IOptions<SparkMessagingOptions> options;
    [Inject] private readonly ILogger<MessageSubscriptionManager> logger;
    [Inject] private readonly ILoggerFactory loggerFactory;
    [Inject] private readonly MessagingLeaseManager leaseManager;
    [Inject] private readonly LegacySubscriptionCleanup legacyCleanup;
    [Inject] private readonly MessageQueueRouter router;
    [Inject] private readonly MessageProcessor processor;
    [Inject] private readonly ISparkStoreReadiness storeReadiness;

    private readonly List<MessageSubscriptionWorker> perQueueWorkers = new();
    private MessageFeeder? feeder;
    private Task? feederTask;
    private CancellationTokenSource? leaseLifetime;
    private volatile bool isLeader;

    /// <summary>
    /// Cancelled first thing in <see cref="StopAsync"/>, to end the lease loop before the teardown
    /// runs. The host's stopping token only fires in <c>base.StopAsync</c>, after the drain, so on
    /// its own it leaves the loop running through the whole drain: a renewal falling due there saw
    /// <c>isLeader == false</c>, re-acquired its own lease and started a second feeder on a host
    /// that was stopping.
    /// </summary>
    private readonly CancellationTokenSource stopRequested = new();

    /// <summary>Whether this host currently holds the messaging lease. For tests and diagnostics.</summary>
    internal bool IsLeader => isLeader;

    /// <summary>The running feeder, while this host leads in <see cref="ESubscriptionMode.SingleSubscription"/> mode. For spikes and diagnostics.</summary>
    internal MessageFeeder? Feeder => feeder;

    /// <summary>#800 D4: how long after the feeder or a per-queue worker ends before it is replaced. Settable for tests.</summary>
    internal TimeSpan RestartDelay { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>#800 D4: how long a replacement must stay up before its failed restarts are forgotten. Settable for tests.</summary>
    internal TimeSpan StableUptime { get; set; } = TimeSpan.FromMinutes(5);

    /// <summary>#800 D4: the failed restarts in a row of one worker after which the host releases the lease.</summary>
    internal const int MaxFailedRestarts = 3;

    /// <summary>
    /// #800 D4: what this host runs while it leads, the feeder or one worker per queue, each watched for an ending. Only
    /// the lease loop touches the list: <see cref="StartMessagingAsync"/> fills it and supervision reads it.
    /// </summary>
    private readonly List<SupervisedWorker> supervised = new();

    /// <summary>The lease lifetime's token, for a replacement started after <see cref="StartMessagingAsync"/>.</summary>
    private CancellationToken leaseToken;

    private SparkMessagingOptions Options => options.Value;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Prune first, and in this method rather than a migration or the middleware registry: the
        // prune and the create that follows it are then straight-line async code with no blocking
        // call and no ordering argument to defend. See LegacySubscriptionCleanup.
        using var loop = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken, stopRequested.Token);
        var loopToken = loop.Token;

        // Not before the schema (#536 D41): a hosted service starts before UseSpark migrates a relational store, and
        // the lease's first read found no table. The retry sweeper needs no gate of its own: it runs only while this
        // loop holds the lease.
        await storeReadiness.WaitAsync(loopToken);

        // #800 D9: single-subscription mode only. The legacy names are SparkMessaging-{queue}, which is exactly what
        // per-queue mode names its live subscriptions: a host starting in that mode deleted its own leader's.
        if (Options.SubscriptionMode == ESubscriptionMode.SingleSubscription)
            await legacyCleanup.RunAsync(loopToken);

        // Declared queues count too: a BroadcastOptions.Queue override may only name a declared queue,
        // and in per-queue mode a queue with no worker is a queue nobody drains.
        var queueNames = DiscoverQueueNames(serviceProvider)
            .Union(Options.Queues.Keys.Where(Services.QueueNames.IsValid), StringComparer.Ordinal)
            .ToList();

        if (Options.SubscriptionMode == ESubscriptionMode.SubscriptionPerQueue)
        {
            foreach (var (name, queue) in Options.Queues)
            {
                if (queue.MaxConcurrency > 1)
                    logger.LogWarning(
                        "Queue '{QueueName}' sets MaxConcurrency = {MaxConcurrency}, which only applies in "
                        + "SingleSubscription mode; in SubscriptionPerQueue mode it is handled one message at a time",
                        name, queue.MaxConcurrency);
            }
        }
        if (queueNames.Count == 0)
        {
            logger.LogWarning(
                "No message queues discovered from IRecipient<T> registrations. MessageSubscriptionManager will not start.");
            return;
        }

        logger.LogInformation(
            "MessageSubscriptionManager discovered {Count} queue(s) in {Mode} mode: {Queues}",
            queueNames.Count, Options.SubscriptionMode, string.Join(", ", queueNames));

        // The delays wake on loopToken, so a stop ends the loop at once. The lease requests run on
        // stoppingToken, which StopAsync does not cancel until the loop has exited: an acquire that is
        // in flight when the stop arrives completes, and the check below hands its lease to the
        // teardown's release instead of starting anything.
        while (!loopToken.IsCancellationRequested)
        {
            try
            {
                await RunRoundAsync(queueNames, loopToken, stoppingToken);
            }
            catch (OperationCanceledException) when (loopToken.IsCancellationRequested)
            {
                break;
            }
            catch (SubscriptionRefusedException refused)
            {
                // #800 D13: the store refused a subscription at its first start: wrong code or configuration, which no
                // restart mends. Messaging is torn down and the lease released, and the refusal stops the host
                // (BackgroundServiceExceptionBehavior.StopHost), as it does for a hosted subscription worker.
                logger.LogCritical(refused.Refusal, "{Worker} was refused by the store at its first start; messaging stops the host",
                    refused.Worker);
                await TearDownAfterFailureAsync(stoppingToken);
                ExceptionDispatchInfo.Throw(refused.Refusal);
            }
            catch (Exception ex)
            {
                // #800 D3, the last line. A store error on the lease never gets here (D2 makes it an answer), nor does
                // a feeder that ends (D4 supervises it). Whatever else escapes a round must not end this loop: an
                // exception out of ExecuteAsync stops the whole host (BackgroundServiceExceptionBehavior.StopHost).
                logger.LogError(ex, "The messaging lease loop failed; tearing messaging down if it runs, and trying again in {Delay}",
                    MessagingLeaseManager.StandbyPollInterval);
                await TearDownAfterFailureAsync(stoppingToken);
                await SafeDelayAsync(MessagingLeaseManager.StandbyPollInterval, loopToken);
            }
        }
    }

    /// <summary>One round of the lease loop: acquire on standby, or renew while leading.</summary>
    private async Task RunRoundAsync(List<string> queueNames, CancellationToken loopToken, CancellationToken stoppingToken)
    {
        if (!isLeader)
        {
            if (await leaseManager.TryAcquireAsync(stoppingToken))
            {
                if (loopToken.IsCancellationRequested)
                    return; // Stopping: StopAsync releases the lease we just took.

                isLeader = true;
                leaseManager.IsHeld = true;
                await StartMessagingAsync(queueNames, stoppingToken);
            }
            else
            {
                // Standby. Nothing runs here: no feeder, no pumps, no sweeper. The subscription
                // itself would tolerate a second worker — WaitForFree parks it — but N sweepers
                // patching the same documents and N hosts deploying the same indexes are worth
                // avoiding.
                await SafeDelayAsync(MessagingLeaseManager.StandbyPollInterval, loopToken);
                return;
            }
        }

        // Until the renewal falls due, watch what runs (D4): an ending is noticed when it happens, not at the renewal.
        await SuperviseUntilAsync(DateTimeOffset.UtcNow + MessagingLeaseManager.RenewInterval, loopToken, stoppingToken);
        if (loopToken.IsCancellationRequested || !isLeader)
            return; // Stopping, or supervision escalated: the lease was released and the next round competes again.

        var renewed = await leaseManager.TryRenewAsync(stoppingToken);
        if (loopToken.IsCancellationRequested)
            return; // Stopping: StopAsync tears down and releases; a failed renewal here is not an eviction.

        if (!renewed)
        {
            // Evicted, the lease lapsed while we were busy, or the store failed (D2). Tear down immediately rather
            // than keep feeding without a lease: the new holder is already starting, and while
            // the server stops us both feeding at once, two hosts running sweepers and index
            // deployments is exactly what the lease exists to prevent.
            logger.LogWarning("Lost the messaging lease; stopping the feeder and pumps");
            isLeader = false;
            leaseManager.IsHeld = false;
            await StopMessagingAsync(stoppingToken);
        }
    }

    /// <summary>
    /// After a round failed (D3): stop whatever runs, by the eviction path, so the next round starts from standby. A
    /// teardown that fails as well is logged; the next acquire starts messaging afresh either way.
    /// </summary>
    private async Task TearDownAfterFailureAsync(CancellationToken stoppingToken)
    {
        if (!isLeader)
            return;

        isLeader = false;
        leaseManager.IsHeld = false;
        try
        {
            await StopMessagingAsync(stoppingToken);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Tearing messaging down after a failed round failed too");
        }
    }

    private async Task StartMessagingAsync(List<string> queueNames, CancellationToken stoppingToken)
    {
        leaseLifetime = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        leaseToken = leaseLifetime.Token;
        supervised.Clear();

        if (Options.SubscriptionMode == ESubscriptionMode.SingleSubscription)
        {
            router.Start(leaseToken);
            feeder = NewFeeder();
            var slot = new SupervisedWorker("The message feeder", feeder);
            supervised.Add(slot);
            feederTask = StartFirstAsync(slot);
            await feederTask;
            logger.LogInformation(
                "Messaging started: one subscription '{SubscriptionName}' feeding {Count} in-process queue lane(s)",
                MessageFeeder.SubscriptionNameConstant, queueNames.Count);
            return;
        }

        foreach (var queueName in queueNames)
        {
            var worker = NewQueueWorker(queueName);
            lock (perQueueWorkers) perQueueWorkers.Add(worker);
            var slot = new SupervisedWorker($"The subscription worker for queue '{queueName}'", worker, queueName);
            supervised.Add(slot);
            logger.LogInformation("Starting subscription worker for queue '{QueueName}'", queueName);
            await StartFirstAsync(slot);
        }
    }

    /// <summary>
    /// #800 D13: a worker's first start. A refusal that comes before the worker's first await, StartAsync throws itself;
    /// one that comes later, <see cref="SuperviseAsync"/> finds in the ended worker.
    /// </summary>
    private async Task StartFirstAsync(SupervisedWorker slot)
    {
        try
        {
            await slot.Worker.StartAsync(leaseToken);
        }
        catch (SparkSubscriptionException refusal)
        {
            throw new SubscriptionRefusedException(slot.Name, refusal);
        }
    }

    private MessageFeeder NewFeeder()
        => new(router, processor.Admission, subscriptions, documentStore, options, loggerFactory, storeReadiness);

    private MessageSubscriptionWorker NewQueueWorker(string queueName)
        => new(queueName, subscriptions, documentStore, serviceProvider, options, loggerFactory, storeReadiness);

    /// <summary>
    /// #800 D4: while leading, waits for <paramref name="renewAt"/>, waking early when a supervised worker ends or a
    /// replacement falls due. Returns at <paramref name="renewAt"/>, on a stop, or once supervision escalated.
    /// </summary>
    private async Task SuperviseUntilAsync(DateTimeOffset renewAt, CancellationToken loopToken, CancellationToken stoppingToken)
    {
        while (!loopToken.IsCancellationRequested && isLeader)
        {
            var now = DateTimeOffset.UtcNow;
            if (now >= renewAt)
                return;

            var wakeAt = renewAt;
            var waits = new List<Task>();
            foreach (var slot in supervised)
            {
                if (slot.ReplaceAt is { } due)
                    wakeAt = due < wakeAt ? due : wakeAt;
                else if (slot.Worker.ExecuteTask is { } run)
                    waits.Add(run); // One already ended or waiting for its replacement is not waited on: it would wake at once.
            }

            using var wake = CancellationTokenSource.CreateLinkedTokenSource(loopToken);
            var delay = wakeAt > now ? wakeAt - now : TimeSpan.Zero;
            waits.Add(Task.Delay(delay, wake.Token));
            await Task.WhenAny(waits);
            await wake.CancelAsync();

            if (loopToken.IsCancellationRequested)
                return;
            await SuperviseAsync(loopToken, stoppingToken);
        }
    }

    /// <summary>
    /// #800 D4, one pass: an ending is logged and its replacement scheduled after <see cref="RestartDelay"/>, unless it is
    /// the <see cref="MaxFailedRestarts"/>th replacement in a row that ended, which escalates. A replacement that is due
    /// is started.
    /// </summary>
    private async Task SuperviseAsync(CancellationToken loopToken, CancellationToken stoppingToken)
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var slot in supervised)
        {
            if (slot.ReplaceAt is not null || slot.Worker.ExecuteTask is not { IsCompleted: true } run)
                continue;

            // #800 D13: the store refused the subscription at its first start. A worker faults only on a refusal from
            // EnsureAsync, and no restart mends wrong code or configuration.
            if (!slot.IsReplacement && run.Exception?.InnerException is SparkSubscriptionException refusal)
                throw new SubscriptionRefusedException(slot.Name, refusal);

            // An ending counts against the worker only when a replacement ended before it was up StableUptime: an idle
            // queue may never see a batch, so a processed batch could not be the test.
            slot.FailedRestarts = slot.IsReplacement && now - slot.StartedAt < StableUptime ? slot.FailedRestarts + 1 : 0;
            var cause = run.Exception?.GetBaseException();
            if (slot.FailedRestarts >= MaxFailedRestarts)
            {
                logger.LogError(cause,
                    "{Worker} ended again ({Status}), after {Count} restarts in a row; tearing messaging down and releasing the lease",
                    slot.Name, run.Status, slot.FailedRestarts);
                await EscalateAsync(loopToken, stoppingToken);
                return;
            }

            logger.LogError(cause, "{Worker} ended while this host leads ({Status}); replacing it in {Delay}",
                slot.Name, run.Status, RestartDelay);
            slot.ReplaceAt = now + RestartDelay;
        }

        foreach (var slot in supervised)
        {
            if (slot.ReplaceAt is { } due && due <= now)
                await ReplaceAsync(slot);
        }
    }

    /// <summary>
    /// Starts a new worker in place of the one that ended. Only that one: the router, its pumps and the other queues keep
    /// running. A teardown that took the ended worker away meanwhile wins, and the replacement is dropped.
    /// </summary>
    private async Task ReplaceAsync(SupervisedWorker slot)
    {
        var ended = slot.Worker;
        SparkSubscriptionWorker<SparkMessage> replacement;
        if (ended is MessageFeeder endedFeeder)
        {
            var next = NewFeeder();
            if (Interlocked.CompareExchange(ref feeder, next, endedFeeder) != endedFeeder)
            {
                next.Dispose();
                return;
            }
            replacement = next;
        }
        else
        {
            var next = NewQueueWorker(slot.QueueName!);
            lock (perQueueWorkers)
            {
                var index = perQueueWorkers.IndexOf((MessageSubscriptionWorker)ended);
                if (index < 0)
                {
                    next.Dispose();
                    return;
                }
                perQueueWorkers[index] = next;
            }
            replacement = next;
        }

        ended.Dispose();
        slot.Worker = replacement;
        slot.StartedAt = DateTimeOffset.UtcNow;
        slot.IsReplacement = true;
        slot.ReplaceAt = null;
        logger.LogInformation("Restarting {Worker} (failed restarts in a row so far: {Count})", slot.Name, slot.FailedRestarts);
        await replacement.StartAsync(leaseToken);
    }

    /// <summary>
    /// #800 D4.2: tears down as after an eviction, which releases the lease, and then waits two standby polls before the
    /// next round competes again. On RavenDB a subscription runs over its own TCP connection while the lease goes over
    /// HTTP, so a fault on this host can break the one and not the other: the pause lets a standby, which polls every
    /// <see cref="MessagingLeaseManager.StandbyPollInterval"/>, take over. With no standby, this host acquires again and
    /// starts afresh.
    /// </summary>
    private async Task EscalateAsync(CancellationToken loopToken, CancellationToken stoppingToken)
    {
        isLeader = false;
        leaseManager.IsHeld = false;
        await StopMessagingAsync(stoppingToken);
        await SafeDelayAsync(MessagingLeaseManager.StandbyPollInterval * 2, loopToken);
    }

    /// <summary>#800 D13: the store refused <paramref name="worker"/>'s subscription at its first start.</summary>
    private sealed class SubscriptionRefusedException(string worker, SparkSubscriptionException refusal)
        : Exception($"{worker} cannot start: {refusal.Message}", refusal)
    {
        public string Worker { get; } = worker;

        public SparkSubscriptionException Refusal { get; } = refusal;
    }

    /// <summary>One worker the manager supervises (D4), with what its restarts have come to.</summary>
    private sealed class SupervisedWorker(string name, SparkSubscriptionWorker<SparkMessage> worker, string? queueName = null)
    {
        /// <summary>How the logs name it.</summary>
        public string Name { get; } = name;

        /// <summary>The queue of a per-queue worker; <see langword="null"/> for the feeder.</summary>
        public string? QueueName { get; } = queueName;

        public SparkSubscriptionWorker<SparkMessage> Worker { get; set; } = worker;

        public DateTimeOffset StartedAt { get; set; } = DateTimeOffset.UtcNow;

        /// <summary>Whether <see cref="Worker"/> is a replacement rather than the one messaging started with.</summary>
        public bool IsReplacement { get; set; }

        /// <summary>The replacements in a row that ended before they were up <see cref="StableUptime"/>.</summary>
        public int FailedRestarts { get; set; }

        /// <summary>When the ended <see cref="Worker"/> is to be replaced; <see langword="null"/> while it runs.</summary>
        public DateTimeOffset? ReplaceAt { get; set; }
    }

    /// <summary>
    /// Stops feeding, drains the pumps, and only then lets go. The order is the point: releasing the
    /// lease first would let the incoming host start feeding the same queues while this host's pumps
    /// are still running messages from them, which is the one thing that breaks per-queue FIFO.
    /// </summary>
    private async Task StopMessagingAsync(CancellationToken cancellationToken)
    {
        // A caller arriving while a teardown runs joins it rather than starting a second drain on a
        // second timer, which would outlive the first (Q-M11e; see StopAsync). Cleared when done, so a
        // lease lost again after a re-acquire tears down afresh.
        var mine = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        if (Interlocked.CompareExchange(ref teardown, mine.Task, null) is { } running)
        {
            await running;
            return;
        }

        try
        {
            await TearDownMessagingAsync(cancellationToken);
            Volatile.Write(ref teardown, null);
            mine.SetResult();
        }
        catch (Exception ex)
        {
            Volatile.Write(ref teardown, null);
            mine.SetException(ex);
            _ = mine.Task.Exception; // Observed: this caller rethrows it; a joiner, if any, does too.
            throw;
        }
    }

    private Task? teardown;

    private async Task TearDownMessagingAsync(CancellationToken cancellationToken)
    {
        // ⚠ This method has TWO callers that can run at the same time: the lease-lost branch of
        // ExecuteAsync, and StopAsync when the host shuts down. Both used to test a field for null,
        // AWAIT, and then dereference it - so whichever arrived second dereferenced what the first
        // had already nulled, and host shutdown threw NullReferenceException out of the logging
        // pipeline. Each field is therefore taken with Interlocked.Exchange: whoever wins owns the
        // object and disposes it exactly once, and the loser sees null and skips.

        // 1. Stop feeding. Nothing new gets claimed from here on.
        if (Interlocked.Exchange(ref feeder, null) is { } activeFeeder)
        {
            feederTask = null;
            try { await activeFeeder.StopAsync(cancellationToken); }
            catch (Exception ex) { logger.LogWarning(ex, "Error stopping the message feeder"); }
            activeFeeder.Dispose();
        }

        // Same hazard, and a List is not safe to enumerate while the other caller clears it.
        MessageSubscriptionWorker[] workers;
        lock (perQueueWorkers)
        {
            workers = [.. perQueueWorkers];
            perQueueWorkers.Clear();
        }

        foreach (var worker in workers)
        {
            try { await worker.StopAsync(cancellationToken); }
            catch (Exception ex) { logger.LogWarning(ex, "Error stopping a per-queue subscription worker"); }
            worker.Dispose();
        }

        // 2. Drain in-flight messages. A message still running keeps its claim renewed, so if the
        //    drain times out it is reclaimed by the sweeper rather than lost.
        await router.DrainAsync(Options.ClaimTtl);

        // 3. Now release the lease. Not on cancellationToken: the release bounds itself, and a
        //    cancelled stop token must not cost every standby the TTL. A release that cannot happen
        //    (store disposed or unreachable) is handled inside; what reaches this catch is unexpected.
        try { await leaseManager.ReleaseAsync(); }
        catch (Exception ex) { logger.LogWarning(ex, "Error releasing the messaging lease"); }

        if (Interlocked.Exchange(ref leaseLifetime, null) is { } lifetime)
        {
            await lifetime.CancelAsync();
            lifetime.Dispose();
        }

        // 4. Empty the router. The drain completed every lane's channel; a lane kept past this teardown would take
        //    the first message after a re-acquired lease and throw ChannelClosedException (Q-M11e follow-up). The
        //    pumps were cancelled with leaseLifetime above; this waits for them, bounded by PumpStopTimeout.
        await router.StopAsync();
    }

    /// <summary>The one teardown every <see cref="StopAsync"/> call awaits (see there).</summary>
    private Task? stopping;

    /// <summary>
    /// Stops once, however often and however concurrently it is called: every caller awaits the same teardown.
    /// <para>
    /// ⚠ A host is routinely stopped twice at once. Under <c>WebApplicationFactory</c> the factory's
    /// <c>DisposeAsync</c> calls <c>Host.StopAsync</c>, which raises ApplicationStopping, and the app's own
    /// <c>app.Run()</c> wakes on it and calls <c>Host.StopAsync</c> as well; <c>RunAsync</c>'s <c>finally</c> then
    /// disposes the host, logger providers included, the moment ITS stop returns. When each call ran its own
    /// teardown, each drained on its own <c>ClaimTtl</c> timer, so the slower one logged "did not drain" into an
    /// EventLog the faster one's host had already disposed, and threw <c>ObjectDisposedException</c> out of the stop
    /// (Q-M11e, <c>docs/seo_analyzer_PRD.md</c> §12). No caller may return while another is still working, so a
    /// second caller does not give up on its own token either: the teardown it waits for is bounded (the drain by
    /// <c>ClaimTtl</c>, the pumps by <see cref="MessageQueueRouter.PumpStopTimeout"/>, the release by
    /// <see cref="MessagingLeaseManager"/>'s own bound).
    /// </para>
    /// </summary>
    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        var mine = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        if (Interlocked.CompareExchange(ref stopping, mine.Task, null) is { } first)
        {
            await first;
            return;
        }

        try
        {
            await StopOnceAsync(cancellationToken);
            mine.SetResult();
        }
        catch (Exception ex)
        {
            mine.SetException(ex);
            _ = mine.Task.Exception; // Observed: this caller rethrows it; a second caller, if any, does too.
            throw;
        }
    }

    private async Task StopOnceAsync(CancellationToken cancellationToken)
    {
        logger.LogInformation("MessageSubscriptionManager stopping");

        // Not leading from the moment the stop begins, before any await: the sweeper reads IsHeld,
        // and callers observe IsLeader. Safe ahead of the cancel below, because the loop re-checks
        // loopToken after every lease request before it acts on the answer.
        isLeader = false;
        leaseManager.IsHeld = false;

        // End the lease loop before tearing down, so nothing re-acquires or restarts behind the
        // teardown. It exits at once (its delays wake on stopRequested); an in-flight lease request
        // completes first. Bounded by the caller's token, like base.StopAsync.
        await stopRequested.CancelAsync();
        if (ExecuteTask is { } loop)
            await Task.WhenAny(loop, Task.Delay(Timeout.Infinite, cancellationToken));

        await StopMessagingAsync(cancellationToken);
        await router.DisposeAsync();
        await base.StopAsync(cancellationToken);
    }

    public override void Dispose()
    {
        stopRequested.Dispose();
        base.Dispose();
    }

    private static async Task SafeDelayAsync(TimeSpan delay, CancellationToken cancellationToken)
    {
        try { await Task.Delay(delay, cancellationToken); }
        catch (OperationCanceledException) { /* shutting down */ }
    }

    /// <summary>
    /// A queue is worth a lane exactly when its message type has a recipient, which is the question
    /// <see cref="MessageRecipientRegistry"/> exists to answer — so the scan over the registered
    /// <c>IRecipient&lt;T&gt;</c> descriptors lives there rather than being repeated here.
    /// </summary>
    private static IEnumerable<string> DiscoverQueueNames(IServiceProvider serviceProvider)
    {
        var registry = serviceProvider.GetService<MessageRecipientRegistry>();
        if (registry is null)
            return [];

        // Qualified: this type has its own QueueNames member in scope, which would shadow the helper.
        return registry.ConsumedMessageTypes
            .Select(Services.QueueNames.ForMessageType)
            .ToHashSet(StringComparer.Ordinal);
    }
}

/// <summary>
/// Provides access to the IServiceCollection at runtime for queue discovery.
/// </summary>
internal interface IServiceCollectionAccessor
{
    IServiceCollection Services { get; }
}

internal sealed partial class ServiceCollectionAccessor : IServiceCollectionAccessor
{
    [Inject] public IServiceCollection Services { get; }
}
