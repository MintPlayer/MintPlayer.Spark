# Replication on every store: PRD

Issue: [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766). It blocks HR's and Fleet's part of #756
([`apps_store_agnostic_PRD.md`](apps_store_agnostic_PRD.md) G11). It replaces the RavenDB-only design of
[`prd/PRD-Etl-Replication.md`](prd/PRD-Etl-Replication.md) and [`prd/PRD-cross-module-sync.md`](prd/PRD-cross-module-sync.md),
and keeps their security model ([`guide-replication-mtls.md`](guide-replication-mtls.md),
[`findings-replication-mtls.md`](findings-replication-mtls.md)). The spikes, milestones, grilling rounds and log are in
[`replication_any_store_plan.md`](replication_any_store_plan.md).

Status (2026-12-05): **investigated; nothing built.**
- **The investigation:** three read-only passes at master `6a49f632e` (the library as built, the neutral building
  blocks, and the decisions, tests and deployment that constrain the redesign), plus checks against the local RavenDB
  7.2.6 and SQL Server 2022 servers (§2.4).
- **Decided:** the owner's D1–D4 (§3).
- **Proposed:** the rest of §3. The open questions are in §6.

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
- the modules find each other without the shared `SparkModules` RavenDB database;
- SPARK060 stops refusing Replication on other stores;
- AllFeatures, the template and the guides follow;
- HR and Fleet replicate on every store.

## 2. Findings

### 2.1 How it works today

- **Declaring a copy.** The consumer's class carries
  `[Replicated(SourceModule, SourceCollection, EtlScript)]` (`ReplicatedAttribute.cs`), and `EtlScript` is required.
  It is RavenDB JavaScript, for example `loadToCars({ LicensePlate: this.LicensePlate, …, '@metadata': {'@collection':
  'Cars'} })`. The copy keeps the owner's document id. All three scripts in the repository are plain field copies.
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
  - `SyncActionSubscriptionWorker` POSTs it to the owner's `/spark/sync/apply`. Its attempts are a RavenDB counter
    (`RetryNumerator`); a sweeper and the static index `SparkSyncActions_ByStatus` re-arm retries (the #258 lesson:
    `now()` cannot gate a subscription).
  - The owner applies the change through `SyncActionHandler` as a `PersistentObjectOperation.Sync` save. That runs
    the normal `IDatabaseAccess` rights check for `Module:{Name}` (M11.1/M11.3).
  - The edit was already saved locally. The 202 "accepted for processing" design (`prd/PRD-cross-module-sync.md:240-248`)
    was never built.
- **Discovery** is a shared `SparkModules` RavenDB database: a second `DocumentStore`, `moduleInformations/{name}` with
  the URL and the certificate thumbprint pinned on first registration. Every call reads it; nothing caches it.
- **Store requirement:** `AddReplication` carries `[SparkRequiresStore(Subscriptions, Provider = RavenDb)]`
  (`SparkBuilderExtensions.cs:24,30`), so SPARK060 refuses it next to any other store. The RavenDB assumption is also
  written into:
  - AllFeatures (`SparkFullOptions.cs:17`; the generator emits `AddReplication` without a check);
  - the template (`features.json:152-161`, `"store": "RavenDB"`);
  - the guides;
  - 17 test files.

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
| Messaging | **Fits both directions** | One subscription for every queue (`MessageFeeder`), so it fits Community's cap. FIFO per queue at `MaxConcurrency = 1`, but a failed message is parked and the lane moves on (`MessageProcessor.cs:486-502`). Five attempts over ~1h12m, then dead-lettered; 7-day retention. Local to one database: nothing crosses modules by itself. |
| Durable after-commit interceptors (`IAfterSaveCommitted`, `IAfterDeleteCommitted`) | **The only neutral capture that includes deletes**: an outbox message in the write's own commit (`SparkInterceptorPipeline.cs:169-204`) | They see writes through the PersistentObject pipeline only. Raw session writes, `UpdateWhereAsync`/`DeleteWhereAsync` and the expiry sweep are missed. |
| Versions (`GetVersion`) | Optimistic concurrency within one store | Not comparable across stores: a change vector on RavenDB, and a `bigint` on SQL that restarts after a delete and re-create. |
| Tombstones | SQL only, read by the change feed | Kept **1 day**; no neutral read API; nothing readable on RavenDB. |
| `StreamAsync` | Every row of a type | No cut-off returned. On SQL it reads everything before yielding. |
| `ISparkAtomicValues`, `ISparkStoreLock` | Cursors, leases, compare-and-swap | Coordination only, not data. |
| mTLS client (`ReplicationHttpClientProvider`), `SyncActionHandler` | Reusable as they are | `IModuleDirectory` and the certificate validator read `SparkModules`. |

