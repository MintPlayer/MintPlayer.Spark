using System.Collections.Concurrent;
using System.Reflection;
using Microsoft.Extensions.Options;
using MintPlayer.SourceGenerators.Attributes;
using MintPlayer.Spark.Abstractions.Reflection;
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.Spark.Messaging.Models;
using MintPlayer.Spark.Abstractions.Storage;
using Newtonsoft.Json;
using Microsoft.Extensions.DependencyInjection;

namespace MintPlayer.Spark.Messaging.Services;

/// <summary>
/// Runs one <see cref="SparkMessage"/> through its handlers. This is the whole per-message
/// contract — allow-listing, handler materialization, per-handler retry accounting, the
/// status roll-up and the park — and it is deliberately the <b>only</b> copy of it.
/// <para>
/// It was extracted from <c>MessageSubscriptionWorker</c> unchanged when messaging moved to a
/// single shared subscription. Both consumers now call it: <see cref="MessagePump"/> in
/// <see cref="ESubscriptionMode.SingleSubscription"/> mode, and
/// <c>MessageSubscriptionWorker</c> in <see cref="ESubscriptionMode.SubscriptionPerQueue"/>
/// mode. Keeping one copy is the point — the two modes must not be able to drift in how a
/// message is handled, only in how it is delivered.
/// </para>
/// </summary>
[Register(ServiceLifetime.Singleton)]
internal sealed partial class MessageProcessor
{
    [Inject] private readonly IServiceProvider serviceProvider;
    [Inject] private readonly ISparkStore documentStore;
    [Inject] private readonly IOptions<SparkMessagingOptions> optionsAccessor;
    [Inject] private readonly ILogger<MessageProcessor> logger;

    private SparkMessagingOptions Options => optionsAccessor.Value;

    /// <summary>
    /// Per-queue throttle state. Owned here, not registered separately: the processor is the one
    /// singleton both subscription modes share, and admission is part of the per-message contract.
    /// </summary>
    internal QueueAdmission Admission { get; } = new();

    /// <summary>
    /// #800 D15: how long a handler may run on after <c>HandlerTimeout</c> cancelled its token before it is abandoned. An
    /// internal constant like <see cref="MessageQueueRouter.PumpStopTimeout"/>; settable for tests.
    /// </summary>
    internal TimeSpan AbandonGrace { get; set; } = TimeSpan.FromSeconds(30);

    /// <summary>
    /// #800 D15: the runs abandoned after <see cref="AbandonGrace"/> that are still alive, by message and pair. In process
    /// only: after a lease handover the new leader knows none, and the old leader's run ends with its host's teardown, or its
    /// claim lapses into the sweeper's reclaim.
    /// </summary>
    private readonly ConcurrentDictionary<(string MessageId, int HandlerIndex), Task> abandonedRuns = new();

    /// <summary>The abandoned runs still alive, for tests and diagnostics.</summary>
    internal int AbandonedRunCount => abandonedRuns.Count;

    /// <summary>
    /// Loads the message, verifies this process still owns the claim, and runs the handlers.
    /// </summary>
    /// <param name="messageId">Document id of the message to process.</param>
    /// <param name="ownerId">
    /// The claim identity this process holds. Processing is skipped when the stored
    /// <see cref="SparkMessage.OwnerId"/> no longer matches, which happens when
    /// <see cref="MessageRetrySweeper"/> judged the claim abandoned and returned the message to
    /// the queue. Bailing out is the correct response: the message is already scheduled for
    /// redelivery, and continuing would process it twice.
    /// </param>
    /// <param name="cancellationToken">
    /// Cancelled on host shutdown or when the handler timeout elapses. Note that the park in the outer
    /// catch deliberately does <b>not</b> use this token — see the comment there.
    /// </param>
    /// <param name="stoppingToken">
    /// Cancelled on host shutdown only. A handler cancelled because this fired has not failed, so it is
    /// not charged an attempt; one cancelled by the handler timeout (<paramref name="cancellationToken"/>
    /// alone) has, and is.
    /// </param>
    /// <param name="writes">
    /// The gate this run's claim renewal shares with its saves (#839), from <see cref="ClaimedExecution"/>. Null when
    /// nothing renews the claim, as in a direct call.
    /// </param>
    public async Task ProcessAsync(
        string messageId, string ownerId, CancellationToken cancellationToken, CancellationToken stoppingToken = default, ClaimWrites? writes = null)
    {
        using var storeSession = documentStore.OpenSession();
        var sparkMessage = await storeSession.LoadAsync<SparkMessage>(messageId, cancellationToken);

        if (sparkMessage is null)
        {
            // Expired by retention, or deleted. Nothing to do and nothing wrong.
            logger.LogDebug("Message {MessageId} no longer exists; skipping", messageId);
            return;
        }

        if (sparkMessage.Status == EMessageStatus.Superseded)
        {
            // Merged into a later message of its coalesce key while it waited in the lane (#766 D7).
            logger.LogDebug("Message {MessageId} was superseded by {Into}; skipping", messageId, sparkMessage.SupersededBy);
            return;
        }

        if (sparkMessage.OwnerId != ownerId)
        {
            logger.LogWarning(
                "Message {MessageId} is owned by {ActualOwner}, not {ExpectedOwner} — the claim was "
                + "reclaimed while queued, so it will be redelivered rather than processed here",
                messageId, sparkMessage.OwnerId ?? "<none>", ownerId);
            return;
        }

        // Every save below stores the whole document, including the ClaimExpiresAtUtc this session
        // loaded. ClaimedExecution renews the claim meanwhile from its own session, so a plain save
        // wrote the stale expiry back and undid the renewal: a long handler could then be reclaimed
        // by another worker for up to one ClaimRenewInterval. A save by the owner is proof the owner
        // is alive, so each one carries a fresh expiry instead — never earlier than any renewal made
        // before it. Terminal and parked states clear the claim first, so they are left alone.
        var claimTtl = Options.ClaimTtl;
        storeSession.BeforeStore += entity =>
        {
            if (ReferenceEquals(entity, sparkMessage))
                ExtendOwnClaim(sparkMessage, ownerId, claimTtl);
        };

        await RunHandlersAsync(new MessageSession(documentStore, storeSession, sparkMessage, ownerId, writes), sparkMessage, cancellationToken, stoppingToken);
    }

