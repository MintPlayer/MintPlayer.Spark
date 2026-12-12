# Messaging: no exception stops the host, kills a loop or loses a message: plan

Issue [#800](https://github.com/MintPlayer/MintPlayer.Spark/issues/800). Branch `fix/800-messaging-exceptions`. The
findings and decisions are in [`messaging_exception_immunity_PRD.md`](messaging_exception_immunity_PRD.md).

## 1. Status (2026-12-08)

**Decided with the owner (PRD D1–D16, §5). All spikes answered; M1–M7 done (green); the pull request is #807 (closes
#800), ready, not queued without the owner's word. M8 (its coverage gaps, F18) is in progress.**

**Resume here:**
- **Branch:** `fix/800-messaging-exceptions`, from master `d742bb7c8`. Rebase it when master moves on; never merge
  master into it.
- **One pull request** for the whole issue, M1–M7. It opens when M7 is done; CI is the sweep.
- **Running one class locally** (no sweeps): `SPARK_TEST_DATABASE=InMemory dotnet test tests/MintPlayer.Spark.Tests
  --filter "FullyQualifiedName~<Class>"`. With `SPARK_TEST_DATABASE=RavenDB`, add
  `RAVENDB_LICENSE='C:\Repos\MintPlayer.Spark\.secrets\raven-license.log'`.

## 2. Spikes

Each spike answers one question before the milestone that needs it, and its answer goes into the log (§4) and the PRD.
None ships code of its own; a spike's test becomes the milestone's red test where one fits.

- **S1. The dead feeder, reproduced (D4, before M2).** An `ISparkSubscriptions` decorator fails `EnsureAsync` once,
  with a transient error. Record `IsLeader`, the feeder's `ExecuteTask` status, and whether a published message is ever
  handled. Expected today: leader, faulted, never. **Output:** M2's red test.
- **S2. `ActivatorUtilities` against DI (D6, before M4).**
  - **Constructors:** for every recipient in `libs/` and `apps/`, does `ActivatorUtilities.CreateInstance` pick the
    same constructor DI would? The `[Inject]` generator writes one public constructor, so it should.
  - **Disposal:** a recipient that is `IAsyncDisposable`, `IDisposable` or both is disposed once, by the processor.
  - **Registry:** the descriptor for a stored `HandlerType` is found by implementation type, with a factory
    registration's type known only once it runs.
  - **Output:** the lookup rule, and a test for each registration kind (type, factory, instance).
- **S3. A store-neutral fault seam for sessions (D5, D7, D8, before M3).**
  - **Goal:** the cheapest way to make the Nth `SaveChangesAsync`, or one `LoadAsync`, of one session fail on every
    store.
  - **Candidates:** a decorator over `ISparkStore` that wraps `OpenSession()`; or a `DispatchProxy` over
    `ISparkSession`, which is a large interface; or an existing hook. `UnansweredOnce` (`SparkStoreLockTests.cs:130`)
    and `UnreachableAtomicValues` (`SparkCronSchedulerTests.cs:34`) cover atomic values only.
  - **Output:** a shared test helper in `tests/MintPlayer.Spark.Tests/Messaging/` (not a private copy per class).
- **S4. The exception classification table (D12, before M6). Answered** (§4, 2026-12-08).
  - **Inputs:** `TargetInvocationException` around each exception type, an `AggregateException` holding one inner
    exception, holding several mixed ones, and nested inside another, and an `OperationCanceledException` from the
    timeout token versus the stopping token.
  - **For each input:** what `Unwrap`, `IsNonRetryable` and `AsRetryAfter` answer today, and what they should answer.
  - **Output:** a theory test, with its mismatches marked red.
- **S5. A failed schema step (F3; short, any time).**
  - **Question:** when the relational schema step fails, does `UseSpark` fail the app's startup before
    `storeReadiness.WaitAsync` throws in the manager? If so, F3 needs nothing.
  - **Method:** read the code; run a test only if the code does not settle it.
- **S6. An abandoned handler (D15, before M5).**
  - **Scope disposal:** what happens to a handler that still runs when the processor disposes the message scope under
    it? Does an `ObjectDisposedException` end it, and is that exception observed?
  - **Registry across a handover:** after the lease moves, the new leader has no record of the old leader's
    abandoned run. Is that acceptable? The old leader's run ends with its host's teardown, or its claim lapses.
  - **Output:** the registry's key and lifetime, and M5's red test.

## 3. Milestones

Each one starts with its red test, run alone, and ends with that test green (red, then green). The full suites run
once, on CI, after M7.

- **M1. The lease loop (D2, D3).**
  - **Red (written, red on 2026-12-08):** `tests/MintPlayer.Spark.Tests/Messaging/MessagingLeaseFaultTests.cs`:
    - `A_store_error_while_acquiring_the_lease_keeps_the_host_on_standby_and_the_next_round_acquires`;
    - `A_store_error_while_renewing_the_lease_tears_messaging_down_and_takes_the_lease_again`.
  - **Green:**
    - `MessagingLeaseManager.TryAcquireAsync` and `TryRenewAsync` catch everything but their own token's
      cancellation, log a warning, and return `false`.
    - `MessageSubscriptionManager.ExecuteAsync` runs each round inside one catch-all: on an unexpected exception it
      logs an error, tears down if leading, waits `StandbyPollInterval`, and goes round again.
  - **Added (done):** a case for D3, `An_unexpected_error_while_starting_messaging_is_retried_and_the_host_leads_again`.
    The feeder's logger throws once while it is built, inside `StartMessagingAsync`, which D2 does not cover.
- **M2. Supervising the feeder and the workers (D4). Done.** Needs S1.
  - **Red (done):** `MessagingFeederSupervisionTests`:
    - `A_subscription_that_ends_while_leading_is_replaced_in_place_and_messages_flow_again`, in both
      `SingleSubscription` and `SubscriptionPerQueue`: the replacement starts after `RestartDelay`, messages flow
      again, and the lease is never released;
    - `A_subscription_whose_third_restart_in_a_row_ends_too_releases_the_lease_and_messaging_starts_afresh`: the lease
      is released once and taken again, and messages flow again.
  - **Green (done):** `MessageSubscriptionManager` keeps a `SupervisedWorker` per feeder or per-queue worker.
    `SuperviseUntilAsync` replaces the renewal's delay, and `SuperviseAsync`, `ReplaceAsync` and `EscalateAsync` do
    D4's three steps. `RestartDelay` (30 s) and `StableUptime` (5 min) are internal and settable for tests.
- **M3. The per-queue worker and the legacy cleanup (D5, D9). Done** (`MessagingPerQueueFaultTests`). Needs S3.
  - **Red:**
    - a plumbing failure on the first message of a per-queue batch, after which the second message is still handled;
    - `LegacySubscriptionCleanup` in `SubscriptionPerQueue` mode, where it must delete nothing and a running worker
      keeps its subscription.
  - **Green:**
    - a per-message catch in `MessageSubscriptionWorker.ProcessBatchAsync`, as in `MessageQueueRouter`'s pump;
    - the cleanup is called only in `SingleSubscription` mode.
- **M4. The processor's steps (D6, D7, D8). Done** (`MessageProcessorFaultTests`; F17 fixed with it). Needs S2 and S3.
  - **Red**, in `MessageProcessorFaultTests`:
    - a recipient whose constructor throws, beside a healthy recipient of the same message: the healthy one completes,
      and the broken pair is charged and dead-lettered at `MaxAttempts` with the error;
    - the `Completed` save fails once after a successful handler: the pair ran once and is not charged;
    - a malformed payload, which is dead-lettered at once as `NonRetryable`. This replaces
      `MessageProcessorTests.A_malformed_payload_parks_the_message_for_a_retry`;
    - a coalescer whose `Merge` throws, which is dead-lettered at once;
    - a store error in an outcome save, after which the message is parked and no pair is charged.
  - **Green:**
    - recipients are built per pair from their registration in the message scope, inside the pair's `try`, and
      disposed by the processor (S2's rule). The first-pickup list is filled from the registered types;
    - the pair's `try` covers only building the recipient and calling the handler;
    - three steps with a catch each: reading the message (dead letter), running a pair (its budget), and store work
      (park, uncharged).
  - **Model:** `SparkMessage` is a stored document, not a persistent object, so no model synchronize is needed, and no
    stored field changes.
- **M5. A handler that ignores its token (D15). Done** (`MessageHandlerTimeoutTests`). Needs S6.
  - **Red:** a handler that never looks at its token, with a short `HandlerTimeout`. Expected: the next message on the
    same queue is handled, the pair is charged with "did not honour its cancellation token", and a retry does not start
    while the abandoned run is alive.
  - **Green:**
    - the grace period after the timeout, and abandoning at the pair's invocation;
    - the in-process registry of abandoned runs, where a retry is deferred, uncharged, while its earlier run lives;
    - the abandoned task's outcome observed and logged.
- **M6. `EnsureAsync`, classification and Web Push (D10, D12, D13). Done** (`HandlerExceptionClassificationTests`,
  `SparkSubscriptionWorkerFailureTests`, the refusal theory in `MessagingFeederSupervisionTests`, the two
  `EnsureAsync_` conformance tests, `WebPushDeliveryRetryTests`). Needs S4.
  - **Red:**
    - the provider conformance: an untranslatable filter and a missing database each produce
      `SparkSubscriptionException` from `EnsureAsync`. RavenDB is red today for the filter;
    - `SparkSubscriptionWorker` with a transient `EnsureAsync` error retries and does not end. Today it faults;
    - S4's theory;
    - `WebPushDelivery` "retry later" with a `Retry-After` of 120 s parks the message and charges no attempt.
  - **Green:**
    - RavenDB's translation goes inside the classification;
    - the base class retries anything but `SparkSubscriptionException` from `EnsureAsync` until `MaxDownTime`;
    - the manager lets a refusal at the feeder's first start stop the host;
    - one classification helper that S4's table passes;
    - `RetryAfterException` in `WebPushDelivery`.
- **M7. Documents, verify, ship. Done** (§4, 2026-12-08).
  - **README** (`libs/messaging/MintPlayer.Spark.Messaging/README.md`):
    - *Retries*: the three steps of D8;
    - *Dead-letter reasons*: the malformed payload and the failing `Merge`;
    - *Coalescing*: a message that sets state must carry a coalesce key, or a stale retry can overwrite a newer value
      (D16);
    - a new *Failure handling* section: what the manager does when the store or a subscription fails (D2–D4), and
      what `HandlerTimeout` does to a handler that ignores its token (D15).
  - **The subscription worker's documentation:** `EnsureAsync`'s two outcomes (D13). Its XML comment at
    `SparkSubscriptionWorker.cs:85` says every failure fails startup.
  - **Register:** add #800's decisions to `docs/decisions_messaging_and_project_automation.md`, and record the closed
    gaps in this PRD.
  - **Verify:** build the touched projects; run each milestone's new classes once.
  - **Ship:** push, open the pull request (closes #800), and mark it ready. CI is the sweep.
  - **Release notes:** the malformed payload and `Merge` changes (D8), a transient `EnsureAsync` error no longer
    stopping the host (D13), and `HandlerTimeout` abandoning a handler that ignores its token (D15).
- **M8. The pull request's coverage gaps** (asked by the owner once CI ran; read with the CodeCoverage MCP's
  `codecoverage_patch`, PR #807 at `c010bb3f1`: 506 of 571 changed lines, 88.6%).
  - **Tests for the gaps that carry behaviour:**
    - `HandlerExceptions`: an aggregate inside a wrapper, the depth bound, several exceptions kept together;
    - the recipient registry: a keyed registration is no pair and shifts no index;
    - the processor: a recipient it built is disposed (and a failing dispose changes nothing), a singleton recipient is
      DI's, an unreadable earlier message of a key is superseded, an unreadable message keeps its completed pairs;
    - D15: an abandoned run that ends failing is logged and disposes its recipient and scope only then; a stop waits for a
      handler that ignores its token.
  - **F18, found by those tests, fixed test-first:** the message's scope, disposed synchronously, failed every message of
    a recipient whose scoped service fails to dispose or disposes only asynchronously (PRD §2.3).
  - **Removed, unreachable:** `ResolveType`'s empty-name check and catch. The allow-list, asked first and internal,
    admits only the names of registered, loaded types.
  - **Left uncovered on purpose:** the manager's races (a stop between two steps, a worker replaced while teardown removes
    it), `StartFirstAsync`'s catch (a refusal before `BackgroundService.StartAsync` returns, a race since .NET 10 runs
    `ExecuteAsync` on its own task), the per-queue worker's claim races (moved code), and Web Push's one-line `throw` of
    the tested `RetryLater`.

## 4. Log

- **2026-12-08: the investigation.** Three read-only passes at master `d742bb7c8`:
  - the background loops (manager, feeder, pumps, per-queue workers, sweeper, claim renewal);
  - one message's path through `MessageProcessor`, and the handlers the libraries ship;
  - the test seams, and every `BackgroundService` and `IHostedService` in `libs/`.

  Checked by hand before going into the PRD:
  - **F5:** `EnsureAsync` sits outside the catch (`SparkSubscriptionWorker.cs:86`). Only the two messaging classes
    derive from `SparkSubscriptionWorker` in this repository.
  - **F7:** `LegacyPrefix = "SparkMessaging-"` (`LegacySubscriptionCleanup.cs:39`) against
    `SubscriptionName => $"SparkMessaging-{_queueName}"` (`MessageSubscriptionWorker.cs:33`).
  - **F9–F11:** the resolution at `MessageProcessor.cs:207/260` sits outside the `try` at `:275`, and the save at
    `:302` inside it. Nothing compares `SparkMessage.AttemptCount` with `MaxAttempts`: a grep over
    `Services/*.cs` finds only `ReclaimCount`'s comparison at `:796`.
  - **F14:** the handler is awaited with no limit at `ClaimedExecution.cs:40`.
  - **The malformed payload:** no document records the park as a decision. The only trace is the test that pins it
    (`MessageProcessorTests.cs:216`).
- **2026-12-08: M1 red.** `SPARK_TEST_DATABASE=InMemory`, the class alone: **2 failed, 0 passed**, 22 s. Both fail
  the same way: `the lease loop ended (Faulted): System.InvalidOperationException: Cannot parse the
  'InternalServerError' response. (Injected by #800's test.)`, raised from `MessagingLeaseManager.GetAsync`. Which
  path failed follows from the arming:
  - in the acquire case, the first read of the lease is the acquire's;
  - in the renew case, the read armed after `IsLeader` is the renewal's.

  Both are red for the reason #800 names.
- **2026-12-08: the owner's review**, one question at a time (PRD §5). Facts checked on the way:
  - **Production containers restart on exit** (`restart: unless-stopped` in `apps/*/docker-compose.yml`); a failed
    `healthcheck` restarts nothing.
  - **The backoff ladder** is 5 s, 30 s, 2 min, 10 min, 1 h with `MaxAttempts = 5`
    (`SparkMessagingOptions.DefaultBackoffDelays`): about 13 minutes from the first attempt to the fifth.
  - **Every recipient registration is Scoped, with an implementation type.** That covers the generated `AddRecipients()`
    (`RecipientRegistrationGenerator.Producer.cs:42`), the library `TryAddEnumerable`/`AddScoped` calls, and Apps'
    `[Register]`.
  - **`ValidateOnBuild`** is set nowhere, so it runs only in Development. The E2E hosts run as `E2E*`
    (`SparkAppTestHost.cs:960`).
  - **RavenDB's `EnsureAsync`** wraps the licence, missing-database and rights refusals in
    `SparkSubscriptionException`, but translates the filter before its `try` (`RavenSparkSubscriptions.cs:31–49`).
    `RunAsync` uses the same type for "kept failing" and "was deleted".
  - **The relational and in-memory `EnsureAsync`** only registers the name (`SparkCursorSubscriptions.cs:66–71`).
  - **On RavenDB a subscription runs over its own TCP connection**, while the lease goes over HTTP. That is what makes
    D4's escalation worth having.
- **2026-12-08: S5 answered from the code.** `SparkStoreStartup.PrepareAsync` sets the readiness signal failed and
  then **rethrows** (`SparkStoreStartup.cs:56–60`). A failed schema step therefore fails the app's own startup, before
  the manager's `storeReadiness.WaitAsync` could matter. F3 needs nothing, and that wait stays outside D3's per-round
  catch: wrong configuration fails startup, as the owner's rule asks.
- **2026-12-08: M1.** The D3 case `An_unexpected_error_while_starting_messaging_is_retried_and_the_host_leads_again`
  makes the feeder's logger throw once, inside `StartMessagingAsync` after the lease was taken. With the library changes
  stashed it was red for the right reason: `the lease loop ended (Faulted): System.InvalidOperationException: Injected
  by #800's test: the feeder's logger could not be created.` (1 failed, 16 s).
  - **Green:** `MessagingLeaseManager.TryAcquireAsync`/`TryRenewAsync` wrap the old bodies (`AcquireAsync`,
    `RenewAsync`) in a catch for everything but their own token's cancellation, and return `false` with a warning.
    `MessageSubscriptionManager` runs each round (`RunRoundAsync`) inside a catch-all, which tears down by the eviction
    path (`TearDownAfterFailureAsync`) and waits `StandbyPollInterval`.
  - **Run:** `MessagingLeaseFaultTests` alone on InMemory: **3 passed**, 21 s.
- **2026-12-08: S1, the dead feeder reproduced.** The decorator ends the subscription by "cannot run" from `RunAsync`
  (a `SparkSubscriptionException`, as for a subscription deleted under its worker), not by an `EnsureAsync` failure as
  the spike first said. After M6 a transient `EnsureAsync` error is retried inside the worker and no longer ends it, so
  only this ending keeps the test meaningful. Every store ends a worker this way: it logs the cause and returns.
  - **Red** (`MessagingFeederSupervisionTests`, InMemory, 3 failed, 2 min 2 s): each case timed out waiting for the
    ended subscription to run again. The leader kept its lease and fed nothing, as F5 says.
  - **A finding in the harness:** a per-queue host runs messaging's own queues besides the test's, so "two
    subscriptions running" was already true with the ended one dead. The decorator now ends one subscription by name
    (the feeder's, or `SparkMessaging-supervision-a`) and checks that name runs again.
- **2026-12-08: M2.** Two refinements to D4, recorded in the PRD: escalation waits two `StandbyPollInterval`s before
  competing again (an immediate acquire wins the lease straight back), and an ending wakes the manager at once rather
  than at the next renewal. "Three failed restarts in a row" counts replacements: the fourth ending escalates.
  - **Run:** `MessagingFeederSupervisionTests` and `MessagingLeaseFaultTests` on InMemory: **6 passed**, 21 s; no new
    warning in the touched files.
- **2026-12-08: S3, the session fault seam.** Messaging opens every session through `ISparkStore.OpenSession()`, and
  `ISparkSession` is a single `IDisposable` interface. The seam is therefore a small `ISparkStore` decorator whose
  `OpenSession()` returns a `DispatchProxy` that forwards to the real session and fails only the call a test arms. It
  works on every store and needs no change to the library.
  - **Written:** `tests/MintPlayer.Spark.Tests/Messaging/SessionFaults.cs`. `BreakSessionsLoading(id, fromLoad)` breaks
    every session that loads a document for the `fromLoad`th time or later: that load and every later call on it fail
    with `InjectedStoreException`. With no id, the first document to get there is the one. `Heal()` ends it.
- **2026-12-08: M3 red.** `MessagingPerQueueFaultTests`, InMemory, 2 failed, 46 s, each for the right reason:
  - `Starting_in_per_queue_mode_deletes_no_subscription`: the cleanup deleted `{"SparkMessaging-perqueue-fault"}`,
    the worker subscription another host would have been running (F7).
  - `A_store_failure_after_the_claim_is_logged_and_the_next_message_of_the_queue_still_runs`: the processor's load of
    the claimed message failed, the batch failed with it, and the store reported one retry (`Retries` 1). The second
    message waited out the 30 s `RetryDelay` (F8).
  - **Green written:** `MessageSubscriptionWorker` claims in `TryClaimAsync` and catches each claimed message's run;
    the manager runs the cleanup only in `SingleSubscription` mode. A failure before the claim is saved still fails
    the batch, so an unclaimed message is delivered again (PRD D5, refined).
  - **Run:** `MessagingPerQueueFaultTests` with `MessageSubscriptionWorkerE2ETests` on InMemory: **16 passed**, 7 s;
    no new warning in the touched files.
- **2026-12-08: S2, answered from the code** (PRD D6 "As built", F17):
  - **Constructors:** every recipient in `libs/` and `apps/` has the `[Inject]` generator's single public constructor,
    so `ActivatorUtilities` picks DI's.
  - **Registrations:** recipients are Scoped with an implementation type (the generated `AddRecipients()`,
    `TryAddEnumerable`, `[Register]`); tests also use instances and, in `MessageProcessorTests`, two factories. No
    singleton with an implementation type exists.
  - **F17, a new finding:** the allow-list asked every non-type, non-instance descriptor for its
    `KeyedImplementationType`, which throws for a descriptor that is not keyed. One factory registration of a recipient
    therefore failed every message of every queue.
  - **Lookup rule:** `MessageRecipientRegistry.HandlerTypeOf`, shared by the registry and the allow-list.
- **2026-12-08: M4 red.** `MessageProcessorFaultTests`, InMemory: 5 failed, 1 passed, 2 s, each for the right
  reason:
  - an unbuildable recipient: `seen` was empty, because building every recipient at the first pickup failed the whole
    message and the healthy sibling never ran;
  - the `Completed` save failing once: `AttemptCount` 1, the handler charged for the store's failure;
  - a malformed payload: `Failed` (parked) instead of `DeadLettered`;
  - a throwing `Merge`: `Failed` instead of `DeadLettered`;
  - a factory registration: neither recipient ran (F17).
  - **Passed already (a guard):** a store error while listing the pairs parks the message uncharged.
- **2026-12-08: M4 green.**
  - **Registry:** `MessageRecipientRegistry.RegistrationsFor` and `HandlerTypeOf`.
  - **Processor:**
    - the read step dead-letters through `DeadLetterUnreadableAsync`, and `Merge` failures arrive there as
      `UnreadableMessageException`;
    - `BuildRecipient` and `DisposeRecipientAsync` are inside the pair's `try`/`finally`, and the outcome save after it;
    - `ResolveType` never throws.
  - **Harnesses:** `MessageProcessorTests`, `ExpediteTests`, `MessageQueueRouterTests`,
    `MessageReclaimDeadLetterTests`, `RetryAfterTests` and `MessageSubscriptionWorkerE2ETests` build a processor
    without `AddSparkMessaging`, so they register the registry now.
  - **Replaced:** `MessageProcessorTests.A_malformed_payload_parks_the_message_for_a_retry` is removed.
  - **Run:** those classes with `MessageProcessorFaultTests`, `MessageTypeAllowListTests`, `CoalesceTests` and
    `MessageRecipientRegistryTests` on InMemory: **99 passed**, 8 s; no new warning in the touched files.
- **2026-12-08: S6, answered from the code.**
  - **Scope disposal:** the message scope was a `using`, so a run abandoned inside it would have its scoped services
    (the session) disposed under it. Instead the abandoned run keeps the scope and the recipient the processor built,
    and disposes both when it ends (`ForgetWhenItEnds`). Anything it still writes through `IMessageProgress` or
    `IMessageCheckpoint` goes to the processor's session, which is disposed by then; that exception is the run's, and
    is logged when the run ends.
  - **Registry:** keyed by message id and pair index, which are fixed once the pairs are listed; an entry lives until
    its run ends. In process only. After a lease handover the new leader knows none of the old leader's runs, which
    end with that host's teardown or have their claim lapse into the sweeper's reclaim. Accepted, as the plan expected.
  - **Where:** `HandlerTimeout` reaches the processor as its cancellation token (`ClaimedExecution`), so the grace sits
    at the pair's invocation (`EndsInTimeAsync`). A stop is not a timeout: on the stopping token the run is waited for,
    as before.
- **2026-12-08: M5 red.** `MessageHandlerTimeoutTests`, InMemory, 1 failed, 22 s: the lane's next message never ran,
  because the pump waited for ever on a handler that ignores its token (F14).
- **2026-12-08: M5 green.** `MessageProcessor`:
  - `AbandonGrace` (30 s, internal, settable for tests) and `EndsInTimeAsync` wait at the pair's invocation;
  - an abandoned run is charged through `HandlerAbandonedException` ("did not honour its cancellation token"), and
    `ForgetWhenItEnds` keeps it in `abandonedRuns` until it ends, logs how it ended and disposes its scope and
    recipient;
  - a retry of its pair `continue`s, uncharged, while it lives;
  - after a timeout the pair loop stops (`ThrowIfCancellationRequested`), and the outer catch's new timeout branch
    parks the message with a warning, instead of the "no handler charged" error.
  - **Run:** `MessageHandlerTimeoutTests` with `MessageProcessorFaultTests`, `MessageProcessorTests`,
    `MessageQueueRouterTests`, `MessageSubscriptionWorkerE2ETests` and `RetryAfterTests` on InMemory: **73 passed**,
    9 s; no new warning in the touched files.
- **2026-12-08: S4 answered, M6 red.**
  - **S4:** the table is `HandlerExceptionClassificationTests`: 23 classification rows, 9 cancellation rows and an
    unwrap fact, run first against today's helpers moved verbatim into `HandlerExceptions`. **12 red:** wrapped twice
    (non-retryable and retry-after), every mixed aggregate, an aggregate in an aggregate, two hints (the first won, not
    the longest), a hint beside a failure (not charged), and a cancellation aggregated, beside its teardown, or
    wrapped. The token question is the processor's, covered by M5's test and the shutdown tests.
  - **M6 red, 20 failed of 49:** the 12 rows above; the worker's transient `EnsureAsync` retry, its `MaxDownTime` end
    and an unexpected `RunAsync` error (each faulted the worker); the manager's refusal theory (both modes ran D4's
    restart loop for ever); Web Push with a hint (two rows: an `HttpRequestException`); RavenDB's untranslatable
    filter.
  - **The RavenDB filter:** the first test filter, a static method, was not refused at all. A probe of nine filters
    against `ToSubscriptionCreationOptions` found the client refuses only an instance method it does not know
    (`NotSupportedException`); the rest become JavaScript that fails per document. The test now uses `Normalize`, and
    PRD D13 records it.
- **2026-12-08: M6 green.**
  - `HandlerExceptions` (`Classify`, `IsCancellation`, `Unwrap`) replaces the processor's three one-level helpers, at
    every place they were used: the pair step, the outer catch, the coalescer and the abandoned run's log.
  - **RavenDB:** `EnsureAsync` translates the filter inside a try, and a translation failure is a
    `SparkSubscriptionException`.
  - **`SparkSubscriptionWorker`:** `EnsureSubscriptionAsync` retries anything but the refusal every `RetryDelay` until
    `MaxDownTime`. An exception out of `RunAsync` that is not the refusal ends the worker through the non-recoverable
    path, and during a stop it is the teardown. The class remarks now say so (M7's XML comment item is done here).
  - **The manager:** `StartFirstAsync` and supervision turn a first-start refusal into `SubscriptionRefusedException`;
    the lease loop tears down, releases the lease and rethrows the store's exception.
  - **Web Push:** `WebPushDeliveryHandler.RetryLater` gives a `RetryAfterException` for a response with a hint.
  - **Run:** the six M6 classes with `SparkSubscriptionWorkerTests` (RavenDB), both providers' full subscription
    conformance, `MessagingPerQueueFaultTests`, `MessagingLeaseFaultTests`, `MessageProcessorTests`,
    `MessageProcessorFaultTests`, `RetryAfterTests` and `MessageHandlerTimeoutTests`: **122 passed, 1 skipped** (in
    memory has no database to miss), 23 s; no new warning in the touched files. The relational conformance classes
    inherit the two new tests (filter accepted, missing database skipped); CI's database legs run them.
- **2026-12-08: M7, a regression from M4 found while writing the README's factory note.** Two factory registrations
  that declare the same type (`AddScoped<IRecipient<T>>(sp => …)` twice) are both stored as `IRecipient<T>`, and the
  pair step took the first registration for both.
  - **Red:** `MessageProcessorFaultTests.Two_factory_registrations_that_declare_the_same_type_each_run_once`, InMemory,
    15 s: `factory:hello` twice, `other-factory:hello` never.
  - **Green:** the k-th pair of a type takes the k-th registration of it. `MessageProcessorFaultTests`,
    `MessageProcessorTests`, `MessageSubscriptionWorkerE2ETests`, `CoalesceTests` and `MessageRecipientRegistryTests`:
    **51 passed**, 8 s.
- **2026-12-08: M7 documents.**
  - **README:** a *Coalescing* section (none existed: the key, the coalescer, D16's rule, and a throwing `Merge`); *What
    is charged, and to whom* (D8's three steps); the wrapper rule for `RetryAfterException` and
    `NonRetryableException` (D12); a *Failure handling* section (D2–D4, D5, D13, D15); the factory note under *Register
    Services*; the malformed payload and `Merge` among the dead-letter reasons; `HandlerTimeout`'s grace in
    *Configuration*.
  - **The subscription worker's documentation:** its class remarks, rewritten in M6.
  - **Register:** A17, three rejected rows, and a measured-facts section in
    `docs/decisions_messaging_and_project_automation.md`.
  - **Release notes:** this repository's notes come from the pull request's `## Changelog` section
    (`docs/code-coverage/changelog.md`), so they go into the pull request body.
  - **Verify:** every new class of M1–M7 once, with `MessageQueueRouterTests`, `ExpediteTests` and `RetryAfterTests`,
    on InMemory (RavenDB for its conformance class): **103 passed, 1 skipped** (in memory has no database to miss),
    22 s.
- **2026-12-08: the pull request's first CI run, two test defects of the branch.**
  - **`EnsureAsync_refuses_a_filter_the_store_cannot_translate`** failed in the SQL Server job's relational suite on
    `PostgreSqlSubscriptionsConformanceTests`, which has no server there: the test read `Subscriptions` inside the lambda
    it asserts does not throw, so the provider's skip counted as a throw. Fixed: read outside it.
  - **`ReplicationAcceptance_OwnerOnRavenDb_ConsumerOnRunStore.A2`** timed out in two jobs (PostgreSQL 2/4, SQL Server
    2/2): the copy still held the old Email 4 s after the owner's edit. It passed locally, alone on SQL Server (47 s) and
    on PostgreSQL six times in a row, and the whole class passed on PostgreSQL (7 of 7). The branch's diff changes
    nothing on the success path of a push (read in full).
  - **Not found elsewhere:** the 80 failed pull-request runs from 2026-11-25 to 2026-12-08 (A2
    exists since 12-05) show this symptom only in this pull request's first run. Other branches fail the same class
    otherwise (A6 timing out on `perf/stj-source-generation`, A2's copy going back to the old Email on `feat/778`). A
    candidate that predates the branch: on the RavenDB owner, a
    push's coalesce step waits up to `CoalesceQueryWait` (5 s) for `SparkMessages_ByState` to be non-stale, longer than
    A2's 4 s bound. Unproven: the CI log carries no application logs, so the next occurrence needs the messages' own
    timestamps.
- **2026-12-08: an E2E defect found on the way, fixed here (one pull request per task).**
  `McpAgentJourneyTests.An_agent_signs_the_user_in_through_OAuth…` timed out after 30 s at line 101, in
  `Frame.WaitForLoadStateAsync`, as on `feat/778` (run 48013493739). `WaitForURLAsync` with `WaitUntilState.Commit`
  waits for the page's load state when the URL already matches, which it usually does once the loopback callback has
  arrived, and that state is `load`, which the loopback page never fires (Playwright logs networkidle, never load). The
  earlier fix (run 42258276477) covered only a navigation still to come. Now the test polls `page.Url`.
- **2026-12-08: M8 red, then green.**
  - **Red, four of the new tests:**
    - a scoped service that fails to dispose left its message `Failed`, parked as a store failure;
    - one that disposes only asynchronously was never disposed, because `scope.Dispose()` threw for it;
    - a stop during a deaf handler parked the message for a backoff instead of at once: the same throw replaced the
      stop's cancellation;
    - the abandoned-run test failed only on the new log wording.
  - **The other new tests passed at once:** they pin behaviour that was already right.
  - **Green:** `CreateAsyncScope` and `DisposeScopeAsync`, shared by the abandoned run. `MessageProcessorFaultTests`,
    `MessageHandlerTimeoutTests`, `HandlerExceptionClassificationTests`, `MessageRecipientRegistryTests`,
    `MessageProcessorTests` and `CoalesceTests` on RavenDB: **84 passed**, 16 s. The first two again on PostgreSQL,
    where CI's relational legs run them too: **16 passed**, 26 s.