### 2.4 RavenDB licences, measured

- **The licence flag:** `GET /license/status` on the local server (7.2.6, Developer) returns `HasRavenEtl: true`. It
  also returns `HasSqlEtl` and `MaxNumberOfSubscriptionsPerDatabase: null`.
- **The client has no typed operation for it.** Raven.Client 7.2.7 has `LicenseLimitException` and `LicensedFeatures`,
  but no `GetLicenseStatusOperation`. Reading the flag is a raw `GET` through the request executor; the alternative is
  trying ETL and falling back on `LicenseLimitException` (spike R1).
- **Production** (coverage.mintplayer.com) runs **Community**: no ETL, 3 subscriptions per database. Running Developer
  in production was rejected (`decisions_messaging_and_project_automation.md:53`).
- **Tests:**
  - CI's `RAVENDB_LICENSE` secret is the Developer licence.
  - The machine-level `RAVENDB_LICENSE` on the owner's PC holds a licence **without ETL**. The embedded test server
    started with it is the ETL-less RavenDB the HTTP path needs, for free.
  - The local server on `:8080` and the local SQL Server 2022 (`localhost`, Windows authentication) are free for spikes
    (owner, 2026-12-05).

## 3. Design direction

### Decided by the owner (2026-12-05)

- **D1. RavenDB ETL stays the owner → consumer path when the licence has it.**
- **D2. Without ETL, an HTTP owner → consumer sync replaces it.** It is the same mechanism on every store and package.
- **D3. Consumer → owner is always SyncActions**, the same mechanism on every store.
- **D4. No backward compatibility.**

### Proposed

- **D5. A level-triggered push.**
  - The owner records *which row* changed (consumer, type, id), never what changed. The sender reads the row's current
    state when it sends, projects it, and POSTs it. A row that no longer exists is sent as a delete.
  - Duplicates, retries and reordering then converge on their own: a late send carries a newer state, never an older
    one. They only need one send in flight per consumer (D7).
  - Several changes to one row before it is sent collapse into one pending entry.
  - This rules out the failure that messaging's park-and-move-on would cause with deltas (§2.3).
- **D6. Capture.** The durable after-commit interceptors record a pending change in the same commit as the write,
  including soft and hard deletes. Writes to a source type that go around the pipeline would be missed silently:
  raw-session writes, set-based `UpdateWhere`/`DeleteWhere`, the expiry sweep. They either get captured at the session
  level, or refused on replicated source types (O3, spike R3).
- **D7. Transport is Messaging.**
  - One queue per consumer, `MaxConcurrency = 1`.
  - The recipient sends and is idempotent.
  - Retries never dead-letter a replication change, with a capped backoff: a consumer that is down catches up when it
    returns.
  - It adds no subscription, so Community's cap of 3 holds. That rules out one subscription per consumer and type
    (§4).
- **D8. Initial load and resync are a snapshot.**
  - The owner streams every row of the type to the consumer in pages, tagged with a resync generation.
  - Afterwards the consumer deletes the rows the generation did not contain, unless a push wrote them after the
    snapshot began.
  - It runs on the first registration, when the projection changes, on a switch between ETL and HTTP (D13), and on
    the consumer's request.
  - It is also the repair for anything a push could have missed (O5).
- **D9. The consumer applies a push through its own endpoint**, for example `/spark/replication/apply`.
  - It requires the module certificate of the module the type's `[Replicated]` names as its source.
  - It writes through the session, around the app's interceptors, as ETL does today, so it never echoes back as a
    write-back (F-H). A new operation name, `Replica`, keeps it apart from `Sync` (the owner applying a write-back).
- **D10. The consumer's class is the projection.**
  - Its members are the replicated fields, matched by name, with an optional rename.
  - The ETL script is generated from it for the RavenDB path, and `EtlScript` goes away.
  - Today's three scripts are plain field copies (spike R9 proves the generated ones equal them).
- **D11. Discovery without `SparkModules`.**
  - A module's configuration names the modules it talks to: URL and certificate.
  - A consumer registers its feeds with the owner over HTTP: types, projection, its store, its URL. The owner keeps
    the registrations in its own store.
  - The certificate pin moves from first-use-in-`SparkModules` to configuration, or to the owner's store (O6).