    /// <summary>
    /// Pushes <paramref name="message"/>'s claim expiry to now + <paramref name="ttl"/> when it is
    /// still claimed by <paramref name="ownerId"/>, so the owner's own save cannot move it backwards.
    /// </summary>
    internal static void ExtendOwnClaim(SparkMessage message, string ownerId, TimeSpan ttl)
    {
        if (message.Status != EMessageStatus.Processing || message.OwnerId != ownerId)
            return;

        var renewed = DateTime.UtcNow + ttl;
        if (message.ClaimExpiresAtUtc is not { } current || current < renewed)
            message.ClaimExpiresAtUtc = renewed;
    }

    /// <summary>
    /// Runs the handlers for a message already loaded in <paramref name="session"/>, after expiry
    /// and throttle admission. Both delivery paths reach it through <see cref="ProcessAsync"/>, under
    /// <see cref="ClaimedExecution"/> (claim renewal + <see cref="SparkMessagingOptions.HandlerTimeout"/>).
    /// </summary>
    public async Task RunHandlersAsync(
        MessageSession session,
        SparkMessage sparkMessage,
        CancellationToken cancellationToken,
        CancellationToken stoppingToken = default)
    {
        var parksPerAttempt = Options.RateLimitParksPerAttemptFor(sparkMessage.QueueName);
        try
        {
            // WakeUp is consumed here: it must be false on every subsequent save, or a message
            // parked for another backoff round would still match the subscription query and be
            // redelivered immediately in a tight loop.
            sparkMessage.WakeUp = false;

            // Admission, before anything else and before any handler is materialized. Never wait here:
            // this runs inside a lane, and a sleeping lane stalls the bounded channel behind it, the
            // feeder writing into it, and with it every other queue. Over budget means one write that
            // parks the message at its reserved slot, and the lane moves on.
            if (await AdmitAsync(session, sparkMessage, cancellationToken) is false)
                return;

            // P18: a message abandoned by its host MaxAttempts times is dead-lettered here, before any
            // handler runs again. Reclaims used to be counted only on SparkMessage.AttemptCount, which the
            // dead-letter decision never read, so a message that killed every host it reached was handed
            // to the next one for ever.
            if (sparkMessage.ReclaimCount > 0 && await DeadLetterExhaustedByReclaimsAsync(session, sparkMessage, parksPerAttempt, cancellationToken))
                return;

            // R2-H6: allow-list check BEFORE Type.GetType. The DI-derived allow-list contains
            // only types that have an IRecipient<T> registration; an attacker who can write into
            // SparkMessages can no longer route through Type.GetType to instantiate arbitrary
            // types (Newtonsoft gadgets, etc.).
            // #800 D8, reading the message: its type, its payload, a coalescer's Merge. A failure here is a defect in the
            // message, and the same stored text fails the same way on every retry, so it is dead-lettered at once.
            var allowList = serviceProvider.GetRequiredService<IMessageTypeAllowList>();
            if (!allowList.IsAllowedMessageType(sparkMessage.MessageType))
            {
                await DeadLetterUnreadableAsync(session, sparkMessage,
                    $"Message type not in allow-list (no registered IRecipient<>): {sparkMessage.MessageType}", null, cancellationToken);
                return;
            }

            var clrType = ResolveType(sparkMessage.MessageType);
            if (clrType == null)
            {
                await DeadLetterUnreadableAsync(session, sparkMessage, $"Cannot resolve message type: {sparkMessage.MessageType}", null, cancellationToken);
                return;
            }

            object? payload;
            try
            {
                payload = JsonConvert.DeserializeObject(sparkMessage.PayloadJson, clrType);
            }
            catch (Exception ex)
            {
                await DeadLetterUnreadableAsync(session, sparkMessage, $"Cannot read the payload as {clrType.Name}: {ex.Message}", ex, cancellationToken);
                return;
            }

            if (payload == null)
            {
                await DeadLetterUnreadableAsync(session, sparkMessage, "The payload is empty", null, cancellationToken);
                return;
            }

            // #766 D7: the open messages with this one's key are merged into it before any handler runs.
            if (sparkMessage.CoalesceKey is not null)
            {
                object? coalesced;
                try
                {
                    coalesced = await CoalesceAsync(session, sparkMessage, clrType, payload, cancellationToken);
                }
                catch (UnreadableMessageException ex)
                {
                    await DeadLetterUnreadableAsync(session, sparkMessage, ex.Message, ex.InnerException, cancellationToken);
                    return;
                }

                if (coalesced is null)
                    return;
                payload = coalesced;
            }

            // Cache the closed generic interface types per CLR message type — the MakeGenericType
            // call is otherwise repeated for every message processed.
            var recipientInterfaceType = ReflectionCache.GetOrAdd<(string Op, Type Type), Type>(
                ("MessageProcessor.RecipientInterface", clrType),
                static k => typeof(IRecipient<>).MakeGenericType(k.Type));
            var checkpointInterfaceType = ReflectionCache.GetOrAdd<(string Op, Type Type), Type>(
                ("MessageProcessor.CheckpointRecipientInterface", clrType),
                static k => typeof(ICheckpointRecipient<>).MakeGenericType(k.Type));

            // #800 D6: each pair's recipient is built from its own registration, when the pair runs.
            var registrations = serviceProvider.GetRequiredService<MessageRecipientRegistry>().RegistrationsFor(clrType);

            // Not a using: an abandoned run (D15) keeps the scope it runs in, and disposes it when it ends. An async scope, so a
            // scoped service that disposes only asynchronously is disposed too (DisposeScopeAsync).
            var scope = serviceProvider.CreateAsyncScope();
            var scopeHandedOver = false;
            try
            {
                // Populate handler list on first pickup, from the registrations: nothing is built here, so a recipient that
                // cannot be built is still a pair, charged when it runs, instead of failing the whole message.
                if (sparkMessage.Handlers.Count == 0)
                {
                    foreach (var registration in registrations)
                    {
                        sparkMessage.Handlers.Add(new HandlerExecution
                        {
                            HandlerType = registration.HandlerType.AssemblyQualifiedName!,
                            Status = EHandlerStatus.Pending,
                        });
                    }

                    if (sparkMessage.Handlers.Count == 0)
                    {
                        logger.LogWarning("No recipients registered for message type {MessageType}, marking completed", clrType.FullName);
                    }

                    await session.SaveChangesAsync(cancellationToken);
                }

                var checkpoint = scope.ServiceProvider.GetService<IMessageCheckpoint>() as MessageCheckpoint;
                var progress = scope.ServiceProvider.GetService<IMessageProgress>() as MessageProgress;
                (scope.ServiceProvider.GetService<IMessageContext>() as MessageContext)?.Set(sparkMessage);

                // Execute each handler independently
                for (var handlerIndex = 0; handlerIndex < sparkMessage.Handlers.Count; handlerIndex++)
                {
                    var handler = sparkMessage.Handlers[handlerIndex];
                    if (handler.Status is EHandlerStatus.Completed or EHandlerStatus.DeadLettered)
                        continue;

                    // R2-H6: allow-list the handler too. HandlerType was captured from the
                    // registered recipient at enqueue time, but the document on disk is mutable —
                    // refuse to call Type.GetType on anything we didn't register at startup.
                    if (!allowList.IsAllowedHandlerType(handler.HandlerType))
                    {
                        logger.LogError(
                            "Handler type {HandlerType} is not in the allow-list — dead-lettering handler on {MessageId}",
                            handler.HandlerType, sparkMessage.Id);
                        handler.Status = EHandlerStatus.DeadLettered;
                        handler.LastError = $"Handler type not in allow-list: {handler.HandlerType}";
                        await session.SaveChangesAsync(cancellationToken);
                        continue;
                    }

                    var handlerType = ResolveType(handler.HandlerType);
                    if (handlerType == null)
                    {
                        logger.LogError("Cannot resolve handler type {HandlerType} for message {MessageId}", handler.HandlerType, sparkMessage.Id);
                        handler.Status = EHandlerStatus.DeadLettered;
                        handler.LastError = $"Cannot resolve handler type: {handler.HandlerType}";
                        await session.SaveChangesAsync(cancellationToken);
                        continue;
                    }

                    // The k-th pair of a type is the k-th registration of it: factories that declare one type share it.
                    var occurrence = 0;
                    for (var earlier = 0; earlier < handlerIndex; earlier++)
                    {
                        if (sparkMessage.Handlers[earlier].HandlerType == handler.HandlerType)
                            occurrence++;
                    }
                    var registration = registrations.Where(r => r.HandlerType == handlerType).ElementAtOrDefault(occurrence);
                    if (registration == null)
                    {
                        logger.LogError("Handler {HandlerType} not found in DI for message {MessageId}", handlerType.Name, sparkMessage.Id);
                        handler.Status = EHandlerStatus.DeadLettered;
                        handler.LastError = $"Handler not found in DI: {handlerType.Name}";
                        await session.SaveChangesAsync(cancellationToken);
                        continue;
                    }

                    // #800 D15: the pair's earlier run was abandoned and still runs. Never two runs of one pair at once:
                    // this retry waits, uncharged, and the roll-up parks the message for the pair's backoff.
                    var runKey = (sparkMessage.Id!, handlerIndex);
                    if (abandonedRuns.ContainsKey(runKey))
                    {
                        logger.LogWarning(
                            "Handler {HandlerType} for message {MessageId} still runs from an abandoned attempt; its retry waits, uncharged",
                            handlerType.Name, sparkMessage.Id);
                        continue;
                    }

                    checkpoint?.SetContext(session, handler);
                    progress?.SetContext(session, sparkMessage, handler, handlerIndex);

                    // #800, running one pair: building its recipient (D6), then HandleAsync. Only these are in the try:
                    // a failure here is the pair's, charged to its budget. Recording the outcome is store work (D7).
                    object? recipientInstance = null;
                    var ownsRecipient = false;
                    Task? abandonedRun = null;
                    try
                    {
                        recipientInstance = BuildRecipient(scope.ServiceProvider, registration, recipientInterfaceType, out ownsRecipient);
                        logger.LogDebug("Invoking {HandlerType}.HandleAsync for message {MessageId}", handlerType.Name, sparkMessage.Id);

                        Task run;
                        if (handler.Checkpoint != null && checkpointInterfaceType.IsInstanceOfType(recipientInstance))
                        {
                            var checkpointInterface = checkpointInterfaceType;
                            var msgType = clrType;
                            var checkpointHandleMethod = ReflectionCache.GetOrAdd<(string Op, Type Type), MethodInfo?>(
                                ("MessageProcessor.CheckpointHandleAsync", clrType),
                                _ => checkpointInterface.GetMethod(
                                    nameof(ICheckpointRecipient<object>.HandleAsync),
                                    [msgType, typeof(string), typeof(CancellationToken)]));
                            run = (Task)checkpointHandleMethod!.Invoke(recipientInstance, [payload, handler.Checkpoint, cancellationToken])!;
                        }
                        else
                        {
                            var recipientInterface = recipientInterfaceType;
                            var handleMethod = ReflectionCache.GetOrAdd<(string Op, Type Type), MethodInfo?>(
                                ("MessageProcessor.RecipientHandleAsync", clrType),
                                _ => recipientInterface.GetMethod(nameof(IRecipient<object>.HandleAsync)));
                            run = (Task)handleMethod!.Invoke(recipientInstance, [payload, cancellationToken])!;
                        }

                        if (!await EndsInTimeAsync(run, cancellationToken, stoppingToken))
                        {
                            abandonedRun = run;
                            throw new HandlerAbandonedException(
                                $"The handler did not honour its cancellation token: it still ran {AbandonGrace} after its HandlerTimeout, and was abandoned.");
                        }
                        await run;

                        handler.Status = EHandlerStatus.Completed;
                        handler.CompletedAtUtc = DateTime.UtcNow;
                        handler.RateLimitedUntilUtc = null;
                        logger.LogDebug("Handler {HandlerType} completed for message {MessageId}", handlerType.Name, sparkMessage.Id);
                    }
                    // #800 D12: what the handler threw is read through every wrapper (HandlerExceptions).
                    catch (Exception ex) when (stoppingToken.IsCancellationRequested && HandlerExceptions.IsCancellation(ex))
                    {
                        // The host is shutting down, so the handler was interrupted, not failed: no
                        // attempt is charged. The outer catch parks the message for the next leader.
                        throw;
                    }
                    catch (Exception ex) when (HandlerExceptions.Classify(ex) is { Kind: HandlerFailureKind.NonRetryable } nonRetryable)
                    {
                        logger.LogWarning(nonRetryable.Cause, "Non-retryable error in handler {HandlerType} for message {MessageId}, dead-lettering handler",
                            handlerType.Name, sparkMessage.Id);

                        handler.Status = EHandlerStatus.DeadLettered;
                        handler.LastError = nonRetryable.Cause.Message;
                    }
                    catch (Exception ex) when (HandlerExceptions.Classify(ex) is { Kind: HandlerFailureKind.RetryAfter } rateLimited)
                    {
                        var retryAfter = (RetryAfterException)rateLimited.Cause;
                        // R30: told to come back later, which is not a failure. A park costs a fraction
                        // of an attempt (RetryBudget), and the handler waits for the longer of its
                        // backoff and the hint; the roll-up below parks the message accordingly.
                        handler.RateLimitParks++;
                        handler.LastError = retryAfter.Message;

                        if (RetryBudget.IsExhausted(handler, sparkMessage.ReclaimCount, sparkMessage.MaxAttempts, parksPerAttempt))
                        {
                            handler.Status = EHandlerStatus.DeadLettered;
                            handler.RateLimitedUntilUtc = null;
                            logger.LogWarning(
                                "Handler {HandlerType} dead-lettered for message {MessageId} after {Parks} rate-limit park(s) and {AttemptCount} failure(s)",
                                handlerType.Name, sparkMessage.Id, handler.RateLimitParks, handler.AttemptCount);
                        }
                        else
                        {
                            var wait = RetryAfterDelay(sparkMessage.QueueName, handler.AttemptCount, retryAfter.Delay);
                            handler.Status = EHandlerStatus.Failed;
                            handler.RateLimitedUntilUtc = DateTime.UtcNow + wait;
                            logger.LogInformation(
                                "Handler {HandlerType} was rate-limited for message {MessageId}; parked until {Until} (park {Parks})",
                                handlerType.Name, sparkMessage.Id, handler.RateLimitedUntilUtc, handler.RateLimitParks);
                        }
                    }
                    catch (Exception ex)
                    {
                        var actualException = HandlerExceptions.Unwrap(ex);

                        logger.LogError(actualException, "Error in handler {HandlerType} for message {MessageId}", handlerType.Name, sparkMessage.Id);

                        handler.AttemptCount++;
                        handler.LastError = actualException.Message;
                        handler.RateLimitedUntilUtc = null;

                        if (RetryBudget.IsExhausted(handler, sparkMessage.ReclaimCount, sparkMessage.MaxAttempts, parksPerAttempt))
                        {
                            handler.Status = EHandlerStatus.DeadLettered;
                            logger.LogWarning("Handler {HandlerType} dead-lettered after {AttemptCount} attempts for message {MessageId}",
                                handlerType.Name, handler.AttemptCount, sparkMessage.Id);
                        }
                        else
                        {
                            handler.Status = EHandlerStatus.Failed;
                        }
                    }
                    finally
                    {
                        if (abandonedRun is not null)
                        {
                            // D15: the run keeps its recipient and its scope, and disposes them when it ends at last.
                            scopeHandedOver = true;
                            ForgetWhenItEnds(abandonedRun, runKey, scope, ownsRecipient ? recipientInstance : null, handlerType);
                        }
                        else if (ownsRecipient)
                        {
                            // DI does not track what ActivatorUtilities or a factory called directly built (D6).
                            await DisposeRecipientAsync(recipientInstance, handlerType, sparkMessage.Id);
                        }
                    }

                    // HandlerTimeout fired: the message's time is up. The pairs not run yet wait for the retry, uncharged; the
                    // outer catch parks the message, and its save records this pair's outcome.
                    cancellationToken.ThrowIfCancellationRequested();

                    // #800 D7: store work, outside the pair's try. A save that fails is not the pair's failure: the outer
                    // catch parks the message uncharged, and that park also stores the outcome this session holds.
                    await session.SaveChangesAsync(cancellationToken);
                }
            }
            finally
            {
                if (!scopeHandedOver)
                    await DisposeScopeAsync(scope, sparkMessage.Id);
            }

            RollupMessageStatus(sparkMessage, session);
            await session.SaveChangesAsync(cancellationToken);

            if (sparkMessage.Status == EMessageStatus.Completed)
            {
                logger.LogInformation("Message {MessageId} (queue: {QueueName}) processed successfully", sparkMessage.Id, sparkMessage.QueueName);
            }
        }
        catch (Exception ex)
        {
            if (stoppingToken.IsCancellationRequested && HandlerExceptions.IsCancellation(ex))
            {
                // Shutdown, not a failure: no handler was charged, and the message is due at once for
                // whichever host takes over (the sweeper wakes it on its next tick).
                logger.LogInformation("Message {MessageId} (queue: {QueueName}) was interrupted by shutdown; parked for the next host",
                    sparkMessage.Id, sparkMessage.QueueName);
                ParkForRetry(session, sparkMessage, DateTime.UtcNow);
            }
            else if (cancellationToken.IsCancellationRequested && HandlerExceptions.IsCancellation(ex))
            {
                // HandlerTimeout: the pair that ran past it was charged (or, ignoring its token, abandoned: D15), and the
                // message is parked for its backoff. ClaimedExecution freed the lane.
                logger.LogWarning("Message {MessageId} (queue: {QueueName}) ran past its HandlerTimeout; parked for a retry",
                    sparkMessage.Id, sparkMessage.QueueName);
                ParkForRetry(session, sparkMessage, DateTime.UtcNow + BackoffDelay(sparkMessage.QueueName, sparkMessage.AttemptCount));
            }
            else
            {
                // #800 D8, store work: admission, the list of pairs, an outcome save. Infrastructure, not the message's
                // fault nor a pair's: the message is parked with the queue's backoff, and no pair is charged. Reading the
                // message and running a pair have their own catches above.
                logger.LogError(ex, "Unexpected error processing message {MessageId} (queue: {QueueName}); parked, no handler charged",
                    sparkMessage.Id, sparkMessage.QueueName);
                ParkForRetry(session, sparkMessage, DateTime.UtcNow + BackoffDelay(sparkMessage.QueueName, sparkMessage.AttemptCount));
            }

            // CancellationToken.None, deliberately. This save is the park that makes the message
            // retryable, and the usual reason we are here on shutdown is that `cancellationToken`
            // has just fired — passing it would cancel the very write that records "try again
            // later", leaving the message at Processing with nothing scheduled. That was half of
            // why a message could strand for ever. The sweeper's reclaim now covers the other
            // half, but a park that throws on the way out is still a park that did not happen.
            try
            {
                await session.SaveChangesAsync(CancellationToken.None);
            }
            catch (Exception saveEx)
            {
                logger.LogError(saveEx,
                    "Failed to park message {MessageId} after an error; it stays at Processing and will be "
                    + "reclaimed once its claim expires", sparkMessage.Id);
            }
        }
    }

