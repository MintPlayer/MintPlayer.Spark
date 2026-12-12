# MintPlayer.Spark.Messaging

A durable message bus for MintPlayer.Spark on any Spark store (RavenDB, SQL Server, PostgreSQL or memory), with scoped recipients, queue-isolated processing, and automatic retry. Fully opt-in -- the core Spark library remains unchanged.

Messages are persisted as documents in the store, delivered through its durable subscriptions (`ISparkSubscriptions`), and retried automatically on failure. Different queues run independently so a failing message in one queue never blocks another.

## Overview

The messaging system is split into two packages:

| Package | Purpose | Used by |
|---|---|---|
| `MintPlayer.Spark.Messaging.Abstractions` | Interfaces and attributes (`IMessageBus`, `IRecipient<T>`, `[MessageQueue]`) | Shared library projects that define messages |
| `MintPlayer.Spark.Messaging` | Implementation (message storage, subscription workers, retry logic) | Web application projects |

Messages are plain C# records or classes. Recipients are DI-scoped services that handle messages. The framework connects the two through named queues.

## Installation

```bash
# For message definitions (in your shared library project)
dotnet add package MintPlayer.Spark.Messaging.Abstractions

# For the full implementation (in your web application project)
dotnet add package MintPlayer.Spark.Messaging
```

## Quick Start

### 1. Define Messages

Create message classes in a shared library project so both the sender and recipients can reference them. Messages are plain C# records or classes. Use `[MessageQueue]` to group related messages into a named queue. Messages within the same queue are processed in FIFO order; different queues run independently.

```csharp
using MintPlayer.Spark.Messaging.Abstractions;

[MessageQueue("PersonEvents")]
public record PersonCreatedMessage(string PersonId, string FullName);

[MessageQueue("PersonEvents")]
public record PersonDeletedMessage(string PersonId);
```

Both message types above share the `PersonEvents` queue, which means they are processed in FIFO order within that queue.

Messages without `[MessageQueue]` use their full type name as the queue name (one queue per message type).

### 2. Create Recipients

Recipients handle messages. They are **always instantiated within a DI scope**, so you can inject any scoped service (e.g., `IAsyncDocumentSession`, `IMessageBus`, `ILogger<T>`, or application-specific services).

```csharp
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.SourceGenerators.Attributes;

public partial class LogPersonCreated : IRecipient<PersonCreatedMessage>
{
    [Inject] private readonly ILogger<LogPersonCreated> _logger;

    public Task HandleAsync(PersonCreatedMessage message, CancellationToken cancellationToken)
    {
        _logger.LogInformation("Person created: {FullName} ({PersonId})",
            message.FullName, message.PersonId);
        return Task.CompletedTask;
    }
}
```

A single class can implement `IRecipient<T>` for multiple message types. Multiple recipients can handle the same message type -- all registered recipients are invoked for each message. Each recipient's success or failure is tracked independently (see [Per-Handler Retry Isolation](#per-handler-retry-isolation) below).

#### Checkpoint Recipients

When a handler processes a collection of items, failure partway through would normally cause the entire message to be retried from scratch. To avoid this, implement `ICheckpointRecipient<T>` and inject `IMessageCheckpoint`. On retry, the framework calls the checkpoint overload so the handler can resume where it left off:

```csharp
using MintPlayer.Spark.Messaging.Abstractions;
using MintPlayer.SourceGenerators.Attributes;

public partial class NotifyEmployeesRecipient : ICheckpointRecipient<CompanyUpdatedMessage>
{
    [Inject] private readonly ILogger<NotifyEmployeesRecipient> _logger;
    [Inject] private readonly IMessageCheckpoint _checkpoint;

    public Task HandleAsync(CompanyUpdatedMessage message, CancellationToken cancellationToken)
        => ProcessFromIndex(message, startIndex: 0, cancellationToken);

    public Task HandleAsync(CompanyUpdatedMessage message, string checkpoint, CancellationToken cancellationToken)
        => ProcessFromIndex(message, startIndex: int.Parse(checkpoint), cancellationToken);

    private async Task ProcessFromIndex(CompanyUpdatedMessage message, int startIndex, CancellationToken ct)
    {
        for (var i = startIndex; i < message.EmployeeIds.Count; i++)
        {
            // Process each employee...
            _logger.LogInformation("Notified employee {EmployeeId}", message.EmployeeIds[i]);

            // Save progress. On retry, HandleAsync(message, checkpoint, ct) is called
            // with the last saved value, so processing resumes from here.
            await _checkpoint.SaveAsync((i + 1).ToString(), ct);
        }
    }
}
```

The checkpoint is a free-form string -- use an index, offset, cursor, or any serialized state. Each call to `SaveAsync` overwrites the previous checkpoint and is persisted to the store immediately.

### 3. Register Services

```csharp
// Program.cs
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.AddMessaging();     // MessageBus, MessageProcessor, RecipientRegistry
    spark.AddRecipients();    // Source-generated: auto-discovers all IRecipient<T> classes
});
```

`AddMessaging()` uses the store the application already configured (`ISparkStore` and its
`ISparkSubscriptions`), and registers the `SparkMessages_ByState` view with the application's indexes — there is
nothing to call after `Build()`. It does not depend on any Spark CRUD types.

`AddRecipients()` is generated at compile time by the `RecipientRegistrationGenerator` source
generator. It discovers all `IRecipient<T>` implementations in your project and registers them
automatically.

Each recipient is built when its handler runs, in the message's scope, from its own registration: one whose
constructor throws fails only itself. A recipient registered by hand with a factory
(`AddScoped<IRecipient<T>>(sp => …)`) is known by the type the factory declares; several of those for one message type
are told apart by their order, so keep that order stable between deployments, or register by type.

