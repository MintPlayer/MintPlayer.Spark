# Replication on every store: PRD

Issue: [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766). It blocks HR's and Fleet's part of #756
([`apps_store_agnostic_PRD.md`](apps_store_agnostic_PRD.md) G11). It replaces the RavenDB-only mechanics of
[`prd/PRD-Etl-Replication.md`](prd/PRD-Etl-Replication.md) and [`prd/PRD-cross-module-sync.md`](prd/PRD-cross-module-sync.md),
and keeps their self-registering module registry and their security model
([`guide-replication-mtls.md`](guide-replication-mtls.md), [`findings-replication-mtls.md`](findings-replication-mtls.md)).
The spikes, milestones, grilling rounds and log are in [`replication_any_store_plan.md`](replication_any_store_plan.md).

Status (2026-12-05): **designed; nothing built.**
- **The investigation:** three read-only passes at master `6a49f632e` (the library as built, the neutral building
  blocks, and the decisions, tests and deployment that constrain the redesign), plus checks against the local RavenDB
  7.2.6 and SQL Server 2022 servers (§2.4).
- **The decisions:** the owner set D1–D4, and grilling round 1 (plan §3) settled the rest of §3 the same day. A
  follow-up on mixed stores and stale echoes added D16–D19.
- **Next:** the spikes R1–R10 (plan §2) test the decisions before they are built.

## 1. Goal

Cross-module replication works whatever store each module runs on. An owner module (Fleet owns `Car`) keeps a
read-only copy current in each consumer module (HR), and a consumer's edit goes back to the owner. Both directions
already exist in the demos: `Car` from Fleet to HR (`apps/HR/HR.Library/Replicated/Car.cs:11`), and `Company` and
`Person` from HR to Fleet (`apps/Fleet/Fleet.Library/Replicated/`).

The owner's rules (2026-12-05, D1–D4):

| | Owner → consumer (the copy) | Consumer → owner (write-back) |
|---|---|---|
| RavenDB, licence with ETL | RavenDB ETL, the default | SyncActions |
| RavenDB, licence without ETL (Community) | the HTTP sync | SyncActions |
| SQL Server, PostgreSQL, InMemory | the same HTTP sync, whatever the store package | SyncActions, the same mechanism |

No backward compatibility: the attribute, the options, the messages and the endpoints may change outright.

Also in scope, because the rules above need them:
- the module registry becomes store-neutral (D11);
- Messaging learns to coalesce by key (D7);
- SPARK060 stops refusing Replication on other stores;
- AllFeatures, the template and the guides follow;
- HR and Fleet replicate on every store.

## 2. Findings

### 2.1 How it works today

- **Declaring a copy.** The consumer's class carries
  `[Replicated(SourceModule, SourceCollection, EtlScript)]` (`ReplicatedAttribute.cs`), and `EtlScript` is required.
  It is RavenDB JavaScript, for example `loadToCars({ LicensePlate: this.LicensePlate, …, '@metadata': {'@collection':
  'Cars'} })`. The copy keeps the owner's document id. All three copies in the repository have exactly their script's
  fields plus `Id`.
- **Owner → consumer is ETL.**
  - At startup the consumer registers in `SparkModules`, collects its scripts and sends an
    `EtlScriptDeploymentMessage` per source module (queue `spark-etl-deployment`).
  - The recipient looks up the owner's URL on each delivery (a lesson of #148) and POSTs `/spark/etl/deploy`.
  - The owner checks the module certificate and a `Replicate/{collection}` right per script (F12). It then upserts a
    RavenDB connection string and one ETL task, `spark-etl-{consumer}`, with one transformation per collection
    (`EtlTaskManager.cs:36-96`).
  - ETL writes go around the Spark pipeline, so they never echo.