    /// <summary>
    /// #766 D7: merges every other open message of <paramref name="sparkMessage"/>'s queue and coalesce key into it, in
    /// queue order, and marks them <see cref="EMessageStatus.Superseded"/>. Returns the payload to hand to the handlers,
    /// or null when the message must not run now: another process holds a message of its key (the message is deferred
    /// by <see cref="SparkMessagingOptions.CoalesceDeferral"/>), or it is no longer this process's claim.
    /// </summary>
    /// <remarks>
    /// <para>
    /// Done here, in a session of its own with a version check on every message it writes, and never at publish: the
    /// publish is in the caller's unit of work, where a check on another message would roll the caller's write back.
    /// </para>
    /// <para>
    /// A message this process claimed but has not started is merged like an unclaimed one, but only on a serial queue
    /// (<c>MaxConcurrency</c> 1), where nothing else of the queue runs beside this one. Anything else that is
    /// <see cref="EMessageStatus.Processing"/> may be running, so this message waits for it: handled after it, it can
    /// never be overtaken by it.
    /// </para>
    /// </remarks>
    private async Task<object?> CoalesceAsync(MessageSession session, SparkMessage sparkMessage, Type clrType, object payload, CancellationToken cancellationToken)
    {
        var coalescerType = ReflectionCache.GetOrAdd<(string Op, Type Type), Type>(
            ("MessageProcessor.CoalescerInterface", clrType),
            static k => typeof(IMessageCoalescer<>).MakeGenericType(k.Type));
        var coalescer = serviceProvider.GetService(coalescerType);
        if (coalescer is null)
        {
            logger.LogWarning("Message {MessageId} has a coalesce key but {MessageType} has no coalescer; handling it alone",
                sparkMessage.Id, clrType.Name);
            return payload;
        }

        var merge = ReflectionCache.GetOrAdd<(string Op, Type Type), MethodInfo>(
            ("MessageProcessor.CoalescerMerge", clrType),
            static k => typeof(IMessageCoalescer<>).MakeGenericType(k.Type).GetMethod(nameof(IMessageCoalescer<object>.Merge))!);
        var queue = sparkMessage.QueueName;
        var key = sparkMessage.CoalesceKey!;
        var serial = (Options.QueueOptionsFor(queue)?.MaxConcurrency ?? 1) <= 1;

        const int attempts = 3;
        for (var attempt = 1; attempt <= attempts; attempt++)
        {
            using var coalesce = documentStore.OpenSession();
            coalesce.OptimisticConcurrency = true;

            List<SparkMessageState> rows;
            try
            {
                // The declared view, never a collection query: on RavenDB that would build an auto index (#536 D42).
                rows = await coalesce.ToListAsync(
                    coalesce.Query<SparkMessageState, SparkMessages_ByState>(Options.CoalesceQueryWait).Where(m => m.QueueName == queue && m.CoalesceKey == key
                        && (m.Status == EMessageStatus.Pending || m.Status == EMessageStatus.Failed || m.Status == EMessageStatus.Processing)),
                    cancellationToken);
            }
            catch (TimeoutException)
            {
                // RavenDB's index did not catch up: what it would answer may miss a message, so wait and ask again.
                return await DeferForCoalescingAsync(session, sparkMessage, "the coalesce query was stale", cancellationToken);
            }

            var otherIds = rows.Select(r => r.Id).OfType<string>()
                .Where(id => !string.Equals(id, sparkMessage.Id, StringComparison.OrdinalIgnoreCase)).ToList();
            if (otherIds.Count == 0)
                return payload;

            // The view may lag the documents (RavenDB): what counts is each message as stored now.
            var others = (await coalesce.LoadAsync<SparkMessage>(otherIds, cancellationToken)).Values.OfType<SparkMessage>()
                .Where(m => (m.Status is EMessageStatus.Pending or EMessageStatus.Failed or EMessageStatus.Processing) && m.CoalesceKey == key)
                .ToList();
            if (others.Count == 0)
                return payload;

            if (others.FirstOrDefault(m => m.Status == EMessageStatus.Processing && !(serial && m.OwnerId == session.OwnerId)) is { } held)
                return await DeferForCoalescingAsync(session, sparkMessage, $"message {held.Id} of its key is held by {held.OwnerId ?? "<none>"}", cancellationToken);

            var self = await coalesce.LoadAsync<SparkMessage>(sparkMessage.Id!, cancellationToken);
            if (self is null || self.Status != EMessageStatus.Processing || self.OwnerId != session.OwnerId)
            {
                logger.LogDebug("Message {MessageId} is no longer this process's claim; leaving it to its new owner", sparkMessage.Id);
                return null;
            }

            object? merged = null;
            try
            {
                foreach (var message in others.Append(self).OrderBy(m => m.QueuedAtUtc ?? DateTime.MaxValue).ThenBy(m => m.CreatedAtUtc).ThenBy(m => m.Id, StringComparer.Ordinal))
                {
                    var part = ReferenceEquals(message, self) ? payload : DeserializeOrNull(message, clrType);
                    if (part is null)
                        continue;
                    merged = merged is null ? part : merge.Invoke(coalescer, [merged, part]);
                }

                self.PayloadJson = JsonConvert.SerializeObject(merged);
            }
            catch (Exception ex)
            {
                // #800 D8: the app's Merge, over these payloads, fails the same way on every retry. Nothing is saved yet.
                var cause = HandlerExceptions.Unwrap(ex);
                throw new UnreadableMessageException($"The coalescer's Merge failed: {cause.Message}", cause);
            }
            // A handler that finished an earlier round runs again: the merged payload carries what it has not seen.
            foreach (var handler in self.Handlers.Where(h => h.Status == EHandlerStatus.Completed))
                handler.Status = EHandlerStatus.Pending;

            var now = DateTime.UtcNow;
            foreach (var other in others)
            {
                Supersede(coalesce, other, self.Id!, now);
            }

            try
            {
                await coalesce.SaveChangesAsync(cancellationToken);
            }
            catch (SparkStoreConcurrencyException) when (attempt < attempts)
            {
                continue;
            }
            catch (SparkStoreConcurrencyException)
            {
                return await DeferForCoalescingAsync(session, sparkMessage, "its key's messages kept changing", cancellationToken);
            }

            sparkMessage.PayloadJson = self.PayloadJson;
            sparkMessage.Handlers = self.Handlers;
            logger.LogInformation("Message {MessageId} (queue: {QueueName}) absorbed {Count} earlier message(s) of its coalesce key",
                sparkMessage.Id, queue, others.Count);
            return merged;
        }

        return null;
    }