Messaging disposes a recipient it built (`IAsyncDisposable` or `IDisposable`) after its handler, and the message's
scope after all of them, asynchronously, so a scoped service that disposes only asynchronously is disposed too. A
singleton or instance recipient stays DI's. A dispose that fails is logged and changes nothing: the handler ran.

### 4. Broadcast Messages

Inject `IMessageBus` into your Actions class (or any other service) and call `BroadcastAsync` or `DelayBroadcastAsync`:

```csharp
using MintPlayer.Spark.Messaging.Abstractions;

public partial class PersonActions : DefaultPersistentObjectActions<Person>, IAfterSave<Person>, IAfterDelete<Person>
{
    [Inject] private readonly IMessageBus messageBus;

    // After the commit (persistence interceptors, #482): never announce a write that may still be refused.
    public async ValueTask OnAfterSaveAsync(Person entity, SaveContext context)
    {
        // Immediate: processed as soon as possible
        await messageBus.BroadcastAsync(
            new PersonCreatedMessage(entity.Id!, $"{entity.FirstName} {entity.LastName}"));
    }

    public async ValueTask OnAfterDeleteAsync(Person entity, DeleteContext context)
    {
        await messageBus.BroadcastAsync(new PersonDeletedMessage(entity.Id!));
    }
}
```

Both `BroadcastAsync` and `DelayBroadcastAsync` store a `SparkMessage` document and return immediately (fire-and-forget). The subscription workers pick them up asynchronously.

#### Delayed Messages

To schedule a message for later processing, use `DelayBroadcastAsync`:

```csharp
await messageBus.DelayBroadcastAsync(
    new SendReminderMessage(entity.Id!),
    TimeSpan.FromMinutes(30));
```

The message is stored immediately but the subscription worker will not pick it up until the delay has elapsed.

#### Broadcast At Most Once

When the same logical event can arrive more than once, pass a stable key and it will be enqueued
only once:

```csharp
await messageBus.BroadcastOnceAsync(envelope, deliveryId);
```

The key becomes part of the message's document id, so uniqueness is enforced by the database rather
than by a query, and it holds regardless of which host receives the duplicate. Spark's GitHub
webhook processor uses this with `X-GitHub-Delivery`: GitHub re-sends a delivery automatically after
a `5xx` and manually from the repository's webhook UI, and the id is stable across those attempts, so
without a key one retried delivery runs every recipient twice.

Note that this deduplicates *enqueueing*, not handling. A duplicate arriving after the original has
been processed and expired by retention is a new message again — the correct trade-off for a
retention window measured in days.

The id is `SparkMessages/{readable}.{hash}`: the readable part is the key with every character other
than ASCII letters, digits, `-` and `_` replaced by `_` (at most 64 characters), and the hash is the
first 16 bytes of SHA-256 over the **versionless message type** and the **exact key**. So two message
types may use the same key, and keys that differ only in a character an id cannot hold (`a:b`,
`a/b`, `a_b`) or only in letter case (RavenDB ids are case-insensitive) are distinct. Before #460 the
id was `SparkMessages/{sanitized key}`, and all of those collided — the second publish was dropped
silently.

> **Upgrade note.** Messages enqueued before this version keep their old ids. A duplicate of such a
> message published *after* the upgrade gets a new-format id and is therefore enqueued once more.
> The window is the retention period of the old documents (7 days by default); for webhook
> redeliveries it only matters if GitHub re-sends a pre-upgrade delivery after the deploy.

#### Broadcast options

Every publish method is shorthand for `BroadcastAsync(message, BroadcastOptions)`:

```csharp
await messageBus.BroadcastAsync(new PasswordResetMail(userId, token), new BroadcastOptions
{
    DeduplicationKey = $"reset:{userId}:{tokenId}", // at most once (hashed, type-namespaced)
    Delay = TimeSpan.FromSeconds(10),               // not before
    MaxAttempts = 8,                                // overrides the queue's and the global value
    ExpiresAtUtc = tokenExpiresAtUtc,               // never handle it after this; dead-letter as Expired
    Queue = "mail-transactional",                   // must be declared under Spark:Messaging:Queues
    ScrubPayloadOnTerminal = true,                  // clear PayloadJson once Completed/DeadLettered
    Expedite = true,                                // jump the lane: rare, human-triggered messages only
});
```

`BroadcastOnceAsync(message, key, options)` combines the key with the other options (for example
`Expedite`).

`Expedite` makes the queue's lane take this message before any normal one (see *Expedited messages*
below). **Use it only for rare, human-triggered messages** — somebody clicked a button and is waiting:
an onboarding click, "run now", an `approve` comment. Never for fan-outs, schedules or webhook traffic.

`ExpiresAtUtc` is checked at pickup, against the throttle slot, and before every retry: a message
whose next retry or slot would fall after it is dead-lettered with `DeadLetterReason = Expired`
rather than handled late.

`Queue` overrides the queue the message type declares — but only onto a queue declared in
`SparkMessagingOptions.Queues`; anything else throws at publish. An undeclared name would produce
documents no worker ever selects, whereas a declared queue is known to both sides (in
`SubscriptionPerQueue` mode it gets its own worker).

#### Coalescing: a message that sets state

`CoalesceKey` merges messages about the same thing into one. When a message with a key is picked up, every open
message of that key before it (pending, or parked after a failure) is merged into it through the message type's
`IMessageCoalescer<T>`, and marked `Superseded`. A publish with a key and no coalescer is refused.

```csharp
public sealed class SetDisplayNameCoalescer : IMessageCoalescer<SetDisplayName>
{
    // Older first, newer wins: for "set a value" the merge is the newer message.
    public SetDisplayName Merge(SetDisplayName older, SetDisplayName newer) => newer;
}

await messageBus.BroadcastAsync(new SetDisplayName(userId, name), new BroadcastOptions { CoalesceKey = $"display-name:{userId}" });
```