- **D12. SyncActions on Messaging.**
  - They are enqueued in the edit's own commit (fixes F-B), on one queue per owner, `MaxConcurrency = 1`.
  - The recipient POSTs `/spark/sync/apply` and reads the per-action results (fixes F-A):
    - a refused action fails for good, and the owner re-sends its authoritative row to that consumer (fixes F-G);
    - a transient failure retries.
  - `SparkSyncAction`, `RetryNumerator`, the sweeper and `SparkSyncActions_ByStatus` go away (F-C goes with them).
- **D13. ETL or HTTP is chosen per pair of modules.**
  - ETL is used when the owner runs on RavenDB with `HasRavenEtl`, *and* the consumer runs on RavenDB. RavenDB ETL
    targets only RavenDB, so an ETL owner still pushes over HTTP to a SQL consumer.
  - The owner decides at registration and records the mode.
  - A change of mode, for example a licence downgrade, deletes the ETL task or stops the HTTP feed, then resyncs (D8).
  - Detection is spike R1. This also fixes F-D (a failed ETL deploy falls back instead of going silent) and F-E (an
    unregistered feed removes its ETL task).
- **D14. Replication requires Messaging and nothing store-specific.** SPARK060 stops refusing it; AllFeatures, the
  template's `features.json`, the guides and the relational docs follow.
- **D15. A two-host test fixture.** Owner and consumer run as two Spark hosts in one test process, each with its own
  store. The matrix:
  - RavenDB with ETL;
  - RavenDB without ETL (the machine licence, §2.4);
  - SQL Server, PostgreSQL, InMemory;
  - mixed pairs: an ETL owner with a SQL consumer, a SQL owner with a RavenDB consumer.

  CI's jobs take the new classes through the existing groups (CLAUDE.md, at most 20 jobs).

## 4. Rejected

- **One subscription per consumer and type.** It gives a per-consumer cursor and order, but it exceeds RavenDB
  Community's 3 subscriptions per database, which is exactly the licence the HTTP path exists for. RavenDB subscriptions
  also deliver no deletes.
- **The consumer pulls "changes since" from the owner.** It needs readable tombstones for deletes. RavenDB has none for
  the client, and SQL keeps them for one day.
- **Delta messages (edge-triggered).** Messaging parks a failed message and moves on, so deltas would apply out of
  order. D5 sends state instead.
- **RavenDB SQL ETL into a SQL consumer** (`HasSqlEtl`). It is a second mechanism next to the one HTTP sync D2 asks
  for. It also writes rows behind EF (around `Version` and the change stamp), and it needs the consumer's database
  credentials on the owner.
- **`ISparkChangeFeed` as the trigger.** It is not durable.

## 5. Risks

1. **Silent gaps.** A write path that D6 does not capture leaves a copy stale with no error. R3 lists every write path
   of a source type and settles each one, and the snapshot (D8) is the safety net.
2. **Load.** The level-triggered sender loads the row once per send. Coalescing (D5) and batching per consumer bound
   that. R2 measures it.
3. **Two mechanisms on RavenDB.** ETL and HTTP must produce the same copy (D10, R9), and the switch must leave no gap
   (R7).
4. **Security.** The new consumer endpoint (D9) accepts writes from another module. It must be as strict as
   `/spark/sync/apply`: the certificate, the source module named by the type, and no write to a type the consumer
   does not replicate from that module.
5. **CI budget.** The two-host matrix joins existing jobs; no new matrix entry.

## 6. Open questions

Asked in the grilling rounds (plan §3); each answer becomes a decision here.

- **O1.** Does the HTTP path send state (D5), or deltas?
- **O2.** What does the consumer do with an edit before the owner accepts it? Options:
  - save it locally, as today;
  - refuse local edits and only forward them (202);
  - save it locally, then accept the owner's re-sent state on refusal (D12).
- **O3.** Writes around the pipeline on a source type: capture them at the session level, or refuse them?
- **O4.** Can a consumer keep fields of its own on a replicated type, or is the copy exactly the projection? ETL
  overwrites the whole document today.
- **O5.** When does a resync run besides registration and a projection change: on a schedule, on the consumer's
  request, after a backlog limit?
- **O6.** Where are a module's peers and certificate pins configured: `appsettings` only, or registered at runtime and
  kept in the owner's store?
- **O7.** How is ETL availability detected: read `/license/status`, try and fall back, or both? How often is it checked
  again?
- **O8.** Does History record a `Replica` write on the consumer?

## 7. Out of scope

- Several owners of one type, and conflict resolution between them: one type has one owner.
- Transactions across modules.
- #756 itself: HR's and Fleet's other RavenDB code.
- Replication between modules on different Spark versions: a no-backward-compatibility release moves all modules
  together.