    /// <summary>
    /// #800 D8: dead-letters a message that cannot be read (its type, its payload, a coalescer's <c>Merge</c>). No retry can
    /// read it, so nothing is scheduled; each unfinished pair carries the reason.
    /// </summary>
    private async Task DeadLetterUnreadableAsync(
        MessageSession session, SparkMessage sparkMessage, string reason, Exception? error, CancellationToken cancellationToken)
    {
        logger.LogError(error, "Message {MessageId} (queue: {QueueName}) cannot be read, so no retry can succeed; dead-lettering it: {Reason}",
            sparkMessage.Id, sparkMessage.QueueName, reason);

        foreach (var handler in sparkMessage.Handlers.Where(h => h.Status is not (EHandlerStatus.Completed or EHandlerStatus.DeadLettered)))
        {
            handler.Status = EHandlerStatus.DeadLettered;
            handler.LastError = reason;
        }

        sparkMessage.NextAttemptAtUtc = null;
        DeadLetter(session, sparkMessage, EDeadLetterReason.NonRetryable);
        await session.SaveChangesAsync(cancellationToken);
    }

    /// <summary>
    /// A stored type name, resolved. It never throws: the allow-list, asked first, admits only the names of the registered
    /// types, which are loaded. A malformed name, which <see cref="Type.GetType(string, bool)"/> throws for, never gets here.
    /// </summary>
    private static Type? ResolveType(string assemblyQualifiedName) => Type.GetType(assemblyQualifiedName, throwOnError: false);