**A message that sets state must carry a coalesce key.** A failing message does not hold its queue, so a newer
message about the same thing runs first. Without a key, the older one keeps its retries: if its fault was transient, a
later retry writes the **old** value over the newer one, with no error anywhere. With a key, the newer message merges
the older one into itself, and the old value never comes back.

A `Merge` that throws is a defect in the code over these payloads, and fails the same way on every retry: the message
is dead-lettered at once (`NonRetryable`), with the error.

#### Publishing inside your own transaction (outbox)

`BroadcastAsync` saves the message in a session of its own, so "the data changed" and "the follow-up
is queued" are two commits, and a crash between them loses one. `IMessageOutbox.EnqueueAsync` stores
the message in **the scope's** session instead, the scoped `ISparkSession` your write goes through; it
commits with that session's `SaveChangesAsync`, or not at all. It takes no session argument (#536 D50):

```csharp
[Inject] private readonly ISparkSession session;   // the scope's unit of work
[Inject] private readonly IMessageOutbox outbox;    // scoped: stores into that same session

await session.StoreAsync(order);
await outbox.EnqueueAsync(new OrderPlaced(order.Id!), new BroadcastOptions { Delay = TimeSpan.FromMinutes(1) });
await session.SaveChangesAsync(); // the order and its message, together
```

On RavenDB the scope's `ISparkSession` wraps the scoped `IAsyncDocumentSession`, so code that injects the raw
session saves the message too. A unit of work that must commit apart from the caller's pending writes resolves
the outbox from a scope of its own. It only stores, under a fresh id, and leaves the session's settings alone. Every option applies except
`DeduplicationKey`, which is refused: deduplication needs optimistic concurrency on the whole session,
and a duplicate would then roll back your own write.

Spark's durable after-commit interceptors (`IAfterSaveCommitted` / `IAfterDeleteCommitted`, see the
[interceptors guide](../../../docs/guide-interceptors.md#5a-durable-after-commit-interceptors)) are built on it:
`AddMessaging()` registers the outbox the framework writes them through, and the recipient that runs
them. A durable interceptor registered without `AddMessaging()` is a startup error.

## How It Works

### Message Processing

Internally the messaging library uses **one subscription for every queue** (via
`MintPlayer.Spark.SubscriptionWorker`), with per-queue ordering provided by in-process lanes:

1. At startup, `MessageSubscriptionManager` prunes any legacy `SparkMessaging-*` definitions, then
   discovers all queue names from registered `IRecipient<T>` types
2. It competes for a cluster-wide **messaging lease**; only the holder feeds
3. The holder runs a single `MessageFeeder` on the subscription `SparkMessaging`, whose query has
   **no `QueueName` predicate**, in batches of up to `FeederBatchSize`
4. On each batch the feeder merges it with the top of the claimable messages, sorted, from the view
   `SparkMessages_ByState`, and
   **claims** those messages highest priority first — `Status = Processing`, `OwnerId`,
   `ClaimExpiresAtUtc`, saved under optimistic concurrency *before* the batch is acknowledged — and
   routes each to a lane keyed by queue name (see *Priority lanes*)
5. Each lane is drained by one **pump** with at most one message in flight, so within a queue
   messages are processed **one at a time in FIFO order**
6. Lanes are independent tasks, so different queues are processed **concurrently and independently**
7. Each message is dispatched within a fresh **DI scope**, so recipients get fresh scoped services

> **Why one subscription.** RavenDB caps data subscriptions per database — three on a Community
> licence — and the previous design spent one per distinct queue name. That made "how many queues may
> this application have?" a licensing question, and exceeding the cap failed *silently*: the create
> was refused, the worker started against a subscription that did not exist, died as
> "non-recoverable", and the process stayed up looking healthy with a dead queue. Seven definitions
> accumulated in one production database and five were doing nothing. Queue names are a modelling
> decision, and this makes them free again.

Set `SubscriptionMode = SubscriptionPerQueue` to get the old model back — one subscription per queue,
one slot per queue — which is worth it only where the licence has headroom and server-side isolation
is genuinely wanted. Both modes share `MessageProcessor`, so the per-message contract is identical,
and both run a claimed message under the same guards — claim renewal every `ClaimRenewInterval` and
cancellation at `HandlerTimeout`. (Before #460 the per-queue worker had neither: a handler slower than
`ClaimTtl` was reclaimed underneath itself and ran twice, and a hung handler held its queue for ever.)
Queues declared in `SparkMessagingOptions.Queues` get a worker in this mode too.

### Crash recovery

A claim is the durable record that some process is working on a message. If a host dies between
pickup and completion, the message stays at `Processing` with a lapsing `ClaimExpiresAtUtc`, and
`MessageRetrySweeper` returns it to `Pending` with `ReclaimCount` incremented so it is delivered
again.

A reclaim is a failed attempt for every handler that had not finished: it counts in each one's budget
(see *Retry budget*), so a message that kills its host every time is dead-lettered
(`DeadLetterReason = MaxAttempts`) after `MaxAttempts` reclaims, before any handler runs again. Until
the dependency-updates PRD's P18 fix it was counted only in `SparkMessage.AttemptCount` (the pickup
count), which the dead-letter decision never read, so such a message crash-looped for ever.

A handler cancelled because the host is **shutting down** has not failed: it is not charged an
attempt, and the message is parked due at once for the next host. A handler cancelled by its
`HandlerTimeout` has failed, and is charged.

That reader is new, and its absence was a real bug: `Processing` used to be written on pickup and
consulted by **nothing** — not the subscription query, not the sweeper — so a message interrupted
mid-handler was stranded permanently with no retry, no dead-letter and no log line. For webhook
traffic that meant a delivery accepted with a `200` and then silently dropped.

