# Messaging: no exception stops the host, kills a loop or loses a message: PRD

Issue: [#800](https://github.com/MintPlayer/MintPlayer.Spark/issues/800), "Messaging: one failed lease read stops the host
(unhandled exception in MessageSubscriptionManager)". Owner, 2026-12-08: "we need to make sure all messaging handlers are
immune to any type of exception".
- **The milestones, spikes and log** are in [`messaging_exception_immunity_plan.md`](messaging_exception_immunity_plan.md).
- **The messaging decisions this builds on** are in [`decisions_messaging_and_project_automation.md`](decisions_messaging_and_project_automation.md):
  A7 (the lease is liveness, not safety), A11 (claim before ack), P18 (reclaims count against `MaxAttempts`). None of
  them is reopened here.

Status (2026-12-08): **decided with the owner (D1–D16, §5); built, M1–M7, each red first and then green. §7 lists how
every finding was closed.**

## 1. Goal

No exception, whatever its type or source, may:
1. **stop the host** while it runs. .NET's default `BackgroundServiceExceptionBehavior` is `StopHost`, so an exception
   that escapes a hosted service's `ExecuteAsync` stops every app that uses Spark.Messaging;
2. **end a loop silently.** A feeder, pump or per-queue worker that ends while its host still looks healthy, and still
   holds the lease, stops a queue as surely as a crash, and nobody is told;
3. **lose a message or repeat it endlessly.** Every failure ends in a retry within the budget, or in a dead letter that
   records the error.

Four rules from the owner govern how (2026-12-08):
- **The (handler × message) pair is the unit of retry.** A failing pair is retried up to `MaxAttempts` times with the
  queue's increasing backoff, then dead-lettered. A failing pair never re-runs a pair of the same message that
  succeeded. One handler class can handle several message types; each (handler, message) pair keeps its own budget.
  This is the design already in the code (`HandlerExecution`, `RetryBudget`); this PRD makes every failure reach it.
- **Wrong code fails at startup.** A defect in code or configuration must stop the deploy at once, never surface
  minutes later in production. Only a transient fault is retried.
- **No health check and no deliberate stop.** A failure outside any message is retried with backoff and logged. The
  per-pair budget is the escalation for messages.
- **Cancellation works as expected.** `HandlerTimeout` frees the lane even when a handler ignores its token (D15).
  An `OperationCanceledException` on the stopping token still ends the loops; one that does not come from the stopping
  token, such as an HttpClient timeout, is an error like any other.

## 2. Findings

Three read-only passes at master `d742bb7c8` (2026-12-08) covered the background loops, the path a message takes
through `MessageProcessor`, and the test seams plus an inventory of every hosted service. Each finding below was then
checked by hand against the code. Paths are under `libs/messaging/MintPlayer.Spark.Messaging/Services/` unless shown.

### 2.1 What stops the host

| # | Site | What happens |
|---|---|---|
| F1 | `MessageSubscriptionManager.cs:101` `TryAcquireAsync`, `:125` `TryRenewAsync` | The issue itself. `MessagingLease.cs:74/114` read the lease with no catch, and the manager's loop has none either. Its only catch is `SafeDelayAsync`'s, for `OperationCanceledException`. One RavenDB 500 stops the host. |
| F2 | `MessageSubscriptionManager.cs:108` `StartMessagingAsync`, `:138` `StopMessagingAsync` | Also unguarded: an exception from `router.Start`, `DrainAsync` (`:238`) or `router.StopAsync` (`:255`) on the lease-lost branch escapes the loop too. Unlikely today, but nothing contains it. |
| F3 | `MessageSubscriptionManager.cs:61` `storeReadiness.WaitAsync` | It throws only when the relational schema step failed, and then the app's startup fails anyway (S5 confirms this). Not a messaging gap. |

### 2.2 What ends a loop silently

| # | Site | What happens |
|---|---|---|
| F4 | `MessageSubscriptionManager.cs:150–152` | The feeder is a `SparkSubscriptionWorker` (`MessageFeeder.cs:24`), but not a hosted service: the manager calls its `StartAsync` itself. `StartAsync` returns at the feeder's first `await`, so `feederTask` completes at once, and nobody ever looks at the feeder's `ExecuteTask` again. The same goes for each per-queue worker (`:165`). |
| F5 | `SparkSubscriptionWorker.cs:86` (`libs/subscription_worker/...Abstractions/`) | `EnsureAsync` runs outside the worker's catch, "on purpose: a definition the store refuses fails startup". A 500 or a timeout there faults the feeder's `ExecuteTask`. By F4 nobody sees it: **the manager goes on renewing the lease, so no standby takes over, and no message is fed until the host restarts.** |
| F6 | `SparkSubscriptionWorker.cs` `RunAsync` catch | A batch that keeps failing is retried every `RetryDelay` until `MaxDownTime`. It then becomes `SparkSubscriptionException`, which is logged, and the worker returns: the same dead feeder as F5. A store error in `MessageFeeder.FeedGroupAsync`'s claim save (`MessageFeeder.cs:273`) is such a failure. |
| F7 | `LegacySubscriptionCleanup.cs:39` | The prefix `SparkMessaging-` is exactly the name per-queue mode gives its live subscriptions (`MessageSubscriptionWorker.cs:33`). The cleanup runs on every host start, standbys included, whatever the mode. In `SubscriptionPerQueue` mode, a standby that restarts deletes the leader's live subscriptions; the leader's workers get "subscription does not exist", which is non-recoverable, and its queues die (F6). |
| F8 | `MessageSubscriptionWorker.cs:89–123` | The per-queue worker runs its messages inline, with no catch per message. One failure outside the processor's own catch aborts the batch. The batch is retried, but the failed message is already `Processing`, so it is skipped (`:98`) and waits for its claim to lapse; repeated failures end in F6. The single-subscription pump has that catch (`MessageQueueRouter.cs:153`). |

### 2.3 What loses or endlessly repeats a message

| # | Site | What happens |
|---|---|---|
| F9 | `MessageProcessor.cs:207`, `:260` | The handlers are resolved outside the per-handler `try` (`:275`). A recipient whose constructor throws, or whose dependency cannot be built, reaches the outer catch (`:392`). And `:260` resolves **every** recipient of the message type to pick one, so one broken recipient also stops its healthy siblings on the same message. |
| F10 | `MessageProcessor.cs:392–407`, with `MessageClaims.cs:52` | The outer catch parks the message with a backoff and charges nobody. Nothing compares the message's own `AttemptCount` with `MaxAttempts` (only `ReclaimCount` is compared, P18, `:796`), so an error outside the handlers repeats for ever. The README promises the opposite ("After the maximum number of attempts … the handler is dead-lettered", `README.md:361`). Seen with: a malformed payload (`:175`; pinned as a park by `MessageProcessorTests.cs:216`, with no documented reason), a coalescer whose `Merge` throws (`:515`), F9, and a failed save. |
| F11 | `MessageProcessor.cs:302` | The save that records `Completed` sits inside the handler's `try`. When that save fails, the catch at `:358` charges the handler a failure, and the handler, which succeeded, runs again. |
| F12 | `MessageProcessor.cs:63`, `:417–424`, `MessageFeeder.cs:273–295` | When the store is down while the message is loaded, the park is saved, or the feeder's claims are routed, the message stays `Processing` until its claim lapses. The sweeper then reclaims it and P18 bounds the reclaims. **This is the designed backstop (A11, C7), and it holds.** |
| F13 | `libs/notifications/.../Messaging/WebPushDelivery.cs:87` | The push service's "retry later" is thrown as an `HttpRequestException`. The `Retry-After` hint is ignored, and a whole attempt is charged instead of a park (`RetryAfterException`). |
| F18 | `MessageProcessor.cs`, the message's scope (found by the coverage tests, 2026-12-08) | The scope was disposed synchronously in the handlers' `finally`. A scoped service whose `Dispose` throws, or one that implements only `IAsyncDisposable` (a synchronous `Dispose` throws for it), replaced the outcome with that exception: every message of its recipient was parked as a store failure, its handler having run, and a stop's immediate park became a backoff park. Closed: an async scope, disposed by `DisposeScopeAsync`, which logs a failure. DI stops at the first service that fails, so those created before it stay undisposed: that is DI's, and not the message's. |

### 2.4 Safe, checked

- **The sweeper:** `MessageRetrySweeper` guards its whole loop body.
- **Claim renewal:** `ClaimedExecution` catches everything around renewal (`:84`), and the single-subscription pump catches each message (`MessageQueueRouter.cs:153`).
- **The handlers' own exceptions:** ordinary exceptions, `NonRetryableException`, `RetryAfterException`, a faulted task, and a cancellation that is not from the stopping token are each charged correctly (`MessageProcessor.cs:306–380`).
- **Messages the processor cannot use:** a type that is not allow-listed, a type that does not resolve, a null payload, and a handler missing from DI are dead-lettered.
- **The other libraries' handlers:** the mail handlers, `NotificationFanOut`, `WebhookDeliveryHandler` and `WebhookFanOut` throw the right types.
- **The rest of the inventory:** every other `BackgroundService` in `libs/` guards its loop. These are `SparkCronScheduler`, `DashboardSampler`, `DeferredFileScanService`, `FilesReconcileService`, `UploadSessionSweeper`, the two OIDC services, `SmeeBackgroundService` and `WebSocketDevClientService`. `DashboardNotifier`'s loop is in memory only.
- **Host options:** nothing in the repository sets `HostOptions.BackgroundServiceExceptionBehavior`.

### 2.5 Not an exception, but the same symptom

| # | Site | What happens |
|---|---|---|
| F14 | `ClaimedExecution.cs:40` | A handler that ignores its token holds its lane for ever. The handler is awaited with no limit of its own: `HandlerTimeout` (10 min) only cancels the token, the claim is renewed meanwhile, and the queue behind it stops. One Error is logged at the timeout, and nothing after. |
| F15 | `SparkSubscriptionWorker.cs:85–86`, `RavenSparkSubscriptions.cs:31–49` | `EnsureAsync` cannot tell wrong code from a transient fault. Every error stops the host, which is right for a refused definition and wrong for a 500. RavenDB already wraps its refusals (licence, missing database, rights) in `SparkSubscriptionException`, but translates the filter before that `try`, so an untranslatable filter escapes raw. |
| F16 | DI validation | Recipients are ordinary Scoped registrations, so `ValidateOnBuild` checks their whole dependency graphs, but only in Development. The E2E hosts (`E2E*` environments, `SparkAppTestHost.cs:960`) and production never validate. |
| F17 | `MessageTypeAllowList.cs` (found by S2, 2026-12-08) | The allow-list took a handler type as `ImplementationType ?? ImplementationInstance?.GetType() ?? KeyedImplementationType`. For a factory registration (`AddScoped<IRecipient<T>>(sp => …)`) the last one throws, because the descriptor is not keyed. The allow-list's constructor then threw on every resolution, and every message of every queue was parked before any handler ran, for ever and uncharged. M4's factory case showed it: with a factory registration beside a type registration, neither recipient ran. Fixed in M4 by the registry's `HandlerTypeOf`, which both now use. |

## 3. Design (decided with the owner, 2026-12-08)

Claude proposed D1–D12 from §2's evidence; the owner's review the same day changed D4, D6 and D8, replaced D12's
scope, and added D13–D15. Each decision names the alternative it beat in §4.

- **D1. Scope: everything that runs a message.** That covers:
  - the manager, the feeder, the pumps and the per-queue workers;
  - `MessageProcessor`, including a handler that ignores its token (D15);
  - the message handlers the libraries ship (mail, notifications, Apps);
  - `EnsureAsync` in the public `SparkSubscriptionWorker` base class (D13).

  Every other hosted service in `libs/` already guards its loop (§2.4).
- **D2. A store error on the lease is an answer, not a crash (F1).** `MessagingLeaseManager.TryAcquireAsync` and
  `TryRenewAsync` catch every exception except a cancellation of their own token. They log a warning and return
  `false`.
  - **Renewing:** `false` means "not renewed". The manager tears the feeder and pumps down, as after an eviction, and
    acquires again on the next round.
  - **Acquiring:** `false` means "not acquired". The host stays on standby.

  The catch goes in the lease manager, not in the loop. "Did I get the lease?" then has one answer, as `ReleaseAsync`
  already has, and the loop needs no new branch.
- **D3. The manager's loop survives anything (F2).** Each round of the lease loop runs inside one catch-all:
  - acquire or renew, start or stop;
  - on an unexpected exception: log an error, tear down if leading (the eviction path), wait `StandbyPollInterval`,
    and go round again;
  - `ExecuteAsync` ends only on the stopping token, or by D13's refusal at the feeder's first start.

  This is the last line, under D2 and D4. It is not a substitute for them.
- **D4. The manager supervises what it starts (F4–F6).** While leading, the manager watches the `ExecuteTask` of the
  feeder and of each per-queue worker.
  1. **Replace in place.** When one ends while the host is not stopping, the manager logs an Error with the cause and,
     after `RetryDelay` (30 s), starts a replacement for just that one. The pumps and the other queues keep running.
  2. **Escalate after three failed restarts in a row**, that is when the third replacement in a row ends too (the
     fourth ending). The manager then tears down completely and releases the lease, as after an eviction. It waits two
     `StandbyPollInterval`s before the next round competes again (M2): acquiring at once would win the lease straight
     back, and a standby polls only every `StandbyPollInterval`.
  3. **Reset the count** once a replacement has stayed up for `MaxDownTime` (5 min). An idle queue may never see a
     batch, so a processed batch can't be the test.
  4. **Noticed at once (M2).** While leading, the manager waits for the renewal, a supervised worker's end or a
     replacement falling due, whichever comes first. An ending is not left until the next renewal.

  The escalation exists because on RavenDB a subscription runs over its own TCP connection, while the lease goes over
  HTTP. A fault on this host can break the first and not the second, and then another host does better. The full
  teardown also resets the in-process state (router, lanes). In a single container, the same host acquires again with
  a clean slate.
- **D5. The per-queue worker catches each message, like the pump (F8).** A failure in the claim or renewal plumbing
  is logged and leaves the claim to the sweeper (F12). The next message of the batch still runs.
  - **Only once the claim is saved (M3).** A failure while loading or claiming the message still fails the batch, as
    before. The claim is not known to be saved then, and a message still `Pending` is delivered again only if the
    batch fails. Caught and skipped, it would stay `Pending` with nothing left to deliver it.
- **D6. Each recipient is built when its pair runs, from its own registration (F9).** The owner's snippet, with three
  refinements:
  - **Built from the registration:** the processor finds the `ServiceDescriptor` for the stored `HandlerType` through
    the registry, which already scans the descriptors. An implementation type is built with
    `ActivatorUtilities.CreateInstance` against the **message scope's** provider, so scoped dependencies (the session)
    come from that scope. A factory is invoked; an instance registration (tests) is used as it is.
  - **Inside the pair's `try`:** a constructor that throws is that pair's failure. It is charged to the pair's budget,
    dead-lettered at `MaxAttempts` with the error, and its siblings still run. It is never dropped: a recipient missing
    from the list would never run, never be charged, and the message would roll up as `Completed`.
  - **Built only when its pair runs:** a `Completed` or `DeadLettered` pair is skipped before it is built. The
    processor disposes what it built; DI does not track an `ActivatorUtilities` instance.
  - **The handler list** (first pickup, `MessageProcessor.cs:205–215`) is filled from the registered implementation
    types, and builds nothing.

  Recipients stay Scoped registrations everywhere, and no registration site changes. Each recipient is built once per
  message scope, as today.

  **As built (M4, S2):**
  - `MessageRecipientRegistry.RegistrationsFor(messageType)` lists the registrations `GetServices` resolves, in order;
    keyed ones are left out, as `GetServices` leaves them out. A pair is stored under `HandlerTypeOf(descriptor)`: the
    implementation type, the instance's type, or the type a factory declares. For `AddScoped<IRecipient<T>>(sp => …)`
    that is `IRecipient<T>` itself, and the pair step finds the factory by it. The allow-list uses the same rule (F17).
  - **Constructors:** every recipient in `libs/` and `apps/` has one public constructor (the `[Inject]` generator's),
    so `ActivatorUtilities` picks the one DI would.
  - **Singletons:** a recipient registered as a singleton is resolved through DI (`GetServices`, at its position), so
    it is built once and kept, as before. No Spark registration makes one.
  - **Disposal:** what the processor builds (a type through `ActivatorUtilities`, or a factory it calls) it disposes
    after the pair, `IAsyncDisposable` first. An instance registration is never disposed. A failing dispose is logged and
    changes no outcome.
  - **Two factories that declare one type (found in M7):** both pairs are stored as `IRecipient<T>`, and the pair step
    took the first registration of that type for both, so the first ran twice and the second never. Before M4 the pair
    was named after the built instance's runtime type, so this is M4's regression, fixed in the same pull request: the
    k-th pair of a type is the k-th registration of that type. Such factories are told apart by their order, which the
    README asks to keep stable between deployments.
- **D7. Recording an outcome is not part of the handler's `try` (F11).** The handler's `try` covers the call to the
  handler only. A save that fails afterwards is store work (D8): the park, saved with `CancellationToken.None`, also
  stores the `Completed` status the session already holds, if the store has recovered. If it has not, F12's reclaim
  runs the pair again: at least once, as before, but never charged as the pair's failure.
- **D8. Failures are classified by the step they happen in, not by exception type (F10).** Exception types can't make
  this split: RavenDB reported #800's 500 as an `InvalidOperationException`, the same type a bug in Spark's own code
  throws. The processor knows which step it is in, so each step gets its own catch:
  - **Reading the message:** the allow-list, the type, the payload, and a coalescer's `Merge`. A failure here is a
    defect in the message: the same stored text fails the same way every time. It is dead-lettered at once
    (`NonRetryable`), with the error, as a null payload already is (`:176`). This reverses
    `A_malformed_payload_parks_the_message_for_a_retry`, which pinned what the code did with no documented reason.
  - **Running one pair:** building its recipient (D6), then `HandleAsync`. A failure here is the pair's, charged to its
    budget, exactly as today.
  - **Store work:** the load, admission, and the outcome saves. A failure here is infrastructure, not the message's or
    the pair's. The message is parked uncharged, with the queue's backoff. When the store cannot even record the park,
    the claim lapses into P18's reclaim, the designed backstop.

  There is no message-level failure counter. The pair's own `AttemptCount` stays the only one, and `RetryBudget` the
  only judge.
- **D9. The legacy cleanup runs only in `SingleSubscription` mode (F7).** In per-queue mode, the names it would delete
  are the live ones.
- **D10. Web Push's "retry later" is a `RetryAfterException` with the push service's `Retry-After` (F13).** A response
  with no hint keeps the queue's backoff.
- **D11. Accepted, not changed: stranded until the claim lapses (F12).** When the store itself is down, nothing can
  record anything. The claim, the sweeper's reclaim and P18 are the designed backstop. This PRD makes sure every
  other failure ends in a recorded park or dead letter instead of relying on that backstop.
- **D12. Inside the pair step, the handler's own exception is recognised through every wrapper.** `Unwrap`,
  `IsNonRetryable` and `AsRetryAfter` look one level deep today: through a `TargetInvocationException`, or at an
  exception's `InnerException`, which for an `AggregateException` is only its first (`MessageProcessor.cs:835–853`).
  S4 writes the full table as a theory test (nesting, mixed inner exceptions, a cancellation that is not the stopping
  token's) and fixes whatever does not match it.

  **As built (S4, M6):** one helper, `HandlerExceptions`, reads what the handler threw: reflection's wrapper removed and
  every `AggregateException` opened, each exception then followed through its inner exceptions.
  - A `NonRetryableException` anywhere wins, because a retry runs into it again.
  - A `RetryAfterException` is "come back later" only when every exception the handler threw carries one; then the
    longest hint counts. Beside an ordinary failure it is an ordinary failure, charged.
  - A cancellation anywhere is a cancellation. Which token was cancelled decides its meaning, and the processor asks
    that itself: the stopping token's is an uncharged shutdown, `HandlerTimeout`'s is the pair running out of time
    (charged, D15), and neither (the handler's own, an HTTP client's timeout) is an ordinary failure.
  - The table (`HandlerExceptionClassificationTests`, 32 rows and an unwrap fact) had 11 rows and the fact red against
    today's helpers: everything nested two deep, every mixed aggregate, two hints, and a cancellation aggregated or
    wrapped.
- **D13. `EnsureAsync`: the providers classify, the base class acts (F15).**
  - **Refused:** a `SparkSubscriptionException` from `EnsureAsync` means wrong code or configuration: an untranslatable
    filter, the licence limit, a missing database, no rights. It fails startup at once, as the base class documents
    today. Messaging's feeder does the same on its first start: the manager lets it stop the host, instead of entering
    D4's restart loop.
  - **Transient:** any other exception is retried every `RetryDelay` until `MaxDownTime`, then takes the existing
    non-recoverable path: an Error, `OnNonRecoverableErrorAsync`, and the worker ends without stopping the host. For
    messaging, D4 then restarts it.
  - **RavenDB's translation** of the filter moves inside the classification, so an untranslatable filter is a refusal.
  - **Guard:** a conformance test per provider. An untranslatable filter and a missing database must each produce
    `SparkSubscriptionException` from `EnsureAsync`. On the relational and in-memory stores `EnsureAsync` only
    registers the name, and the filter runs in process per document, so a bad filter there surfaces in `RunAsync`.
  - `SparkSubscriptionException` from `RunAsync` keeps its other meanings ("kept failing for longer than
    `MaxDownTime`", "was deleted"): there it is not a refusal, and D4 handles it.

  **As built (M6):**
  - **What RavenDB cannot translate** (measured with a probe of nine filters): the client refuses an instance method
    it does not know, such as `Normalize` or `GetHashCode`, with `NotSupportedException`. A static method, a captured
    delegate, a `new` or a type test it turns into JavaScript the server accepts, and that fails only when a document
    runs through it. Such a filter surfaces in `RunAsync` on RavenDB too, like on the cursor stores: retried until
    `MaxDownTime`, then the non-recoverable path. Only what the client refuses is a refusal from `EnsureAsync`.
  - **Missing database:** RavenDB's conformance test points a store at a database that does not exist. The cursor
    providers have none to miss: in memory there is no database, and a missing relational database fails `UseSpark`'s
    schema step before any subscription starts (S5). Their test skips.
  - **An exception out of `RunAsync`** that is not a `SparkSubscriptionException` is unexpected, because the providers
    retry what they can inside it. The base class now ends the worker on it through the non-recoverable path, instead
    of letting it out of `ExecuteAsync`, where it stopped the host. During a stop, whatever the run throws is the
    teardown and is not logged as an error.
  - **The manager's first start:** a refusal that comes before the worker's first await, `StartAsync` throws itself
    (`StartFirstAsync`); one that comes later, supervision finds in the ended worker's fault. Either way the manager tears
    messaging down, releases the lease, and rethrows the store's own `SparkSubscriptionException`. A replacement that is
    refused keeps D4's path.
- **D14. No messaging startup check for recipients (F16).** Recipients are ordinary Scoped registrations with an
  implementation type, so DI's `ValidateOnBuild` already checks each one's whole dependency graph on every local
  `dotnet run` in Development, where a missing service fails the start. **Caveat:** the E2E hosts and production never
  validate. A change that only CI ever starts can still ship a recipient with a missing dependency; D6 then charges
  that pair at runtime and dead-letters it with the error.
- **D15. `HandlerTimeout` frees the lane even when the handler ignores its token (F14).**
  - **Grace:** after `HandlerTimeout` cancels the token, the processor waits a grace period (30 s, an internal
    constant like `PumpStopTimeout`).
  - **Abandon:** a handler still running after that is abandoned. The pair is charged one attempt with `LastError`
    "did not honour its cancellation token", the message is parked, and the lane moves on.
  - **Where:** at the pair's invocation inside `MessageProcessor`, not around the whole `ProcessAsync`, so the
    processor records the charge with its own session while the abandoned task still holds the message's scope.
  - **No two runs at once:** an in-process registry of abandoned runs stops a retry of that pair from starting while
    its earlier run is alive. The retry is deferred, uncharged, until the earlier run ends.
  - **Observed:** the abandoned task's eventual outcome is logged, never left unobserved.
- **D16. A message made obsolete by a newer one: coalesce keys, no new mechanism** (owner, 2026-12-08).
  - **The case:** a pair that sets state, such as a property, keeps failing, and meanwhile a newer message sets the
    same state to another value.
  - **Not self-healing:** a failing message does not hold its queue
    (`A_message_that_keeps_failing_does_not_block_the_rest_of_its_queue`), so the newer one runs first. If the older
    pair keeps failing until it is dead-lettered, the newer value stands. If its fault was transient, a later retry
    writes the **old** value over the newer one, with no error anywhere.
  - **The tool exists:** a message published with `BroadcastOptions.CoalesceKey`, whose type has an
    `IMessageCoalescer<T>`, merges every open message of its key into itself, parked `Failed` ones included, and
    marks them `Superseded` (#766 D7, `MessageProcessor.cs:477–577`). For "set a value", `Merge(older, newer) => newer`.
  - **This issue adds guidance only:** the README says that a message which sets state must carry a coalesce key
    (M7). Per-pair obsoleting is not built: too complicated for what the coalesce key already gives.

## 4. Rejected

| Rejected | Why |
|---|---|
| **Setting `BackgroundServiceExceptionBehavior.Ignore` from `AddSparkMessaging`** | A library must not change the whole host's policy for the app's own services. And `Ignore` turns a crash into a dead loop in a host that looks healthy (F5), which is worse than a crash: a restart policy at least notices a crash. |
| **A `messaging` health check, or stopping the host after a sustained failure** | Owner: the per-pair retry design is the escalation for messages, and a failure outside any message is retried and logged. Stopping would also restart every replica at once during a store outage, each paying its startup migrations, and fix nothing. |
| **A message-level `FailureCount` beside the pair's (D8's first draft)** | Owner: the pair is the unit. A second counter would charge pairs for failures that were not theirs. |
| **Charging every unfinished pair for a failure outside the handlers** | An intermittent store fault longer than the backoff ladder (about 13 minutes to the fifth attempt) would dead-letter pairs whose handlers never failed. Store work is parked uncharged instead (D8). |
| **Classifying by exception type** | RavenDB reported #800's 500 as `InvalidOperationException`, the same type a bug in Spark's own code throws. The step is reliable; the type is not (D8, D13). |
| **A keyed twin registration per recipient (D6)** | It needs a second line at every registration site, downstream apps included, and a change in the Dotnet.Tools `[Register]` generator, another repository, plus a fallback anyway. |
| **Releasing the lease at the first feeder death (D4's first draft), or never releasing** | Releasing at once drains and restarts every queue to replace one worker. Never releasing keeps the lease on a host whose subscription connection is broken while its HTTP works. D4 replaces in place, then escalates. |
| **Treating every error at the first `EnsureAsync` as fatal** | A 500 during a deploy would fail the deploy: #800's bug class, moved to deploy time (D13). |
| **A messaging startup check for recipient dependencies** | DI's `ValidateOnBuild` already checks the recipients' whole graphs in Development; a messaging check would duplicate it, shallowly (D14). |
| **Restarting the feeder in place for ever without escalation** | See D4: the RavenDB TCP/HTTP split means another host can do better. |

## 5. Owner decisions (2026-12-08)

The review, one question at a time; each answer is now part of §3.

| # | Question | Answer |
|---|---|---|
| 1 | What should a failure that doesn't go away lead to? | The design already decided: the (handler × message) pair is retried `MaxAttempts` times with increasing backoff, then dead-lettered; a failing pair never re-runs one that succeeded. No health check, no deliberate stop. |
| 2 | How to count a failure outside any pair? | Classify (B), and make the split reliable: by step, not exception type (D8). Claude chose; the owner asked for a proper distinction between failures inside a handler and failures to read the message. |
| 3 | How to build one recipient without its siblings? | Recipients stay Scoped. The owner's snippet (build each type with `ActivatorUtilities`), refined: charge instead of drop, the scope's provider, build per pair and dispose (D6). |
| 4 | The feeder or a worker ends while leading? | "The most robust option": replace in place, escalate to a release after three failed restarts (D4). |
| 5 | `EnsureAsync` in the base class (was Q1)? | Wrong code must fail at startup, not ten minutes after deploy. Claude chose: the providers classify refusals, the base class acts (D13). |
| 6 | A startup check for recipient dependencies? | No: DI's validation already covers them (D14). |
| 7 | A handler that ignores its token (was Q2)? | Resolve it in this issue: the cancellation must work as expected (D15). |

## 6. Tests

Red first, per milestone (plan §3). Every new class derives from the store-neutral `MessagingTestDriver`, so it runs on
every store (`SparkDatabase=Any`, inherited).

| Milestone | Red test | Red today because |
|---|---|---|
| M1 (D2, D3) | `MessagingLeaseFaultTests`, two cases: one lease read fails while **acquiring**, and one while **renewing** | The lease loop's `ExecuteTask` faults with the injected `InvalidOperationException` (red on 2026-12-08). The renewal case also asserts that a message published after the recovery is handled. |
| M2 (D4) | `MessagingFeederSupervisionTests`: `ISparkSubscriptions.EnsureAsync` fails once with a transient error, in both modes; and three times in a row | The manager stays leader with a dead feeder, and the message is never handled. |
| M3 (D5, D9) | A per-queue worker's plumbing failure on one message; the legacy cleanup in per-queue mode | The batch aborts; the live subscriptions are deleted. |
| M4 (D6, D7, D8) | `MessageProcessorFaultTests`: a recipient whose constructor throws, beside a healthy one; a failed `Completed` save; a malformed payload; a coalescer whose `Merge` throws; a store error in an outcome save | The healthy sibling never runs; the pair runs twice; the payload and the merge are parked for ever; the store error is charged to the pair. |
| M5 (D15) | A handler that ignores its token, with a short `HandlerTimeout`: the next message on the same queue is handled, the pair is charged, and it is not started again while its abandoned run is alive | The lane is held for ever, so the next message never runs. |
| M6 (D10, D12, D13) | The provider conformance for `EnsureAsync`; the base class retrying a transient `EnsureAsync` error; `WebPushDelivery` "retry later" with `Retry-After`; the classification theory | A transient error stops the worker's host; RavenDB's untranslatable filter escapes raw; `HttpRequestException` is charged; the table's mismatches. |

Plus, from M7: `MessageProcessorFaultTests.Two_factory_registrations_that_declare_the_same_type_each_run_once`, for M4's
regression (D6, "As built").

## 7. Closed gaps

| Finding | Closed by | Guarded by |
|---|---|---|
| F1, a store error on the lease stops the host | D2, M1 | `MessagingLeaseFaultTests` |
| F2, the lease loop unguarded | D3, M1 | `MessagingLeaseFaultTests` |
| F3, a failed schema step | Not a messaging gap: `UseSpark` fails startup first (S5) | — |
| F4, F5, F6, a feeder that ends keeps the lease | D4, M2; D13, M6 (a transient `EnsureAsync` error no longer faults it) | `MessagingFeederSupervisionTests`, `SparkSubscriptionWorkerFailureTests` |
| F7, the legacy cleanup deletes live per-queue subscriptions | D9, M3 | `MessagingPerQueueFaultTests` |
| F8, the per-queue worker aborts its batch | D5, M3 | `MessagingPerQueueFaultTests` |
| F9, a recipient that cannot be built fails the message | D6, M4 | `MessageProcessorFaultTests` |
| F10, a failure outside the handlers repeats for ever | D8, M4 | `MessageProcessorFaultTests` |
| F11, a failed `Completed` save charges the handler | D7, M4 | `MessageProcessorFaultTests` |
| F12, stranded until the claim lapses | Accepted (D11): the claim, the reclaim and P18 are the backstop | — |
| F13, Web Push ignores `Retry-After` | D10, M6 | `WebPushDeliveryRetryTests` |
| F14, a handler that ignores its token holds its lane | D15, M5 | `MessageHandlerTimeoutTests` |
| F15, `EnsureAsync` cannot tell wrong code from a fault | D13, M6 | `SparkSubscriptionWorkerFailureTests`, the refusal theory in `MessagingFeederSupervisionTests`, the `EnsureAsync_` conformance tests |
| F16, recipients unvalidated outside Development | No change (D14): `ValidateOnBuild` in Development; D6 charges the pair elsewhere | — |
| F17, a factory registration fails every message | M4 (`HandlerTypeOf`) | `MessageProcessorFaultTests` |
| D12, handler exceptions read one level deep | M6 (`HandlerExceptions`) | `HandlerExceptionClassificationTests` |
| F18, a scoped service that fails to dispose, or disposes only asynchronously, fails every message | M8 (`DisposeScopeAsync`) | `MessageProcessorFaultTests`, `MessageHandlerTimeoutTests` |