    /// <summary>
    /// #800 D6: one pair's recipient, from its own registration, in the message's scope. An instance registration is used as
    /// it is, and a singleton is DI's to build and keep. Anything else is built here, by <see cref="ActivatorUtilities"/> or by
    /// calling its factory against the scope, so its scoped dependencies (the session) come from that scope; DI does not
    /// track it, so <paramref name="owned"/> tells the caller to dispose it.
    /// </summary>
    private static object BuildRecipient(IServiceProvider scope, RecipientRegistration registration, Type recipientInterfaceType, out bool owned)
    {
        var descriptor = registration.Descriptor;
        if (descriptor.ImplementationInstance is { } instance)
        {
            owned = false;
            return instance;
        }

        if (descriptor.Lifetime == ServiceLifetime.Singleton)
        {
            // GetServices returns the registrations in order. It builds the scoped siblings too, but only for a
            // singleton recipient, which no Spark registration makes.
            owned = false;
            return scope.GetServices(recipientInterfaceType).ElementAt(registration.Index)!;
        }

        owned = true;
        return descriptor.ImplementationType is { } type
            ? ActivatorUtilities.CreateInstance(scope, type)
            : descriptor.ImplementationFactory!(scope);
    }

    private async Task DisposeRecipientAsync(object? recipient, Type handlerType, string? messageId)
    {
        try
        {
            if (recipient is IAsyncDisposable asyncDisposable)
                await asyncDisposable.DisposeAsync();
            else if (recipient is IDisposable disposable)
                disposable.Dispose();
        }
        catch (Exception ex)
        {
            // The pair's outcome stands: its handler ran. Only the clean-up failed.
            logger.LogWarning(ex, "Disposing recipient {HandlerType} after message {MessageId} failed", handlerType.Name, messageId);
        }
    }