- **Consumer → owner is SyncActions.**
  - `ReplicationInterceptor` (an `IAfterSave`/`IAfterDelete` interceptor, #482 D32) hands the change to
    `SyncActionInterceptor`, which saves a `SparkSyncAction` document.
  - It sends the browser's `IsValueChanged` attributes as `Properties`, and all properties when none are flagged
    (`SyncActionInterceptor.cs:49-58`).
  - `SyncActionSubscriptionWorker` POSTs it to the owner's `/spark/sync/apply`. Its attempts are a RavenDB counter
    (`RetryNumerator`); a sweeper and the static index `SparkSyncActions_ByStatus` re-arm retries (the #258 lesson:
    `now()` cannot gate a subscription).
  - The owner applies it through `SyncActionHandler` as a `PersistentObjectOperation.Sync` save, under the normal
    `IDatabaseAccess` rights check for `Module:{Name}` (M11.1/M11.3).
  - The edit is saved locally first, on purpose: the consumer never waits for the owner (owner, 2026-12-05).
- **The module registry.** `SparkModules` is a shared database where every module registers at boot: its name, URL and
  certificate thumbprint. The thumbprint is pinned on first registration. The design spares app authors any per-peer
  configuration of URLs or certificates. It is a RavenDB database: a second `DocumentStore` (`ModuleDirectory.cs:61-71`)
  that `ModuleRegistrationService` creates through server maintenance (`:30-35`). Every call reads it; nothing caches it.
- **Store requirement:** `AddReplication` carries `[SparkRequiresStore(Subscriptions, Provider = RavenDb)]`
  (`SparkBuilderExtensions.cs:24,30`), so SPARK060 refuses it next to any other store. The RavenDB assumption is also
  written into:
  - AllFeatures (`SparkFullOptions.cs:17`; the generator emits `AddReplication` without a check);
  - the template (`features.json:152-161`, `"store": "RavenDB"`);
  - the guides;
  - 17 test files.
- **Write rights per attribute** already hold for every save: `AttributeWriteShield` drops any attribute the caller
  may not write, without refusing the save (`AttributeWriteShield.cs:36-50`). Replication's own writes run in system
  context, where the shield doesn't restrict.
- **The server already computes a delta.** History's before-interceptor diffs the stored entity against the new one
  and records the changed top-level attributes as `SparkFacts.ChangedAttributes` (`HistoryInterceptor.cs:55,211`),
  which after-commit interceptors read (`EntityWebhookInterceptor.cs:80`). It runs only for types that keep history.

### 2.2 Defects found on the way

They exist on RavenDB today, independent of this issue. Each gets a red test first (plan M1).

- **F-A: a refused write-back is marked as done.** `SyncApply` catches each action's failure and answers
  **207** (`Endpoints/SyncApply.cs:171-173`). The worker tests `response.IsSuccessStatusCode`, which is true for 207, and
  marks the action `Completed` (`Workers/SyncActionSubscriptionWorker.cs:80-90`). A write-back the owner refused, or that
  conflicted, is lost without a trace. Verified by reading both.
- **F-B: the write-back outbox is not atomic with the edit.** `SyncActionInterceptor.DispatchAsync` saves the
  `SparkSyncAction` in a new session after the entity's commit (`Services/SyncActionInterceptor.cs:149-164`). A crash
  in between loses the write-back. Verified.
- **F-C (suspected):** `RetryNumerator` increments the counter, then reads it before `SaveChanges`
  (`RetryNumerator.cs:68-71`). It may read the old value and never reach the limit. A red test decides.
- **F-D: a failed ETL deploy is silent on the consumer.** Any failure, including `LicenseLimitException` on
  Community, is logged on the owner and returned as an empty 500. The deployment message is retried 5 times and
  dead-lettered, and the consumer runs with no copy and no error.
- **F-E: removing a `[Replicated]` type leaves the ETL task running.** When the last type of a source is gone,
  nothing is sent, and `TasksRemoved` is never set.
- **F-F: write-back order and idempotency.**
  - A parked retry is overtaken by later actions of the same row.
  - There is no idempotency key.
  - An Update carries no version from the consumer.
- **F-G: a refused write-back leaves the copy wrong.** The consumer's local edit stays until the owner next changes
  that row.
- **F-H: `Sync` means two things.** The docs call `Sync` "a write replicated from the owner", while the code uses it
  for the owner applying a write-back (`SyncActionHandler.cs:61`). `ReplicationInterceptor` sets `HandlesSync = true`
  and relies on the owner ignoring its own echo. A real owner → consumer write over HTTP makes a loop possible.
- **F-I: no test proves a round trip.** No test completes a successful sync round trip, and no two-host fixture exists
  ([`PRD-MultiHostE2E.md`](PRD-MultiHostE2E.md):34,68). `CrossModuleSyncTests`' ETL test needs the Developer licence.
- **F-J:** `EtlScriptCollector` guesses plural collection names (`:61-72`) instead of asking `ISparkStore`.

### 2.3 The neutral building blocks, and what each can carry

| Block | Fit | Limits that matter here |
|---|---|---|
| `ISparkSubscriptions` / `SparkSubscriptionWorker<T>` | A cursor per subscription, at least once, a new subscription replays the whole table | **RavenDB Community allows 3 subscriptions per database** (`MessageFeeder.cs:15-21`); Messaging and SyncActions use two. One type per subscription. **RavenDB subscriptions deliver no deletes.** The worker stops after `MaxDownTime` (5 min) of failures. |
| `ISparkChangeFeed` | — | Not durable: an in-memory cursor; `OnCommitted` sees this process only. Live UI and wake-up hints only. |
| Messaging | **Fits both directions** | One subscription for every queue (`MessageFeeder`), so it fits Community's cap. One document per message, with a `HandlerExecution` per recipient (`Models/HandlerExecution.cs`). A deduplication key becomes the document id, stored create-only (`MessageBus.cs:67-87`). FIFO per queue at `MaxConcurrency = 1`, but a failed message is parked and the lane moves on (`ParkForRetry`, `MessageProcessor.cs:486-502`). Five attempts over ~1h12m, then dead-lettered; 7-day retention. Local to one database: nothing crosses modules by itself. |
| Durable after-commit interceptors (`IAfterSaveCommitted`, `IAfterDeleteCommitted`) | **The only neutral capture that includes deletes**: an outbox message in the write's own commit (`SparkInterceptorPipeline.cs:169-204`) | They see writes through the PersistentObject pipeline only. Raw session writes, `UpdateWhereAsync`/`DeleteWhereAsync` and the expiry sweep are missed. |
| Versions (`GetVersion`) | Optimistic concurrency within one store | Not comparable across stores: a change vector on RavenDB, and a `bigint` on SQL that restarts after a delete and re-create. |
| Tombstones | SQL only, read by the change feed | Kept **1 day**; no neutral read API; nothing readable on RavenDB. |
| `StreamAsync` | Every row of a type | No cut-off returned. On SQL it reads everything before yielding. |
| `ISparkAtomicValues`, `ISparkStoreLock` | Cursors, leases, compare-and-swap | Coordination only, not data. |
| mTLS client (`ReplicationHttpClientProvider`), `SyncActionHandler` | Reusable as they are | `IModuleDirectory` and the certificate validator read `SparkModules` through RavenDB. |

### 2.4 RavenDB licences, measured

- **The licence flag:** `GET /license/status` on the local server (7.2.6, Developer) returns `HasRavenEtl: true`. It
  also returns `HasSqlEtl` and `MaxNumberOfSubscriptionsPerDatabase: null`.
- **The client has no typed operation for it.** Raven.Client 7.2.7 has `LicenseLimitException` and `LicensedFeatures`,
  but no `GetLicenseStatusOperation`. Reading the flag is a raw `GET` through the request executor.
- **Production** (coverage.mintplayer.com) runs **Community**: no ETL, 3 subscriptions per database. Running Developer
  in production was rejected (`decisions_messaging_and_project_automation.md:53`). No production app replicates today.
- **Tests:**
  - CI's `RAVENDB_LICENSE` secret is the Developer licence.
  - The machine-level `RAVENDB_LICENSE` on the owner's PC holds a licence **without ETL**. The embedded test server
    started with it is the ETL-less RavenDB the HTTP path needs, for free.
  - The local server on `:8080` and the local SQL Server 2022 (`localhost`, Windows authentication) are free for spikes
    (owner, 2026-12-05).

## 3. Design

### Decided by the owner before grilling (2026-12-05)

- **D1. RavenDB ETL stays the owner → consumer path when the licence has it.**
- **D2. Without ETL, an HTTP owner → consumer sync replaces it.** It is the same mechanism on every store and package.
- **D3. Consumer → owner is always SyncActions**, the same mechanism on every store.
- **D4. No backward compatibility.**

### Decided in grilling round 1 (owner, 2026-12-05)

- **D5. Deltas in both directions, with their values captured at write time** (Q1, Q2).
  - A change travels as the attributes it changed, with their new values. The receiving side patches only those.
  - A create, or a re-create after a delete, travels as the full projection, and a delete as a delete.
  - Order is kept by coalescing (D7), not by reading values at send time. Reading at send time was rejected (§4).
    A push that no write made, such as a repair, is not a delta and is read when it is sent (D20).
- **D6. The delta is computed by the server, not taken from the browser** (Q3).
  - History's Before/After diff moves into core and runs for every replication source type and every copy type.
    `IsValueChanged` no longer decides what replicates. A tampered request still can't write more than the user's
    rights allow (§2.1, `AttributeWriteShield`).
  - A raw `ISparkSession` write to such a type is caught by the session's `BeforeStore`/`BeforeDelete` events and sends
    the full projection.
  - Set-based writes are captured too (Q4): `UpdateWhereAsync` knows its setters and their constants, and selects the
    affected ids in the same transaction. `DeleteWhereAsync` selects the ids, deletes them and sends deletes, all in
    one transaction. Above a threshold of rows (spike R3), a set-based write leaves the work to reconciliation (D8)
    instead of enqueuing one delta per row.
  - **Expiry replicates as data.** A source type that is `IExpiring` replicates `ExpiresAtUtc` as an ordinary
    property, so the copy expires on its own store. RavenDB's server-side `@expires` deletion then needs no event.
- **D7. Messaging coalesces by key: it supersedes and merges** (Q2). This is a generic Messaging feature, built in
  `libs/messaging`.
  - A message may carry a `CoalesceKey`, and an `IMessageCoalescer<T>` merges two payloads of type `T`.
  - **At broadcast:** an unclaimed message with the same key on the same queue absorbs the new one, in the write's own
    commit.
  - **At failure (and at the reclaim of an expired claim):** if a newer message with the key is waiting, the failed one
    is merged *under* it, with the newer values winning, and is marked with a new `Superseded` status instead of being
    parked.
  - With `MaxConcurrency = 1` per queue, a newer message never overtakes one in flight, so these two hooks cover every
    interleaving.
  - The open message for a key is found by a pointer loaded by id; no index is needed.
  - The merge never turns on optimistic concurrency for the caller's whole session. It checks the version of the
    message document alone, because `EnqueueAsync`'s rule (#467 S13) still holds: a key clash must never roll back the
    user's own write.
  - **The merges:**
    - delete, then insert → a full upsert;
    - insert, then delete → a delete;
    - update, then update → the union of their attributes, the newer values winning.

  Owner → consumer uses one queue per consumer, keyed on consumer + row. The write-back uses one queue per owner, keyed
  on owner + row. Replication messages never dead-letter: their retries back off to a cap, and a consumer that was
  down catches up when it returns. Messaging adds no subscription, so RavenDB Community's cap of 3 holds.
- **D8. Reconciliation is the safety net, and it makes the copy correct whatever the capture missed** (Q4).
  - Owner and consumer compare a digest of the projected values per row, hashed per id range, and only ranges that
    differ are inspected. The consumer fetches the rows that differ and deletes the ones the owner no longer has.
  - It catches every write the hooks of D6 miss: a native RavenDB session, an RQL patch, a Studio edit, SQL run by a
    DBA, a lost message, a consumer restored from a backup, a bug of ours.
  - **When it runs:** the first registration of a feed (the initial load is a reconciliation where every range
    differs), a change of projection, a switch between ETL and HTTP, on a schedule (configurable, default hourly), and
    on demand.
  - Capture decides how quickly a change arrives; reconciliation decides that it arrives.
- **D9. The consumer applies a push through its own endpoint**, for example `/spark/replication/apply`.
  - It requires the module certificate of the module the type's `[Replicated]` names as its source.
  - It writes through the session, around the app's interceptors, as ETL does today, so it never echoes back as a
    write-back (F-H). A new operation name, `Replica`, keeps it apart from `Sync` (the owner applying a write-back).
  - The consumer does not stamp a replica write. A copy has no fields of its own (D10), so any audit fields on it are
    the owner's values, as under ETL (`guide-auditing.md:131`).
  - Revisions are written at the store level on every store (by the RavenDB server; by every write path on SQL, #536
    S8). A replica write therefore gets a revision exactly when the copy's collection opted into revisions, under ETL
    and HTTP alike.
- **D10. Replicated means replicated: the copy is exactly the projection** (Q7).
  - Every member of a `[Replicated]` class maps to a source property, matched by name with an optional rename. An
    analyzer refuses any other member apart from `Id`.
  - Consumer-specific data lives in a companion type that references the copy, joined in a view with
    `s.Load<Car>(…)`.
  - The ETL script is generated from the class, and `EtlScript` goes away. ETL replaces whole documents and HTTP
    patches projected properties; with nothing else on the copy, both produce the same copy (spike R9).
- **D11. The registry stays, and becomes a second Spark store on any provider** (Q8).
  - The self-registering design is kept: a module boots and reports its name, URL, certificate, **store type** and
    **replicated entities with their projections** to the shared registry, and the others read it there.
  - An owner discovers its consumers and their feeds from the registry, which replaces the deployment message and
    `/spark/etl/deploy`.
  - The registry has its own `Use…` choice and connection, separate from the module's own store: a RavenDB database
    `SparkModules`, a SQL Server or PostgreSQL database with its own migrations, or InMemory for tests.
  - First-use certificate pinning and the operator-driven rotation stay as they are.
  - **The guide recommends** a persistent registry, most simply a `SparkModules` database on a server the modules
    already use. InMemory is documented as tests-only, and a startup warning fires when the registry is InMemory
    outside `Development`.
  - In a mixed deployment, every module references the registry's provider package.
- **D12. SyncActions go on Messaging, asynchronously, and a refusal converges** (Q5, Q6).
  - The consumer saves locally and the user continues; the write-back is sent asynchronously. This is an intentional
    design: the consumer never waits for the owner, and concurrent write-backs are an accepted consequence.
  - Write-backs are enqueued in the edit's own commit (fixes F-B), coalesced per owner + row (D7). The recipient POSTs
    `/spark/sync/apply` and reads the per-action results (fixes F-A).
  - **A permanent refusal** (rights, validation, an unknown reference) fails the action for good. The owner re-sends
    its authoritative row, which reverts the consumer's copy (fixes F-G), and the editing user (`InitiatorId`) gets a
    notification. The re-send always goes through the consumer's HTTP apply endpoint (D9), **also on an ETL pair**: a
    refusal changes nothing on the owner, so ETL would never fire.
  - **A transient refusal** retries. Telling the two apart, per reason, is spike R6.
  - **UI:** the copy shows a *pending* badge while a write-back for it is unprocessed, read from the open coalesced
    message for its key, and *refused* with the owner's reason after a permanent refusal.
  - `SparkSyncAction`, `RetryNumerator`, the sweeper and `SparkSyncActions_ByStatus` go away (F-C goes with them).
- **D13. ETL or HTTP is chosen per pair of modules, by the flag, a fallback and a health check** (Q9).
  - ETL is used only when the owner runs on RavenDB, its licence reports `HasRavenEtl`, *and* the consumer runs on
    RavenDB, which the registry records. RavenDB ETL targets only RavenDB, so an ETL owner still pushes over HTTP to a
    SQL consumer.
  - If deploying ETL fails anyway, for any reason (licence, reachability, a certificate the consumer's server
    doesn't trust), the pair falls back to HTTP.
  - On each reconciliation tick the owner checks the ETL task's state, and whether reconciliation found differences.
    An erroring task, or a copy that drifts, also triggers the fallback.
  - Switching has hysteresis: ETL must be unhealthy for a while before the pair switches to HTTP, and healthy for a
    while before it switches back (spike R7). Each switch reconciles (D8), and removes the ETL task or stops the HTTP
    feed.
  - The mode per pair, and the reason for it, are written to the registry. This fixes F-D (a failed deploy is visible
    and falls back) and F-E (an unregistered feed removes its ETL task).
- **D14. Replication requires Messaging and a registry, nothing store-specific.** SPARK060 stops refusing it;
  AllFeatures, the template's `features.json`, the guides and the relational docs follow.
- **D15. A two-host test fixture.** Owner and consumer run as two Spark hosts in one test process, each with its own
  store, sharing one InMemory registry instance. The matrix:
  - RavenDB with ETL;
  - RavenDB without ETL (the machine licence, §2.4);
  - SQL Server, PostgreSQL, InMemory;
  - mixed pairs: an ETL owner with a SQL consumer, a SQL owner with a RavenDB consumer.

  CI's jobs take the new classes through the existing groups (CLAUDE.md, at most 20 jobs).

### Decided in the follow-up on mixed stores and stale echoes (owner, 2026-12-05)

The owner asked two things:
- whether a RavenDB module without ETL and a SQL Server module replicate both ways as reliably as two modules on the
  same store;
- that a test proves an edit synced back with a delay (5 s) never brings the old values back to either side (10 s
  later).

- **D16. A mixed pair runs the same path as any pair without ETL.** Both directions travel over HTTP as JSON deltas,
  Messaging runs inside each module's own store, and the registry is any store: two store types never talk to each
  other. Only a pair of RavenDB modules with ETL differs. What mixing puts at risk is **value fidelity**. A copy whose
  store can't hold the owner's value exactly makes reconciliation's digests differ forever, so it repairs the row on
  every tick and never converges. Hence:
  - **The copy's key kind follows its owner's.** Guid ids (`people/<32 hex>`) are the same on every store. A RavenDB
    owner with `[IdKind(Integer)]` produces `people/1-a`, with its node tag, which a SQL integer key can't hold. The
    analyzer of D10 checks the copy against the owner's projection, the key included.
  - **The copy's columns must hold every value the owner can produce:**
    - a `DateTime`, which reads back as UTC on SQL (SPARK066);
    - a decimal's scale;
    - a string's length;
    - null against absent.

    Spike R11 measures each, in both directions.
- **D17. Pending wins on the consumer (HTTP pairs).** The consumer doesn't apply an incoming push to attributes that
  have an unacknowledged write-back; the open coalesced message (D7) names them. Reconciliation skips rows with a
  pending write-back. This closes two holes:
  - an echo of an earlier write-back reverting a newer local edit;
  - reconciliation "repairing" an edit that hasn't reached the owner yet.
- **D18. A write-back carries base values, to filter, not to lock.** Each attribute carries the value it replaced, and
  the owner drops the attributes whose new value equals their base: the consumer didn't change them. A write-back from
  a raw write, which falls back to the full projection (D6), therefore can't put stale values on the owner. Otherwise
  the last write wins, as the owner accepted for concurrent write-backs (D12). The base never turns a concurrent edit
  into a refusal.
- **D19. On an ETL pair, a brief revert is accepted** (Q10). ETL replaces whole documents from the owner's server, so it
  can't respect D17. In the normal flow nothing shows: the owner applies the write-back within seconds, and ETL then
  replaces the copy with the same values. Only an owner edit to the same row during the pending window reverts the
  consumer's edit briefly, until the write-back lands. That is accepted; restricting ETL to read-only copies was
  rejected (§4).
- **D20. A push of the whole row is read when it is sent** (#808, Claude's, 2026-12-14; the owner had the fix made in
  PR #845 the same day). It holds for the three pushes that no write captured: reconciliation's repairs (D8), the revert
  after a refusal (D12), and the row a consumer is missing. Their message only names the row
  (`ReplicaPush.WholeRow`). The sender then loads it, and sends a delete when the row is gone.
  - **What was wrong.** These pushes read the row first and published it in a session of their own afterwards.
    Reconciliation even read every row of the collection, and then made up to two HTTP calls. An owner's edit that
    committed in between had its own push, created earlier than the repair but with newer values. Merging goes by the
    time a message was queued and created (D7), so the old values won. Sent one after the other, the copy got the new
    value and then the old one back. A row created in between was deleted on the copy, because the owner "lacked" it.
  - **Outside the tests too:** the copy kept the old value, or missed the row, until the next edit of it or the next
    reconciliation.
  - **Evidence.** CI run 49343650512 (A2): everything was handled within 30 ms, and the message that won was one that
    only `ReplicaPusher` publishes. The details are in #808. The messages' contents were not in the report, so the order
    of the two reads follows from the code. Each new pair reconciles right at its start, beside a test's first edits. That
    fits all failures in #808: the old Email (A2), and the copy that stayed away (A1, A6).
  - **Why it is right.** A consumer's queue is serial, and messages of one row never run beside each other (D7). So
    the row that is read is never older than what was sent before, and an edit that commits after the read has its own
    message behind this one.
  - **Merged with a captured change it stays a whole-row push,** before or after it, a delete included. The row that is
    read already holds what the other one carries.
  - **D5 stands.** An edit still travels as its attributes, with the values of the write. What §4 rejected is reading
    those at send time, because a write-back must carry the user's edit. A repair carries nobody's edit.
  - **The cost:** one read of the row per push that is sent. The messages are smaller, and reconciliation no longer
    holds all rows in memory while it compares.
  - **After a restart** such a push waits up to 10 s for the first look at the registry, and is sent again later if
    that takes longer. A revert published at that moment used to be dropped.
  - **Rejected:**
    - reading the row again right before publishing: it makes the gap smaller but doesn't close it;
    - comparing again after publishing: the copy would still show the old value for a moment;
    - letting a captured change always win from a repair when they merge: it does nothing for two that are sent one
      after the other.

## 4. Rejected

- **One subscription per consumer and type.** It gives a per-consumer cursor and order, but it exceeds RavenDB
  Community's 3 subscriptions per database, which is exactly the licence the HTTP path exists for. RavenDB subscriptions
  also deliver no deletes.
- **The consumer pulls "changes since" from the owner.** It needs readable tombstones for deletes. RavenDB has none for
  the client, and SQL keeps them for one day.
- **Sending state instead of deltas (Q1).** The owner prefers deltas: the pipeline knows exactly which attributes
  changed, in both directions.
- **Deltas whose values are read at send time (Q2, option B).** They need no Messaging change, but a write-back must
  carry the user's edit, not whatever the copy holds by the time it is sent. Coalescing in Messaging (D7) keeps write-time
  values and still converges.
- **Strict order with a blocked lane (Q2, option A).** One failing delta would freeze a consumer's whole copy.
- **A sequence number per row (Q2, option C).** It means a new stored counter on every source row, kept across delete
  and re-create, for a guarantee coalescing gives anyway.
- **Trusting the browser's `IsValueChanged` (Q3, option A).** A buggy client that flags nothing sends everything, and
  one that flags the wrong attributes makes the copy miss a change.
- **Refusing set-based writes on source types (Q4, option A).** It takes a working API away, and still leaves RavenDB's
  server-side expiry unsolved.
- **A synchronous write-back, and a 202 without a local save (Q5).** The consumer must never wait for the owner.
- **Keeping the consumer's refused edit (Q6, option C).** The copy would differ from its owner for good.
- **Fields of the consumer's own on a copy (Q7).** ETL would wipe them and HTTP would keep them, so a licence change
  would alter data.
- **Explicit peer configuration instead of the registry (Q8, option A).** It loses the self-registration that spares
  every module per-peer URLs and certificates.
- **A registry service over HTTP (Q8, option B)** adds a service and an availability concern. **A registry that stays
  on RavenDB (Q8, option C)** would still need a RavenDB server for an all-SQL deployment.
- **RavenDB SQL ETL into a SQL consumer** (`HasSqlEtl`). It is a second mechanism next to the one HTTP sync D2 asks
  for. It writes rows behind EF (around `Version` and the change stamp), and it needs the consumer's database
  credentials on the owner.
- **`ISparkChangeFeed` as the trigger.** It is not durable.
- **ETL only for copies the consumer can't edit (Q10, option C).** It would have made D17's guarantee hold on ETL pairs
  too. The owner accepts ETL's brief revert instead (D19): in the normal flow it changes nothing.
- **Re-applying pending values after an ETL overwrite (Q10, option B).** It only shrinks the window, through a watcher
  that isn't durable.
- **Base values as a lock (first-writer-wins).** It would refuse a concurrent edit, where the owner accepted that the
  last write wins (D18).

## 5. Risks

1. **Coalescing in Messaging's hot path (D7).** A wrong merge diverges a copy silently. Reconciliation (D8) catches the
   result, but the merges get a test per pair of operations on all four stores (spike R2).
2. **Digests that differ between stores (D8).** Owner and consumer may run different stores. Unless the projection is
   serialized canonically (`DateTimeOffset`, decimals, enums, null against absent), reconciliation would see
   differences that don't exist, or miss ones that do (spike R4).
3. **Staleness.** A write the hooks miss is stale until the next reconciliation, up to an hour by default, where ETL
   is near-instant.
4. **Two mechanisms on RavenDB.** ETL and HTTP must produce the same copy (D10, R9), and a switch must leave no gap
   and must not flap (D13, R7).
5. **Security.** The consumer's endpoint (D9) accepts writes from another module. It must be as strict as
   `/spark/sync/apply`: the certificate, the source module named by the type, and no write to a type the consumer
   does not replicate from that module.
6. **The registry in a mixed deployment (D11).** Every module needs the registry's provider package, and a registry
   schema change needs a migration that every module agrees on.
7. **CI budget.** The two-host matrix joins existing jobs; no new matrix entry.
8. **A reconciliation that never converges (D16).** A copy whose store can't hold an owner's value exactly is
   "repaired" on every tick. Beyond the analyzer, reconciliation should report a row it repaired on several
   consecutive ticks as a fidelity error, rather than repairing it forever.

## 6. Questions

Every question of the first draft is answered (plan §3, round 1):

| | Question | Answer |
|---|---|---|
| O1 | State or deltas? | Deltas (D5) |
| O2 | The consumer's edit before the owner accepts it | Saved locally, sent asynchronously; a refusal converges, with a badge and a notification (D12) |
| O3 | Writes around the pipeline | Captured; expiry replicates as data; reconciliation as the safety net (D6, D8) |
| O4 | Fields of the consumer's own on a copy | None: replicated means replicated (D10) |
| O5 | When a resync runs | Reconciliation: first registration, a projection change, a mode switch, hourly, on demand (D8) |
| O6 | Where peers and certificates live | The self-registering registry, made store-neutral (D11) |
| O7 | Detecting ETL | The flag, a fallback and a health check, with hysteresis (D13) |
| O8 | History on a replica write | It follows from D9 and D10: no consumer stamps; revisions follow the copy collection's opt-in |
| Q10 | ETL on a copy the consumer can edit | Allowed; a brief revert during a concurrent owner edit is accepted (D19) |
| — | Mixed stores (RavenDB without ETL ↔ SQL Server) | The same path as any pair without ETL; fidelity rules (D16) |
| — | Old values coming back after a delayed write-back | Pending wins (D17), base values filter (D18), and acceptance test A1 (plan §4) |

The parameters left to the spikes are:
- the set-based threshold (R3);
- the canonical digest (R4);
- permanent against transient refusals (R6);
- the hysteresis (R7);
- the fidelity rules between stores (R11).

## 7. Out of scope

- Several owners of one type, and conflict resolution between them: one type has one owner.
- Transactions across modules.
- #756 itself: HR's and Fleet's other RavenDB code.
- Replication between modules on different Spark versions: a no-backward-compatibility release moves all modules
  together.

## 8. Spike results (2026-12-05)

Each spike's evidence, and what was reduced, is in the plan (§2, "Outcome"). The parameters left to the spikes (§6)
came out as follows:
- **The set-based threshold (R3):** none. Set-based writes and raw session saves are not captured; reconciliation
  repairs them, hourly or on demand (`ISparkReplicationControl.ReconcileNowAsync`).
- **The canonical digest (R4):** SHA-256 of the projection's values written as JSON with sorted keys (`DateTime` as
  UTC, decimals in G29, enums as numbers), the first 16 bytes; 256 buckets on the first byte of SHA-256(id). A
  converged pair reconciles with no repairs between RavenDB, PostgreSQL and SQL Server (A3).
- **Permanent against transient refusals (R6):** permanent are access denied, a collection that accepts no write-back,
  validation and cancellation by the owner's rules, a disabled action, an unreadable value, and a missing row for an
  update; transient is everything else, the concurrency conflict included (`ChangeRefusal.IsPermanent`). A refusal's
  revert passes over the write-back it answers (`ReplicaChange.Reverts`), found by A5.
- **The hysteresis (R7):** two minutes of a failing task before falling back to HTTP, ten minutes of possible ETL
  before switching back, both options. Drift is two reconciliations in a row that repaired rows.
- **The fidelity rules between stores (R11):** a row repaired twice in a row is a fidelity error on the pair. The
  value matrix was not run.