Because a claim lapses by wall clock, `ClaimTtl` must exceed your slowest handler *and* the
container's `terminationGracePeriodSeconds`. Claims are renewed every `ClaimRenewInterval` while a
handler runs, so a legitimately slow handler is not reclaimed underneath itself; the TTL bounds how
long an *abandoned* message waits, not how long a handler may take. Kubernetes' default 30-second
grace period is **not** enough for long handlers such as coverage report parsing — a pod stopped
mid-handler would be killed before it could drain.

On a **graceful** stop the feeder stops, the lanes drain, and only then is the lease released, so a
standby takes over on its next poll (≤ 5 s) with no duplicate. A batch that is still being claimed when
the lanes close releases the claims it could not route (`Pending`, `WakeUp`, the attempt not counted),
so they are served by the next leader at once rather than after `ClaimTtl`. After a **crash** the
standby takes over when the lease lapses (30 s), and the dead host's claims come back when they expire;
a handler that finished on the dead host without recording it runs again — at most one per lane,
which is the at-least-once window (measured in the #460 PRD §4.1, S-M8).

### Per-Handler Retry Isolation

When multiple recipients handle the same message type, each handler's success or failure is tracked independently. If handler A succeeds but handler B fails, only handler B is retried -- handler A is **not** re-executed.

```
Message M  →  LogCompanyUpdated ✓ (recorded)
           →  NotifyEmployeesRecipient ✗ (failed)
           →  retry
           →  LogCompanyUpdated ⏭ (skipped -- already completed)
           →  NotifyEmployeesRecipient ↻ (retried)
```

This prevents duplicate side effects in handlers that already completed (sending emails twice, creating duplicate records, etc.).

Each handler has its own `AttemptCount`. When a handler exceeds `MaxAttempts`, it is individually **dead-lettered** while other handlers continue their retry cycles. The message is marked completed only when all handlers have reached a terminal state (completed or dead-lettered).

### Retry with Incremental Backoff

When a handler throws an exception, retries are scheduled with increasing delays:

| Attempt | Delay |
|---|---|
| 1 | 5 seconds |
| 2 | 30 seconds |
| 3 | 2 minutes |
| 4 | 10 minutes |
| 5 | 1 hour |

After the maximum number of attempts (default 5), the handler is **dead-lettered** and the message continues processing remaining handlers. The message completes when all handlers reach a terminal state.

When multiple handlers have different attempt counts, the message comes back when its slowest failed handler may run again: the backoff for the highest `AttemptCount`, or a longer rate-limit park.

#### What is charged, and to whom

A failure is judged by the step it happens in, not by its exception type: the store reports an outage with the same
exception types a bug in your code throws.

1. **Reading the message:** the type allow-list, the type itself, the payload, and a coalescer's `Merge`. The same
   stored text fails the same way every time, so the message is dead-lettered at once (`NonRetryable`), with the error.
2. **Running one handler:** building its recipient, then `HandleAsync`. A failure here is that handler's, and is
   charged to its budget. A recipient whose constructor throws is charged like a handler that throws; its siblings
   still run.
3. **Store work:** loading, admission, listing the handlers, and saving an outcome. An outage is not the message's
   fault nor a handler's: the message is parked with the queue's backoff, and nobody is charged. A handler that
   succeeded is never run again for it once the store has recorded its success.

When the store cannot record anything at all, the claim lapses and the sweeper reclaims the message (see *Crash
recovery*).

#### Rate limits: `RetryAfterException`

A recipient that was told to come back later — a 429, a rate-limit 403, a `Retry-After` header —
throws `RetryAfterException` instead of failing:

```csharp
if (response.StatusCode == HttpStatusCode.TooManyRequests)
    throw new RetryAfterException(response.Headers.RetryAfter?.Delta ?? TimeSpan.FromMinutes(1), "GitHub rate limit");
```

The handler is parked for `max(backoff delay for its current AttemptCount, hint)` and its
`RateLimitParks` is incremented instead of `AttemptCount`. `HandlerExecution.RateLimitedUntilUtc`
and `SparkMessage.RateLimitedUntilUtc` say until when it waits. The message's `ExpiresAtUtc` still
applies: a park that would end after it dead-letters the message as `Expired`.

`RetryAfterException` and `NonRetryableException` are recognised through every wrapper: thrown synchronously or from
the task, as an inner exception at any depth, or inside an `AggregateException`. A `NonRetryableException` anywhere
wins. A `RetryAfterException` counts only when everything the handler threw carries one, and then the longest hint;
beside an ordinary failure it is an ordinary failure.

#### Retry budget

Each handler has one budget of `MaxAttempts` units, spent by genuine failures (1 each), reclaims
(1 each, for every unfinished handler) and rate-limit parks (`1 / RateLimitParksPerAttempt` each,
integer division). It is dead-lettered when

```
AttemptCount + ReclaimCount + RateLimitParks / RateLimitParksPerAttempt >= MaxAttempts
```

With the defaults (`MaxAttempts` 5, `RateLimitParksPerAttempt` 5): 5 errors, 25 parks, or a mix such
as 2 errors and 15 parks; 4 errors and 4 parks, or 24 parks, are not yet. The dead-letter reason is
`RateLimited` when parks made up most of the budget (`RateLimitParks / RateLimitParksPerAttempt >
AttemptCount + ReclaimCount`), otherwise `MaxAttempts`. `RateLimitParksPerAttempt` is set globally
(`Spark:Messaging:RateLimitParksPerAttempt`) or per queue
(`Spark:Messaging:Queues:{name}:RateLimitParksPerAttempt`).

#### How redelivery works

A subscription re-evaluates a document only when it is *written*, on every store — time passing does not re-run the subscription's filter, and the filter cannot evaluate time (on RavenDB a `NextAttemptAtUtc <= now()` where-clause silently never matches). So a background sweeper does the time evaluation: every `FallbackPollInterval` (default 30s) it finds messages whose `NextAttemptAtUtc` has passed and patches `WakeUp = true` onto them. That write both makes the message match the subscription query again and triggers the re-evaluation that delivers it. The worker clears `WakeUp` on pickup, so a message parked for another backoff round waits for the sweeper again.

`FallbackPollInterval` is therefore the redelivery granularity: a due message is picked up at most that long after its scheduled retry time (or delayed-broadcast due time).

### Non-Retryable Errors

If a recipient throws `NonRetryableException`, that handler is dead-lettered immediately without any retries:

```csharp
public async Task HandleAsync(MyMessage message, CancellationToken cancellationToken)
{
    var response = await httpClient.PostAsync(url, content, cancellationToken);

    if (response.StatusCode == HttpStatusCode.BadRequest)
        throw new NonRetryableException($"Request rejected: {response.StatusCode}");

    response.EnsureSuccessStatusCode();
}
```

Other handlers for the same message are unaffected -- they continue to execute normally.

### Queue Isolation

Messages in different queues cannot block each other. For example, a failing message in the `ValidateBuild` queue will not prevent messages in the `PersonEvents` queue from being processed.

### Failure handling

No exception in a handler, in the store or in messaging's own plumbing stops the host or leaves a queue silently dead.

- **The store fails under the lease.** An error while acquiring or renewing the messaging lease counts as "not
  acquired" or "not renewed": a standby stays on standby, and a leader tears its feeder and lanes down and competes
  again on the next round. Anything else that escapes a round of the lease loop is logged, messaging is torn down,
  and the loop goes round again after `StandbyPollInterval` (5 s).
- **A subscription ends while this host leads.** The manager watches the feeder (and, in `SubscriptionPerQueue` mode,
  every queue's worker). One that ends is logged as an error and replaced, alone, after 30 s; the lanes and the other
  queues keep running. When the third replacement in a row ends within 5 minutes too, the manager tears messaging down,
  releases the lease, and competes for it again, so another host can take over.
- **The store refuses a subscription at its first start**: a licence cap, a missing database, a filter the store
  cannot translate. That is wrong code or configuration, which no restart mends: messaging is torn down, the lease
  released, and the refusal stops the host, as it does for any `SparkSubscriptionWorker`. Any other error while
  creating the subscription is retried every 30 s for up to 5 minutes, after which the worker ends and is replaced.
- **A message fails outside its handlers** (in `SubscriptionPerQueue` mode). It is logged, its claim lapses into the
  sweeper's reclaim, and the next message of the batch still runs.
- **A handler ignores its cancellation token.** `HandlerTimeout` cancels the token. A handler still running 30 seconds
  later is abandoned: it is charged one attempt with `LastError` "did not honour its cancellation token", the message
  is parked, and the lane moves on. The abandoned run keeps its scope until it ends, its outcome is logged, and a
  retry of that handler waits, uncharged, until it has ended: two runs of one handler never overlap.

## Configuration

```csharp
spark.AddMessaging(options =>
{
    options.MaxAttempts = 5;                                  // Default: 5
    options.FallbackPollInterval = TimeSpan.FromSeconds(30);  // Redelivery sweep granularity. Default: 30s
    options.RetentionDays = 7;                                // Days before completed/dead-lettered messages expire
    options.BackoffDelays = new[]                              // Customizable retry delays
    {
        TimeSpan.FromSeconds(5),
        TimeSpan.FromSeconds(30),
        TimeSpan.FromMinutes(2),
        TimeSpan.FromMinutes(10),
        TimeSpan.FromHours(1),
    };
    options.HandlerTimeout = TimeSpan.FromMinutes(10);        // Cancels a hung handler (both subscription modes); one that ignores its token is abandoned 30 s later. A queue may set its own
});
```

### Per-queue options and throttling

`SparkMessagingOptions.Queues` holds a `SparkQueueOptions` per queue name, bound from
`Spark:Messaging:Queues:{name}`:

| Property | Meaning |
|---|---|
| `MaxPerInterval` + `Interval` | Start rate N per interval — one every `Interval / N` — with a burst of N for an idle queue (GCRA). A rate, not a hard window cap: a burst plus the steady rate can put ~2N starts in one sliding interval. For no burst, state the rate alone (`1` per `3s` rather than `20` per minute). 0 = unlimited. |
| `BatchSize` + `MinDelayBetweenBatches` | Start at most N back to back, then pause. A batch is a pacing window only; each message keeps its own status and retries. |
| `MaxConcurrency` | Messages of this queue handled at once (default 1 = FIFO). `SingleSubscription` mode only; warned about and ignored in `SubscriptionPerQueue` mode. |
| `MaxAttempts` | Attempts per handler for messages published to this queue. |
| `RateLimitParksPerAttempt` | Rate-limit parks (`RetryAfterException`) that cost one attempt on this queue (empty = the global value, 5). See *Retry budget*. |
| `Backoff` | Retry schedule for this queue (empty = the global `BackoffDelays`). |
| `HandlerTimeout` | How long one message of this queue may run its handlers before it is cancelled and parked (empty = the global `HandlerTimeout`, 10 min). Raise it for a queue whose handlers are legitimately long (a crawl batch) instead of raising it for every queue. Both subscription modes. |
| `Priority` | `Low`, `Normal` (default) or `High` (or `-1`/`0`/`1`): the order in which the single feeder serves queues, strictly, across the whole backlog — see *Priority lanes* below. Stamped on each message at publish. `SingleSubscription` mode only. |

`SparkMessagingOptions.FeederBatchSize` (default 256, `Spark:Messaging:FeederBatchSize`) is the
feeder's page: how many messages it reads from the sorted view per wake-up, and how many one
subscription batch may hold.

```json
"Spark": {
  "Messaging": {
    "Queues": {
      "mail-transactional": { "MaxPerInterval": 600, "Backoff": [ "00:00:30", "00:05:00", "00:30:00", "02:00:00" ] },
      "mail-bulk":          { "MaxPerInterval": 20, "Interval": "00:01:00", "BatchSize": 50, "MinDelayBetweenBatches": "00:05:00" }
    }
  }
}
```

**Configuration beats code for queue settings.** A queue declared in code (`AddMessaging(o =>
o.Queues["mail-bulk"] = …)`, or a library's own `Configure<SparkMessagingOptions>`) is a set of
defaults; `Spark:Messaging:Queues` is applied over it afterwards, property by property, from any
configuration source — appsettings, user secrets, or environment variables such as
`Spark__Messaging__Queues__mail-bulk__MaxPerInterval=20`. A configured `Backoff` replaces the code
schedule rather than being appended to it. Everything outside `Queues` keeps "code wins".

**How throttling works.** Admission runs at the top of `MessageProcessor.RunHandlersAsync`, shared by
both subscription modes — and, in `SingleSubscription` mode, once more in the feeder **before** the
claim, so a message its queue cannot start yet is deferred in the feeder's claim write and never
enters a lane (a message the feeder admitted keeps a due reservation, so the processor does not
charge it a second slot). It never waits inside a lane (a sleeping lane would block the bounded
channel, the one feeder, and every other queue). A message over budget is written back **once** —
`Pending`, no owner, `WakeUp = false`, `NextAttemptAtUtc` = its reserved slot, `AttemptCount`
restored — and the lane moves on; the sweeper wakes it at the slot and it starts without asking
again. Slots are reserved GCRA-style in memory (the leader lease means one process admits for every
queue), so each throttled message is deferred once, not once per poll. After a restart the
reservations are gone and a deferred message is deferred once more.

Accuracy: the long-run rate is exact; bursts are quantised by `FallbackPollInterval` (default 30 s),
because due messages are woken on the sweeper's tick. The measured figures are in the #460 PRD (§4.1,
S-M3).

**Pattern for mail:** `mail-transactional` generous (it carries password resets and confirmations,
which a user is waiting for — and give them `ExpiresAtUtc`), `mail-bulk` strict (it must never crowd
out the relay or trip a provider's rate limit). MailManager declares exactly that, with
`mail-transactional` at `High` priority and `mail-bulk` at `Low`.

### Priority lanes

Separate queues are separate lanes, so a slow bulk *handler* never delays a transactional one. But in
`SingleSubscription` mode every queue's documents reach the process through one subscription, in
commit order, and a feeder that follows that order must claim what is in front before it sees what is
behind: measured in S-M3 before M16 (#460 PRD §4.1), a transactional message published behind a 1,000-message bulk backlog waited up
to 5.8 s (9.4 s on a loaded machine), because each bulk message cost a load and a claim of its own and
then a second write when its lane deferred it.

The feeder therefore serves a **sorted page** on every wake-up (#460 M16b; M16's look-ahead window
before it could only reorder the 256 messages one batch held):

- **The subscription is the wake-up signal, not the order.** The one leader-elected `SparkMessaging`
  subscription is unchanged: same filter, no clock, never deleted or recreated, and still what makes
  feeding exclusive (`WaitForFree` on RavenDB, a lease on the other stores) and what claims are taken against.
- **Strict priority over the whole queue.** When a batch arrives, the feeder reads the top
  `FeederBatchSize` (default 256) claimable messages from the view `SparkMessages_ByState` (a static index on
  RavenDB, an SQL view on SQL Server and PostgreSQL), ordered **`Priority desc, Expedite desc, QueuedAtUtc asc`**,
  merges them with the batch, and claims the lot highest
  priority first: one load and one write per priority (claims and throttle deferrals together), then
  routing. A `High` message published behind any `Low` backlog is served on the next wake-up.
- **FIFO within a priority is assigned by the feeder** (#536 D40). `SparkMessage.QueuedAtUtc` is set on the
  messaging lease holder's clock, the one writer of every `QueuedAtUtc`, after every place already handed out: the
  batch in delivery order (commit order on every store), then what only the page holds. It is stored with the
  feeder's first write to the message (its claim or deferral, so no extra write). Never the publisher's clock.
  A retry, a reclaim or a throttle wake-up keeps the message's place. Ties (none measured) break by id. (It
  replaced RavenDB's `@last-modified`, #460 M16b, which no other store has.)
- **Nothing the view has not seen yet is skipped.** The page is read as the view stands, never
  waited for; on RavenDB a message that is not indexed yet is in the subscription batch and is served from there
  (measured index lag under a 1,000-message bulk load: tens of milliseconds, S-M7).
- **No starvation, and no aging needed.** Every message a batch delivers is served in that batch,
  whatever the page holds, and the subscription walks the queue in commit order. A `Low` message
  therefore waits at most for the subscription to reach it — its FIFO position — plus one page of
  higher-priority messages per batch pulled ahead of it. Strict priority can delay `Low`, never starve
  it; a test keeps several pages of `High` outstanding throughout and `Low` still completes.
- **Priority is stamped at publish.** `SparkMessage.Priority` is written from the queue's setting when
  the message is published (a view cannot read configuration), so a changed `Priority` applies to
  messages published after the change.
- **Why not a subscription per priority.** RavenDB's Community licence caps a database at 3 subscriptions, one of
  which Replication may already use.

Throttling is unchanged: a message its queue cannot start yet is deferred before its claim, and a
deferred message leaves the "pending now" set (and the page) until the sweeper wakes it at its slot.
What it still does not do: a lane filled to its capacity (512 claimed messages) by an **unthrottled**
slow low-priority queue back-pressures the feeder. Throttle bulk queues (MailManager's `mail-bulk` is).
The feeder needs the view, which `AddMessaging()` registers with the application's indexes (on SQL Server and
PostgreSQL, a view in the schema that `--spark-synchronize-model` writes). A batch whose page cannot be read fails, and the subscription delivers it again after the
retry delay. The measured figures are in the #460 PRD (§4.1, M16b).

`SubscriptionPerQueue` mode is unaffected: each queue has its own subscription, delivered one message
at a time, and nothing is shared to prioritise. The view is deployed in both modes; the retry sweeper reads it too.

### Expedited messages

`BroadcastOptions.Expedite` (stored as `SparkMessage.Expedite`) reorders work **within one queue**;
the queue's `Priority` above still ranks first. It is for rare, human-triggered messages only.

- **The lane takes its oldest expedited message before any normal one.** A lane holds its claimed ids
  in two FIFO queues that share the lane's capacity (512), so an expedited message the feeder routes
  behind normal ones still runs next.
- **The lane stays serial.** `MaxConcurrency` is unchanged: the flag reorders, it never runs two
  messages of a FIFO queue at once.
- **No starvation.** After 10 expedited messages in a row, one ready normal message goes next. With no
  normal message waiting, expedited ones keep going, and the first normal one to arrive goes next.
  The counter is per lane, shared by all of its pumps.
- **The feeder pulls it ahead too.** The feeder's page sorts `Priority desc, Expedite desc,
  QueuedAtUtc asc`, so an expedited message behind more than a page of its own queue's backlog is claimed
  on the next wake-up. No subscription is added.
- Persisted on every publish path (`BroadcastAsync`, `BroadcastOnceAsync`, `IMessageOutbox`), so a
  retry keeps it. Ignored in `SubscriptionPerQueue` mode.

### Inside a handler: `IMessageContext` and `IMessageProgress`

Both are scoped services a recipient can inject.

- `IMessageContext` — `MessageId` (stable across retries; use it as an idempotency key, a mail
  `Message-ID`, a VERP token), `QueueName`, `AttemptCount`, `ExpiresAtUtc`.
- `IMessageProgress` — `IsDoneAsync(step)` / `MarkDoneAsync(step)` for handlers that do several
  externally visible things, so a retry skips the ones that already happened. Progress lives in a
  sidecar document `{messageId}/progress/{handlerIndex}` (collection `SparkMessageProgresses`),
  appended by patch, never on the message itself, and gets the same `@expires` as its message when
  the message becomes terminal. Mark a step *after* its effect: a crash in between repeats that one
  step.

```csharp
public partial class SendCampaignRecipient : IRecipient<Campaign>
{
    [Inject] private readonly IMessageProgress progress;
    [Inject] private readonly ICampaignMailer mailer;   // your own sender

    public async Task HandleAsync(Campaign campaign, CancellationToken ct)
    {
        foreach (var address in campaign.Recipients)
        {
            if (await progress.IsDoneAsync(address, ct)) continue;
            await mailer.SendAsync(address, ct);
            await progress.MarkDoneAsync(address, ct);
        }
    }
}
```

### Dead-letter reasons

A dead-lettered message carries `DeadLetterReason`: `MaxAttempts` (a handler spent its retry budget,
mostly on failures or reclaims), `RateLimited` (it spent it mostly on rate-limit parks), `NonRetryable` (`NonRetryableException`, or an unusable message — type outside the
allow-list, unresolvable, empty or malformed payload, a coalescer's `Merge` that throws) or `Expired` (`ExpiresAtUtc` passed, or the next retry or
throttle slot would have fallen after it). The status stays `DeadLettered`; there is no new status.

## Document Model

Messages are stored as `SparkMessage` documents in the `SparkMessages` collection (a table on SQL Server and
PostgreSQL):

| Field | Type | Description |
|---|---|---|
| `Id` | `string` | Document ID (`SparkMessages/{guid}`) |
| `QueueName` | `string` | Queue this message belongs to |
| `MessageType` | `string` | Assembly-qualified CLR type name |
| `PayloadJson` | `string` | JSON-serialized message payload |
| `CreatedAtUtc` | `DateTime` | When the message was broadcast |
| `NextAttemptAtUtc` | `DateTime?` | Earliest retry time (`null` = immediate) |
| `AttemptCount` | `int` | Number of times picked up for processing |
| `MaxAttempts` | `int` | Maximum attempts per handler before dead-lettering |
| `Status` | `EMessageStatus` | `Pending`, `Processing`, `Completed`, `Failed`, `DeadLettered` |
| `CompletedAtUtc` | `DateTime?` | When the last handler completed |
| `Handlers` | `HandlerExecution[]` | Per-handler execution state (see below) |
| `WakeUp` | `bool` | Redelivery gate: set by the sweeper when the message is due, cleared by the worker on pickup |
| `LastWakeUpUtc` | `DateTime?` | When the sweeper last woke this message (informational) |
| `ExpiresAtUtc` | `DateTime?` | Publish-time deadline (`BroadcastOptions.ExpiresAtUtc`) |
| `DeadLetterReason` | `EDeadLetterReason?` | `MaxAttempts`, `NonRetryable`, `Expired` or `RateLimited`; set only with `DeadLettered` |
| `ReclaimCount` | `int` | Times the message was abandoned mid-handler and reclaimed; counts in every unfinished handler's budget |
| `Expedite` | `bool` | `BroadcastOptions.Expedite`: served before normal messages in its lane |
| `RateLimitedUntilUtc` | `DateTime?` | When the message's latest rate-limit park ends; null when not waiting for one |
| `ScrubPayloadOnTerminal` | `bool` | Clear `PayloadJson` once terminal |
| `Priority` | `int` | The queue's `SparkQueuePriority` at publish (`-1` Low, `0` Normal, `1` High); the single feeder's sort key |
| `QueuedAtUtc` | `DateTime?` | Its FIFO place within a priority: assigned by the feeder on the messaging lease holder's clock, stored with its first write |

One view covers the collection: `SparkMessages_ByState` (`SparkView`: a static index on RavenDB, an SQL view on
SQL Server and PostgreSQL). The single feeder reads its claimable-now messages, sorted
`Priority desc, Expedite desc, QueuedAtUtc asc`, and the retry sweeper its due and abandoned ones.

Each entry in the `Handlers` array tracks an individual recipient:

| Field | Type | Description |
|---|---|---|
| `HandlerType` | `string` | Assembly-qualified type name of the `IRecipient<T>` implementation |
| `Status` | `EHandlerStatus` | `Pending`, `Completed`, `Failed`, `DeadLettered` |
| `AttemptCount` | `int` | Genuine failures of this handler (a throw or a timeout) |
| `RateLimitParks` | `int` | Rate-limit parks (`RetryAfterException`); `RateLimitParksPerAttempt` of them cost one attempt |
| `RateLimitedUntilUtc` | `DateTime?` | When the current rate-limit park ends; null otherwise |
| `LastError` | `string?` | Exception message from last failure |
| `CompletedAtUtc` | `DateTime?` | When this handler completed successfully |
| `Checkpoint` | `string?` | Last checkpoint saved by `ICheckpointRecipient<T>` handlers |

Example document:

```json
{
  "QueueName": "CompanyEvents",
  "Status": "Failed",
  "AttemptCount": 2,
  "Handlers": [
    {
      "HandlerType": "DemoApp.Recipients.LogCompanyUpdated, DemoApp",
      "Status": "Completed",
      "AttemptCount": 1,
      "CompletedAtUtc": "2026-04-03T10:00:01Z"
    },
    {
      "HandlerType": "DemoApp.Recipients.NotifyEmployeesRecipient, DemoApp",
      "Status": "Failed",
      "AttemptCount": 2,
      "LastError": "HttpRequestException: 503 Service Unavailable",
      "Checkpoint": "37"
    }
  ]
}
```

In this example, `LogCompanyUpdated` completed on the first attempt and will not be re-executed. `NotifyEmployeesRecipient` failed twice and will resume from checkpoint `"37"` on the next retry.

You can query message status directly in the database (RavenDB Studio, or SQL) for observability. Completed and dead-lettered messages are automatically expired after `RetentionDays` (default 7) through the store's document expiration, which `UseSpark()` enables (the sweep runs every 36 h, RavenDB's Community licence floor, so a terminal message can linger that long; see `docs/guide-expiration.md`).

## API Reference

### Interfaces (`MintPlayer.Spark.Messaging.Abstractions`)

| Type | Description |
|------|-------------|
| `IMessageBus` | `BroadcastAsync<T>(message, BroadcastOptions)`; shorthands `BroadcastAsync<T>()`, `DelayBroadcastAsync<T>()`, `BroadcastOnceAsync<T>()` (default interface methods — a fake implements only the options overload) |
| `BroadcastOptions` | `DeduplicationKey`, `Delay`, `MaxAttempts`, `ExpiresAtUtc`, `Queue`, `ScrubPayloadOnTerminal`, `Expedite` |
| `IMessageContext` | The message the current handler runs for (`MessageId`, `QueueName`, `AttemptCount`, `ExpiresAtUtc`) |
| `IMessageProgress` | `IsDoneAsync(step)` / `MarkDoneAsync(step)` — per-handler progress sidecar |
| `IRecipient<TMessage>` | `HandleAsync(TMessage, CancellationToken)` |
| `ICheckpointRecipient<TMessage>` | Extends `IRecipient<T>` with `HandleAsync(TMessage, string checkpoint, CancellationToken)` for resume-from-checkpoint |
| `IMessageCheckpoint` | `SaveAsync(string)` -- saves progress during handler execution |
| `MessageQueueAttribute` | Assigns a message class to a named queue |
| `NonRetryableException` | Thrown by a recipient to dead-letter its handler immediately, with no retries |
| `RetryAfterException(TimeSpan delay, string? message = null, Exception? inner = null)` | Thrown by a rate-limited recipient: parks the handler for `max(backoff, delay)` and counts a rate-limit park, not an attempt |

### Extension Methods (`MintPlayer.Spark.Messaging`)

| Method | Description |
|--------|-------------|
| `spark.AddMessaging(Action<SparkMessagingOptions>?)` | Register messaging services and the `SparkMessages_ByState` view |

| Type (`MintPlayer.Spark.Messaging`) | Description |
|------|-------------|
| `IMessageOutbox` | `EnqueueAsync<T>(IAsyncDocumentSession, message, BroadcastOptions?)` — store in the caller's session; commits with it |

### Source-Generated

| Method | Description |
|--------|-------------|
| `spark.AddRecipients()` | Auto-registers all `IRecipient<T>` implementations in your project |

## Complete Example

See the DemoApp for a working example:

- `../apps/DemoApp.Library/Messages/` -- message definitions with `[MessageQueue]`
- `../apps/DemoApp/Recipients/LogPersonCreated.cs` -- simple `IRecipient<T>` handler
- `../apps/DemoApp/Recipients/LogPersonDeleted.cs` -- simple `IRecipient<T>` handler
- `../apps/DemoApp/Recipients/LogCompanyUpdated.cs` -- demonstrates per-handler retry isolation
- `../apps/DemoApp/Recipients/NotifyEmployeesRecipient.cs` -- `ICheckpointRecipient<T>` with batch progress tracking
- `../apps/DemoApp/Actions/PersonActions.cs` -- broadcasting messages from durable after-commit interceptors
- `../apps/DemoApp/Actions/CompanyActions.cs` -- broadcasting batch messages with employee IDs
- `../apps/DemoApp/Program.cs` -- service registration

## Requirements

- .NET 11
- A Spark store with subscriptions (`SparkStoreCapabilities.Subscriptions`): RavenDB 6.2+, SQL Server, PostgreSQL or
  the in-memory store. `AddMessaging()` refuses another at startup.
- `MintPlayer.Spark.SubscriptionWorker` (referenced automatically)

## License

MIT License