    /// <summary>
    /// Disposes a message's scope. A scoped service that fails to dispose is logged and changes no outcome: the handlers ran,
    /// and a synchronous <c>Dispose</c>, which throws for a service that disposes only asynchronously, used to turn every
    /// message of its recipient into a store failure (F18). DI stops at the first failing service, so the ones created
    /// before it stay undisposed.
    /// </summary>
    private async Task DisposeScopeAsync(AsyncServiceScope scope, string? messageId)
    {
        try
        {
            await scope.DisposeAsync();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Disposing the scope of message {MessageId} failed", messageId);
        }
    }

    /// <summary>
    /// #800 D15: waits for a handler's run. False when <c>HandlerTimeout</c> cancelled its token and it still ran
    /// <see cref="AbandonGrace"/> later. A stop is not a timeout: the run is waited for, as before.
    /// </summary>
    private async Task<bool> EndsInTimeAsync(Task run, CancellationToken cancellationToken, CancellationToken stoppingToken)
    {
        if (run.IsCompleted)
            return true;

        var cancelled = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using (cancellationToken.Register(static state => ((TaskCompletionSource)state!).TrySetResult(), cancelled))
        {
            if (await Task.WhenAny(run, cancelled.Task) == run)
                return true;
        }

        if (!stoppingToken.IsCancellationRequested)
        {
            using var grace = new CancellationTokenSource();
            var endedInGrace = await Task.WhenAny(run, Task.Delay(AbandonGrace, grace.Token)) == run;
            await grace.CancelAsync();
            if (endedInGrace || !stoppingToken.IsCancellationRequested)
                return endedInGrace;
        }

        await Task.WhenAny(run);
        return true;
    }

    /// <summary>
    /// #800 D15: records an abandoned run until it ends, so a retry of its pair waits for it; then logs how it ended, which
    /// observes its exception, and disposes what it ran with.
    /// </summary>
    private void ForgetWhenItEnds(Task run, (string MessageId, int HandlerIndex) key, AsyncServiceScope scope, object? ownedRecipient, Type handlerType)
    {
        abandonedRuns[key] = run;
        _ = ObserveAsync();

        async Task ObserveAsync()
        {
            try
            {
                await run;
                logger.LogWarning("The abandoned run of handler {HandlerType} for message {MessageId} ended at last, without an error",
                    handlerType.Name, key.MessageId);
            }
            catch (Exception ex)
            {
                logger.LogWarning(HandlerExceptions.Unwrap(ex), "The abandoned run of handler {HandlerType} for message {MessageId} ended at last, failing",
                    handlerType.Name, key.MessageId);
            }
            finally
            {
                if (ownedRecipient is not null)
                    await DisposeRecipientAsync(ownedRecipient, handlerType, key.MessageId);
                await DisposeScopeAsync(scope, key.MessageId);
                abandonedRuns.TryRemove(key, out _);
            }
        }
    }

    /// <summary>#800 D15: what a pair is charged with when its handler ignored the token <c>HandlerTimeout</c> cancelled.</summary>
    private sealed class HandlerAbandonedException(string message) : Exception(message);

    /// <summary>A message that cannot be read, found inside a step that is not the read step itself (the coalescing).</summary>
    private sealed class UnreadableMessageException(string message, Exception innerException) : Exception(message, innerException);

    private object? DeserializeOrNull(SparkMessage message, Type clrType)
    {
        try
        {
            return JsonConvert.DeserializeObject(message.PayloadJson, clrType);
        }
        catch (JsonException ex)
        {
            logger.LogError(ex, "Message {MessageId} has an unreadable payload; it is superseded without being merged", message.Id);
            return null;
        }
    }

    /// <summary>Ends <paramref name="message"/> as merged into <paramref name="intoId"/>: terminal, with the retention of a finished message.</summary>
    private void Supersede(ISparkSession session, SparkMessage message, string intoId, DateTime now)
    {
        message.Status = EMessageStatus.Superseded;
        message.SupersededBy = intoId;
        message.CompletedAtUtc = now;
        message.OwnerId = null;
        message.ClaimExpiresAtUtc = null;
        message.WakeUp = false;
        message.NextAttemptAtUtc = null;
        message.RateLimitedUntilUtc = null;
        foreach (var handler in message.Handlers.Where(h => h.Status is EHandlerStatus.Pending or EHandlerStatus.Failed))
            handler.Status = EHandlerStatus.Superseded;
        if (message.ScrubPayloadOnTerminal)
            message.PayloadJson = string.Empty;
        if (message.Id is { } id)
            Admission.Forget(id);
        if (Options.RetentionDays > 0)
            session.SetExpiry(message, new DateTimeOffset(now.AddDays(Options.RetentionDays), TimeSpan.Zero));
    }

    private async Task<object?> DeferForCoalescingAsync(MessageSession session, SparkMessage sparkMessage, string reason, CancellationToken cancellationToken)
    {
        var next = DateTime.UtcNow + Options.CoalesceDeferral;
        if (await MessageClaims.DeferUnstartedAsync(session, sparkMessage, next, cancellationToken))
            logger.LogDebug("Message {MessageId} (queue: {QueueName}) waits until {Next}: {Reason}", sparkMessage.Id, sparkMessage.QueueName, next, reason);
        return null;
    }

    /// <summary>
    /// Expiry and throttle admission for a claimed message. Returns true when the handlers may run
    /// now; otherwise the message has been saved dead-lettered (Expired) or deferred to its reserved
    /// slot, and the caller returns.
    /// </summary>
    private async Task<bool> AdmitAsync(MessageSession session, SparkMessage sparkMessage, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;

        if (sparkMessage.ExpiresAtUtc is { } expiresAt && expiresAt <= now)
        {
            logger.LogWarning("Message {MessageId} (queue: {QueueName}) expired at {ExpiresAt} before it could be handled; dead-lettering",
                sparkMessage.Id, sparkMessage.QueueName, expiresAt);
            Expire(session, sparkMessage);
            await session.SaveChangesAsync(cancellationToken);
            return false;
        }

        var decision = Admission.Decide(
            sparkMessage.QueueName, sparkMessage.Id!, Options.QueueOptionsFor(sparkMessage.QueueName), now, sparkMessage.ExpiresAtUtc);

        switch (decision.Kind)
        {
            case AdmissionKind.Admit:
                return true;

            case AdmissionKind.Expired:
                logger.LogWarning("Message {MessageId} (queue: {QueueName}) cannot start before it expires at {ExpiresAt}; dead-lettering",
                    sparkMessage.Id, sparkMessage.QueueName, sparkMessage.ExpiresAtUtc);
                Expire(session, sparkMessage);
                await session.SaveChangesAsync(cancellationToken);
                return false;

            default:
                if (await MessageClaims.DeferUnstartedAsync(session, sparkMessage, decision.Slot, cancellationToken))
                {
                    logger.LogDebug("Message {MessageId} (queue: {QueueName}) throttled; deferred to {Slot}",
                        sparkMessage.Id, sparkMessage.QueueName, decision.Slot);
                }
                else
                {
                    // The sweeper reclaimed it meanwhile. Its reservation stands, so when it comes back
                    // it starts at that slot.
                    logger.LogDebug("Message {MessageId} changed while being deferred; leaving it to its new owner", sparkMessage.Id);
                }
                return false;
        }
    }

    /// <summary>
    /// The queue's backoff (or the global one) after <paramref name="attempt"/> failures: the table entry
    /// for that attempt, the first one for 0, the last one beyond the table.
    /// </summary>
    internal TimeSpan BackoffDelay(string queueName, int attempt)
    {
        var delays = Options.QueueOptionsFor(queueName)?.ResolveBackoff(Options.ResolvedBackoffDelays)
            ?? Options.ResolvedBackoffDelays;
        return delays[Math.Clamp(attempt - 1, 0, delays.Length - 1)];
    }

    /// <summary>
    /// R30: how long a rate-limited handler waits — the longer of its backoff for the failures it has
    /// (<paramref name="attempt"/>) and the remote side's hint.
    /// </summary>
    internal TimeSpan RetryAfterDelay(string queueName, int attempt, TimeSpan hint)
    {
        var backoff = BackoffDelay(queueName, attempt);
        return hint > backoff ? hint : backoff;
    }

    /// <summary>
    /// Parks a message for another attempt at <paramref name="next"/>. A retry that would fall after the
    /// message's expiry dead-letters it as Expired instead: the retry could only ever run too late.
    /// </summary>
    private void ParkForRetry(MessageSession session, SparkMessage sparkMessage, DateTime next)
    {
        if (sparkMessage.ExpiresAtUtc is { } expiresAt && next > expiresAt)
        {
            logger.LogWarning("Message {MessageId} would retry at {Next}, after it expires at {ExpiresAt}; dead-lettering",
                sparkMessage.Id, next, expiresAt);
            Expire(session, sparkMessage);
            return;
        }

        // The claim is released: the message is parked, so nothing is working on it, and leaving an
        // owner behind would make the sweeper's reclaim query miss it.
        sparkMessage.Status = EMessageStatus.Failed;
        sparkMessage.OwnerId = null;
        sparkMessage.ClaimExpiresAtUtc = null;
        sparkMessage.NextAttemptAtUtc = next;
    }

    private void DeadLetter(MessageSession session, SparkMessage sparkMessage, EDeadLetterReason reason)
        => Finish(session, sparkMessage, EMessageStatus.DeadLettered, reason);

    private void Expire(MessageSession session, SparkMessage sparkMessage)
    {
        foreach (var handler in sparkMessage.Handlers)
        {
            if (handler.Status is EHandlerStatus.Completed or EHandlerStatus.DeadLettered)
                continue;
            handler.Status = EHandlerStatus.DeadLettered;
            handler.LastError = $"Expired at {sparkMessage.ExpiresAtUtc:O} before it could be handled";
        }

        Finish(session, sparkMessage, EMessageStatus.DeadLettered, EDeadLetterReason.Expired);
    }

    /// <summary>The one place a message becomes terminal.</summary>
    private void Finish(MessageSession session, SparkMessage sparkMessage, EMessageStatus status, EDeadLetterReason? reason)
    {
        sparkMessage.Status = status;
        sparkMessage.DeadLetterReason = status == EMessageStatus.DeadLettered ? reason : null;
        sparkMessage.CompletedAtUtc = DateTime.UtcNow;
        sparkMessage.OwnerId = null;
        sparkMessage.ClaimExpiresAtUtc = null;
        sparkMessage.RateLimitedUntilUtc = null;
        if (sparkMessage.ScrubPayloadOnTerminal)
            sparkMessage.PayloadJson = string.Empty;
        if (sparkMessage.Id is { } id)
            Admission.Forget(id);
        SetExpiration(session, sparkMessage);
    }

    private void RollupMessageStatus(SparkMessage sparkMessage, MessageSession session)
    {
        if (sparkMessage.Handlers.Count == 0)
        {
            Finish(session, sparkMessage, EMessageStatus.Completed, null);
            return;
        }

        var hasAnyFailed = sparkMessage.Handlers.Any(h => h.Status == EHandlerStatus.Failed);
        var hasAnyPending = sparkMessage.Handlers.Any(h => h.Status == EHandlerStatus.Pending);
        var allTerminal = sparkMessage.Handlers.All(h => h.Status is EHandlerStatus.Completed or EHandlerStatus.DeadLettered);

        if (allTerminal)
        {
            var allDeadLettered = sparkMessage.Handlers.All(h => h.Status == EHandlerStatus.DeadLettered);
            if (!allDeadLettered)
            {
                Finish(session, sparkMessage, EMessageStatus.Completed, null);
                return;
            }

            Finish(session, sparkMessage, EMessageStatus.DeadLettered,
                RetryBudget.ReasonFor(sparkMessage, Options.RateLimitParksPerAttemptFor(sparkMessage.QueueName)));
        }
        else if (hasAnyFailed || hasAnyPending)
        {
            // The message comes back when its slowest failed handler may run again: a rate-limited one
            // at the end of its park (max(backoff, hint), set when it was parked), any other at its
            // backoff for the failures it has. Without a failed handler, the first backoff step.
            var now = DateTime.UtcNow;
            var failed = sparkMessage.Handlers.Where(h => h.Status == EHandlerStatus.Failed).ToList();
            var next = failed
                .Select(h => h.RateLimitedUntilUtc ?? now + BackoffDelay(sparkMessage.QueueName, h.AttemptCount))
                .DefaultIfEmpty(now + BackoffDelay(sparkMessage.QueueName, 0))
                .Max();

            // Null when no handler is waiting for a rate limit (Max over nullables skips nulls).
            sparkMessage.RateLimitedUntilUtc = failed.Max(h => h.RateLimitedUntilUtc);

            ParkForRetry(session, sparkMessage, next);

            if (sparkMessage.Status == EMessageStatus.Failed)
                logger.LogInformation("Message {MessageId} has failing handlers, retrying at {NextAttempt}",
                    sparkMessage.Id, sparkMessage.NextAttemptAtUtc);
        }
    }

    /// <summary>
    /// Retention for a terminal message, and the same expiry on every progress sidecar its
    /// handlers wrote — a sidecar must not outlive its message, nor die before it.
    /// </summary>
    private void SetExpiration(MessageSession session, SparkMessage msg)
    {
        if (Options.RetentionDays <= 0) return;

        var expires = new DateTimeOffset(DateTime.UtcNow.AddDays(Options.RetentionDays), TimeSpan.Zero);
        session.Session.SetExpiry(msg, expires);

        if (msg.Id is null)
            return;

        session.ExpireSidecars(
            Enumerable.Range(0, msg.Handlers.Count).Where(i => msg.Handlers[i].HasProgress).Select(i => SparkMessageProgress.IdFor(msg.Id, i)),
            expires);
    }

    /// <summary>
    /// P18: dead-letters every unfinished handler whose budget the reclaims have used up, before any of
    /// them runs again. Returns true when that made the message terminal (it has been saved).
    /// </summary>
    private async Task<bool> DeadLetterExhaustedByReclaimsAsync(
        MessageSession session, SparkMessage sparkMessage, int parksPerAttempt, CancellationToken cancellationToken)
    {
        var reclaims = sparkMessage.ReclaimCount;

        // Abandoned before its handlers were even recorded (a crash during the first pickup itself).
        if (sparkMessage.Handlers.Count == 0)
        {
            if (reclaims < sparkMessage.MaxAttempts)
                return false;
            logger.LogWarning("Message {MessageId} was abandoned by its host {Reclaims} time(s); dead-lettering", sparkMessage.Id, reclaims);
            DeadLetter(session, sparkMessage, EDeadLetterReason.MaxAttempts);
            await session.SaveChangesAsync(cancellationToken);
            return true;
        }

        var changed = false;
        foreach (var handler in sparkMessage.Handlers)
        {
            if (handler.Status is EHandlerStatus.Completed or EHandlerStatus.DeadLettered)
                continue;
            if (!RetryBudget.IsExhausted(handler, reclaims, sparkMessage.MaxAttempts, parksPerAttempt))
                continue;

            handler.Status = EHandlerStatus.DeadLettered;
            handler.RateLimitedUntilUtc = null;
            handler.LastError = $"The message was abandoned by its host {reclaims} time(s) (reclaimed); "
                + (handler.LastError is { } last ? $"last error: {last}" : "no handler error was recorded");
            changed = true;
            logger.LogWarning("Handler {HandlerType} dead-lettered for message {MessageId}: abandoned by its host {Reclaims} time(s)",
                handler.HandlerType, sparkMessage.Id, reclaims);
        }

        if (!changed)
            return false;

        if (!sparkMessage.Handlers.All(h => h.Status is EHandlerStatus.Completed or EHandlerStatus.DeadLettered))
        {
            await session.SaveChangesAsync(cancellationToken);
            return false;
        }

        RollupMessageStatus(sparkMessage, session);
        await session.SaveChangesAsync(cancellationToken);
        return true;
    }
}
