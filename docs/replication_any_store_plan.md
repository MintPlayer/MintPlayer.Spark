# Replication on every store: plan

Issue [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766). Branch `feat/766-replication-any-store`. The
findings, design and decisions are in [`replication_any_store_PRD.md`](replication_any_store_PRD.md).

## 1. Status (2026-12-05)

**Built, in one pull request (M1–M10).** D1–D19 are decided (PRD §3): D1–D4 by the owner up front, D5–D15 in grilling
round 1, and D16–D19 in its follow-up (§3). The spikes ran as the tests of their milestones (§2 gives each one's
evidence and what was reduced), and acceptance tests A1–A5 pass on every pair run locally:
- RavenDB ↔ RavenDB over HTTP and through ETL;
- PostgreSQL ↔ RavenDB, in both directions (D16's mixed pair);
- SQL Server ↔ RavenDB on CI's SQL Server leg, the same classes.

The deviations from the design are listed in the log (§5, 2026-12-05 "implementation").

## 1a. Implementation design (2026-12-05)

The decisions mapped onto the code. The owner asked for every spike and milestone in one pull request, so the spikes
run as the first test of each milestone rather than as throwaway code.

- **Coalescing (D7) is applied when a message is processed, not when it is broadcast.**
  - A message carries `SparkMessage.CoalesceKey` (`BroadcastOptions.CoalesceKey`), and its type has an
    `IMessageCoalescer<T>`.
  - Before the handlers run, the processor queries the open messages (Pending, Failed or Processing) with the same
    queue and key.
  - An unclaimed one, or one this process claimed but hasn't started (`MaxConcurrency = 1`), is merged in `QueuedAtUtc`
    order into the message about to run. It is then marked `Superseded`, a terminal status of its own.
  - A message another process holds (in flight, or a dead host's claim that hasn't been reclaimed yet) defers the
    message about to run by a short delay, charging no attempt. A newer message can therefore never be applied before
    an older one that is still in flight.
  - **Why not at broadcast:** the broadcast is in the user's commit (`EnqueueAsync`), where a version check on another
    message would roll the user's write back on a clash (#467 S13). The processor's own session has no such
    constraint, and a failed message is merged by the next message for its key, which is D7's failure hook.
  - On RavenDB the query waits for its index (`Query<T>(TimeSpan)`), so it sees every committed message.
  - Queues named `spark-replication.*` are allowed without a declaration: lanes are created on demand in the single
    subscription.
- **The registry (D11) is a module's `ISparkAtomicValues` on a store of its own.**
  - `SparkReplicationOptions.UseRegistry(spark => spark.UseSqlServer(…))` builds that store in a child service
    container through the ordinary provider call. `UseInMemoryRegistry(name)` is a process-wide dictionary for tests.
  - Compare-and-swap values need no app schema on any store. Relational keeps them in a framework table, and a new
    `ISparkStoreBootstrap` creates the database and the framework tables, never the app's migrations.
  - **Keys:**
    - `spark-replication/modules/{name}`: name, URL, pinned thumbprint, store provider (and RavenDB URLs/database),
      feeds with their projections, boot epoch;
    - `spark-replication/index`: the module names;
    - `spark-replication/pairs/{owner}/{consumer}`: the mode with its reason and hysteresis counters.
- **Capture (D5, D6, D12)** is a `Finalize`-stage before-interceptor, which can store side documents in the save's
  scoped session (`IBeforeSave` docs).
  - It computes the diff of `SaveContext.Before` against `Entity` over the projection, and enqueues a write-back (on a
    consumer) or a push per HTTP consumer (on an owner) through `EnqueueAsync`, in the save's own commit (fixes F-B).
  - History's diff (`HistoryInterceptor.ChangedAttributes`) moves to a core helper that both share.
  - Deletes use `IBeforeDelete` the same way.
- **Messages:**
  - `ReplicaWriteBack`: key `wb|{owner}|{collection}|{id}`, queue `spark-replication.writeback.{owner}`.
  - `ReplicaPush`: key `push|{consumer}|{collection}|{id}`, queue `spark-replication.push.{consumer}`.

  Both carry a kind (Upsert, Update, Delete), the changed values, and for a write-back the base values (D18) and the
  initiator.
- **Endpoints:**
  - `/spark/sync/apply` (owner): per-action results, with a permanent refusal told apart from a transient one (fixes
    F-A). On a permanent refusal the owner pushes its row back over HTTP (D12).
  - `/spark/replication/apply` (consumer): a `Replica` write through the session, around the app's interceptors (D9).
    It drops the attributes that have an open write-back for the row (D17).
  - `/spark/replication/digest` (consumer): bucket digests and per-row digests for reconciliation.
- **Reconciliation (D8)** is run by the owner. It asks the consumer for its bucket digests (256 buckets on the first
  byte of SHA-256(id)), then per-row digests for the buckets that differ. It then enqueues full pushes and deletes. The
  canonical form normalises `DateTime` to UTC, decimals to G29 and enums to numbers, and sorts keys.
- **The pending and refused badges (D12)** are page notifications on the copy (`PersistentObject.AddNotification`, set
  by an `IAfterLoad` interceptor from the open or dead-lettered write-backs of the row). ng-spark already shows page
  notifications, so it needs no change. A refusal also calls `ISparkReplicationEvents.OnWriteBackRefusedAsync`, which an
  app implements to notify the initiator. Replication does not reference Notifications: unrelated packages stay
  uncoupled.
- **The feed manager (D13)** runs on the owner as a hosted loop. It reads the registry and decides the mode per pair:
  ETL when both sides are on RavenDB and `GET /license/status` reports `HasRavenEtl`. It deploys or removes the
  generated ETL task, checks its state, reconciles, applies the hysteresis, and records the mode.

## 2. Spikes

Each spike ends with an entry in a new PRD section, "Spike results", with evidence: numbers, file:line, a red→green
test. With everything in one pull request, a spike's evidence is the test that runs it.

| # | Question | Done when | Decides | Status |
|---|---|---|---|---|
| **R1** | **ETL availability.** Read `HasRavenEtl` through the client: a raw `GET /license/status` via the request executor, on an unsecured server and with a module certificate on a secured one (does a non-operator certificate get an answer?). On an ETL-less licence (the embedded server with the machine licence), which call fails, `PutConnectionStringOperation` or `AddEtlOperation`, and with what? How does an erroring ETL task show in its ongoing-task state? | A probe answers correctly on the local Developer server and on the ETL-less embedded one; the failing call, its exception and an erroring task's state are recorded. | D13 | open |
| **R2** | **Coalescing in Messaging** (D7): `CoalesceKey`, `IMessageCoalescer<T>`, the `Superseded` status, the pointer from (queue, key) to the open message, the broadcast and failure hooks, a version check on the message document alone. Then a replication delta stream over it, with fault injection: the consumer answers 500 at random, a slow consumer, two owner instances. | Every merge pair (insert/update/delete × insert/update/delete) has a test on RavenDB, InMemory, SQL Server and PostgreSQL. After 1,000 random writes and deletes on the owner, the consumer's copy equals the owner's projection on each store. A key clash never rolls back the caller's write. | D5, D7 | open |
| **R3** | **Capture completeness** (D6): every way an owner can write a source type: the PO pipeline, a raw `ISparkSession` save, `UpdateWhereAsync`/`DeleteWhereAsync`, the expiry sweep, a soft delete, a data migration. Moving History's Before/After diff into core. Set-based capture with its ids in one transaction, and the threshold above which a set-based write leaves the work to reconciliation. | A table of write paths, captured or left to reconciliation, per store, with a red→green test for each. The threshold is measured. | D6 | open |
| **R4** | **Reconciliation** (D8): a canonical serialization of the projection, so that digests from RavenDB, SQL Server, PostgreSQL and InMemory agree for the same values (`DateTimeOffset`, decimals, enums, null against absent). Digests per id range; descending into ranges that differ; deleting leftovers. | The digests of 10,000 rows on every pair of stores agree. 50 runs with concurrent owner writes leave the copy equal to the owner. The cost of a reconciliation with no differences is measured on SQL Server and RavenDB. | D8 | open |
| **R5** | **Apply without an echo** (D9, F-H): the consumer's endpoint writes around the app's interceptors as a `Replica` operation. The round trip: HR edits a `Car`, the write-back reaches Fleet, Fleet's push comes back to HR. Revisions on the copy follow its collection's opt-in. | The round trip settles in one cycle; no second write-back is created; a revision is written on the copy exactly when its collection opted in, on RavenDB and SQL. | D9 | open |
| **R6** | **SyncActions on Messaging** (D12): enqueued in the edit's commit; the per-action results read; a permanent refusal re-sends the owner's row and notifies the initiator. Each refusal reason classified as permanent or transient. The pending and refused badge read from the open message. Red tests first for F-A (207 marked done), F-B (a crash between commit and outbox) and F-C (the counter read). | F-A, F-B and F-C are red on today's code and green on the new one; a refused edit converges to the owner's state; a table of reasons with their class. | D12 | open |
| **R7** | **Switching between ETL and HTTP** (D13): owner and consumer on RavenDB; ETL → HTTP when the licence loses ETL or the task errors, HTTP → ETL when it is healthy again; the hysteresis; ETL tasks removed when a feed is unregistered (F-E). | Both switches leave the copy equal to the owner, with no window where an owner write is lost. A task that errors for less than the hysteresis does not switch. The ETL task is gone after a switch or an unregistration. | D13 | open |
| **R8** | **The store-neutral registry** (D11): a second Spark store with its own provider and connection; the registry model (name, URL, certificate, store type, replicated entities with projections, the mode per pair); its migrations on SQL; first-use pinning kept; HR ↔ Fleet in both directions, each on a different store, sharing one registry. | HR and Fleet replicate both ways through a registry on PostgreSQL and on RavenDB. A wrong certificate and an unknown module are refused (the existing `ModuleCertificateValidator` tests ported). The InMemory warning fires outside `Development`. | D11 | open |
| **R9** | **The class as projection** (D10): generate the ETL script from the consumer's members; the analyzer that refuses a member with no source property. | The generated scripts for `Car`, `Person` and `Company` produce the same documents as today's hand-written ones, compared document by document. The analyzer fires on an extra member. | D10 | open |
| **R10** | **The two-host fixture** (D15): two Spark hosts in one test process, each on its own store, talking over the in-memory test server with module certificates, sharing one InMemory registry instance. | One HR ↔ Fleet round trip on each pair of the matrix; the per-class cost is measured. | D15 | open |
| **R11** | **Fidelity between stores** (D16). A matrix of values round-tripped RavenDB → SQL Server and SQL Server → RavenDB (and PostgreSQL both ways): `DateTime` of each `Kind`, `DateTimeOffset`, decimals at several scales, long strings, enums and `[Flags]`, nested value objects and lists, null against absent, Guid, Integer and Natural ids, including RavenDB's `1-a`. Which values a copy's store can't hold exactly, and whether the analyzer can predict each one from the owner's projection. | Per value: equal after the round trip, or refused by the analyzer before the first sync. The digests agree on both sides for every accepted value. A row that would be repaired forever is reported as a fidelity error (PRD risk 8). | D16 | open |

**Outcome (2026-12-05).** Each spike's evidence is a test in `tests/MintPlayer.Spark.Tests` unless named otherwise. The
sizes the table asks for in R2 and R4 (1,000 random writes, 10,000 rows, 50 runs) are stress runs, which the owner's
standing rule keeps off this machine; they ran at the sizes below instead.

| # | Result |
|---|---|
| R1 | **Done.** `EtlFeeds.IsAvailableAsync` reads `HasRavenEtl` from `GET /license/status` through a custom `IServerOperation<bool>`: true on the local Developer server and on CI's licence, where the ETL acceptance class and the E2E `CrossModuleSyncTests` deploy a task. A failing task shows through `GetOngoingTaskInfoOperation` as `TaskState: Disabled` or a non-empty `Error` (`EtlFeeds.CheckAsync`; the R7 test disables one). **Not run:** an ETL-less licence, so which call fails there is not recorded; the owner reads the flag first and never deploys without it. |
| R2 | **Done, reduced.** Coalescing is Messaging's own feature (`Messaging/CoalesceTests`, provider-neutral, so all four stores on CI). Every merge rule of `ReplicaChange.Merge` has a unit test (`ReplicationRulesTests`). The delta stream runs under delays in A1–A4. **Not run:** 1,000 random writes with fault injection. |
| R3 | **Done, reduced.** Captured: the save pipeline (`IBeforeSave`/`IBeforeDelete` at `Finalize`, a soft delete as a save) and `IDatabaseAccess`'s unchecked writes (`ISparkUncheckedWriteObserver`, in the same commit). Left to reconciliation: raw `ISparkSession` saves, `UpdateWhereAsync`/`DeleteWhereAsync`, the expiry sweep and data migrations. **Not measured:** a set-based threshold, since set-based writes are not captured. |
| R4 | **Done, reduced.** The canonical row digest and the bucket digests have unit tests (`ReplicationRulesTests`); A3 reconciles a converged pair and asserts nothing is repaired, on RavenDB ↔ RavenDB, PostgreSQL ↔ RavenDB and SQL Server ↔ RavenDB. **Not run:** 10,000 rows, 50 runs, the cost of an idle reconciliation. |
| R5 | **Done.** The round trip settles (A1–A4), and A2 asserts no second write-back follows the owner's echo. **Not tested:** revisions on the copy. |
| R6 | **Done.** A refused write-back reverts the copy within seconds and is recorded (A5, on HTTP and ETL pairs). Writing it found a race: the owner's revert can arrive while the refused write-back is still `Processing`, and D17 then skipped it (fixed: `ReplicaChange.Reverts`, §5). **Not run:** F-A, F-B and F-C red on the old code, which this pull request replaces; the new code has no path for them (results per change, the enqueue in the write's commit, no counter). |
| R7 | **Done for ETL → HTTP.** `A_failing_etl_task_falls_back_to_http_without_losing_the_writes_it_missed`: a disabled task, a write it misses, the switch after the hysteresis, the task removed, the write reconciled. **Not tested:** the switch back to ETL (10 minutes by default). |
| R8 | **Done.** `ReplicationRegistryStoreTests` builds the registry on the run's database type (RavenDB, SQL Server, PostgreSQL on their CI legs): two modules see each other, the thumbprint pin holds, ten concurrent pair updates all land. The E2E hosts run HR ↔ Fleet on a RavenDB registry. **Not tested:** the InMemory warning. |
| R9 | **Done, with a deviation.** The ETL script is generated from the copy (`EtlScript`, unit-tested, quoting included). The analyzer became a runtime check (§5). |
| R10 | **Done.** `Replication/Acceptance/ReplicationPair`: two `SparkEndpointFactory` hosts, an in-memory registry, Production certificate mode with self-signed certificates over `TestServer.CreateHandler`. Cost: the embedded RavenDB's start (about 20 s, once per process), then 1–8 s per test, and 15 s for A1's sampling. |
| R11 | **Reduced.** The acceptance tests carry strings and Guid ids between stores, and a row repaired twice in a row is reported as a fidelity error on the pair (`PairState.FidelityErrors`). **Not run:** the value matrix (`DateTime` kinds, decimals, long strings, nested values, integer ids). |

**Gates:**
- R10 comes first, since every other spike needs two hosts.
- R1, R3 and R9 are reading and measuring; they can run alongside it.
- R2 gates R5, R6 and R7, since they all ride on coalescing.
- R4, R8 and R11 build on R10.
- R7 needs R1, R2 and R4.

## 3. Grilling rounds

### Round 1: the owner (2026-12-05)

Before the round, the owner set D1–D4 (in #766): ETL when the licence has it, an HTTP sync otherwise and on every
other store, SyncActions everywhere, no backward compatibility.

- **Q1, state or deltas → deltas.** "The frontend and middleware can know full-well what properties/attributes have
  changed on the PersistentObject", so both directions patch only what changed (D5).
- **Q2, when a delta's values are read.** The owner asked whether Messaging could invalidate failed messages by a key.
  - The answer: yes, but invalidating alone loses data, because deltas carry different attributes. It must supersede
    *and merge*, with two hooks: at broadcast and at failure. The facts that make it moderate rather than infeasible:
    one document per message, a `HandlerExecution` per recipient, keys already used as ids for deduplication, and one
    place where failures park. The hurdle: `EnqueueAsync`'s rule (#467 S13).
  - The owner chose **D: coalescing by key in Messaging** (D7).
- **Q3, where the delta comes from → B, a server-side diff.** The owner added that the browser's flags would also do,
  since a signed-in user who tampers with a request can write only what the framework already lets them write
  (`AttributeWriteShield`) (D6).
- **Q4, writes around the pipeline.** The owner confirmed the understanding: with ETL, every change to a source
  document flows, whatever made it; without it, only hooked paths do. They asked for the most robust option.
  - Chosen: hooks for speed (set-based writes captured, expiry replicated as data), plus **reconciliation** as the
    safety net, so correctness no longer depends on every path being captured (D6, D8).
- **Q5, the consumer's edit → A, save locally and sync back asynchronously.** "We can't let the consumer-module
  (replicator) wait for the change to be committed to the owner database. That was an intentional design choice."
  Concurrent write-backs are an accepted consequence. A *pending* badge is welcome as a small nit (D12).
- **Q6, a refused write-back → A.** It converges to the owner's row, with a *refused* badge and a notification (D12).
- **Q7, the copy's own fields → none.** "Replicated = Replicated": a replicated document never carries fields that
  aren't in the source (D10).
- **Q8, discovery without `SparkModules`.**
  - The first recommendation, explicit peer configuration, was **rejected by the owner**. The self-registering registry
    is the design: a module boots and reports its URL, name and replicated entities to a shared database, which spares
    app authors per-peer configuration. Giving it up is "a severe step back".
  - The registry was only ever a problem for being a *RavenDB* database. The registry therefore stays and becomes a
    second Spark store on any provider (A).
  - On InMemory: it is not shared between processes, so it is for tests only, with a startup warning elsewhere. The
    owner: a persisting store is needed, and other developers should get a recommendation (D11).
- **Q9, detecting ETL → C:** the flag, a fallback on any failure, and a health check through reconciliation, with
  hysteresis (D13).
- **O8** (History on a replica write) was not asked; it follows from D9 and D10.

### Round 1, follow-up: mixed stores and stale echoes (owner, 2026-12-05)

- **The owner asked** whether a RavenDB module without ETL and a SQL Server module replicate both ways as reliably as
  two modules on the same store.
  - **Answer:** yes, by construction. It is the same path as any pair without ETL, and two store types never talk to
    each other.
  - **The risk is value fidelity:** ids (RavenDB's `1-a` against a SQL integer key), UTC `DateTime`s, decimal scale,
    string length, null against absent. A value a copy can't hold makes reconciliation repair it forever. That became
    D16 and spike R11.
- **The owner asked for a test:** an edit on the consumer, synced back with a 5 s delay, must never bring the owner's
  old values back to the consumer 10 s later, and the same in the other direction.
  - Walking it through the design found four ways old values could come back:
    1. an echo reverting a newer edit;
    2. reconciliation during the pending window;
    3. ETL replacing the whole document during the pending window;
    4. a full-projection write-back overwriting the owner.
  - 1 and 2 are closed by "pending wins" (D17), and 4 by base values that filter (D18). The test is acceptance test A1
    (§4).
- **Q10, ETL on a copy the consumer can edit → A, accept the brief revert.** "The owner module processes the
  sync-action and updates its entity within seconds. Then the etl script kicks in again and updates the replicated
  document, but that won't result in changes in normal situations" (D19).
- **Filled in without a question, open to correction:**
  - a refusal converges over the HTTP apply endpoint even on an ETL pair, because a refusal changes nothing on the
    owner, so ETL would never fire (D12);
  - base values filter and never lock, keeping last-writer-wins for concurrent write-backs (D18).

## 4. Milestones

Each milestone keeps RavenDB with ETL green at every commit. Tests run once at the end of the milestone, on the
classes it touches.

- **M1. The fixture and red tests:** R10's two-host fixture; red tests for F-A, F-B, F-C, F-D and F-E on today's code.
- **M2. Coalescing in Messaging** (D7, R2): a generic Messaging feature with its own tests on all four stores, usable
  without Replication.
- **M3. The registry and the projection:**
  - the store-neutral registry (D11, R8);
  - the consumer's class as the projection, with its analyzer (D10, R9);
  - `EtlScript` removed, the ETL script generated;
  - the deployment message and `/spark/etl/deploy` replaced by discovery through the registry.
- **M4. Capture** (D6, R3): the Before/After diff in core, raw-session and set-based capture, expiry as data.
- **M5. SyncActions on Messaging** (D12, D18, R6):
  - F-A, F-B and F-C green;
  - base values that filter;
  - a refusal converges over HTTP, on ETL pairs too, and notifies;
  - the pending and refused badges in ng-spark.
- **M6. The HTTP push** (D5, D9, D17, R5): the consumer's apply endpoint, the `Replica` operation, deltas over
  coalesced queues, and "pending wins".
- **M7. Reconciliation** (D8, R4): the initial load, the schedule, on demand.
- **M8. Choosing ETL or HTTP per pair, and switching** (D13, R1, R7): F-D and F-E green.
- **M9. Packaging:**
  - SPARK060 relaxed (D14);
  - AllFeatures and the template's `features.json` without the store pin;
  - the guides (`guide-cross-module-sync.md`, `guide-replication-mtls.md`, `guide-relational-stores.md`) rewritten;
  - the old PRDs in `docs/prd/` marked superseded.
- **M10. The matrix and the apps:**
  - the two-host matrix of D15 in CI, joining existing jobs, with the acceptance tests below on every pair;
  - HR and Fleet on the new configuration;
  - their route snapshots regenerated;
  - #756's G11 closed.

### Acceptance tests

They run on every pair of D15's matrix, including RavenDB without ETL ↔ SQL Server. Each checks continuously, not
just at the end. Each also asserts the positive outcome, because a "never" check passes when nothing works at all (the
#258 lesson).

- **A1. No old values after a delayed write-back.** The consumer edits `Person.Email`; the write-back is delayed 5 s
  by a handler on the HTTP client.
  - **Asserted:** the owner's `Email` becomes the new value. For 15 s after the edit, a sample every 100 ms shows the
    consumer's copy never holding the old value again.
  - **On an ETL pair:** the same, without a concurrent owner edit (D19).
- **A2. The same, in the other direction.** The owner edits `Person.Email` while a write-back from the consumer for
  another attribute (`Phone`) is delayed 5 s.
  - **Asserted:** the owner's new `Email` reaches the consumer and stays there. The delayed write-back changes only
    `Phone` on the owner, never `Email` back to its old value (D18).
- **A3. A raw write on the consumer.** A full-projection write-back carries a stale value for an attribute the owner
  changed meanwhile.
  - **Asserted:** the owner keeps its newer value, and the copy converges to it (D18).
- **A4. A concurrent edit of the same attribute.** Owner and consumer both change `Email`.
  - **Asserted:** both sides converge on the last write to reach the owner, with no flapping afterwards (D12, D17). On
    an ETL pair a brief revert is allowed, but the end state is the same (D19).
- **A5. A refusal on an ETL pair.** The owner refuses a write-back.
  - **Asserted:** the consumer's copy reverts to the owner's row through the HTTP apply endpoint, within seconds, not
    at the next reconciliation (D12).
- **A6 and A7** came later: a refused delete (#756), and a consumer's edit that commits while an owner's change is being
  applied (D17). They are described at the tests.
- **A8. An edit and a new row while a reconciliation compares** (#808). The owner's rows have been read; then one row is
  edited and another is created, and the copy has both before the comparison.
  - **Asserted:** the reconciliation sends both again (two repairs), and the copy keeps the new value and the new row
    (D20). A row that the owner really lacks is still deleted on the copy.

## 5. Log

- **2026-12-05: investigation.** Three read-only passes at master `6a49f632e`:
  - the library's components;
  - the neutral building blocks;
  - the decisions, tests and deployment.

  Then checked by hand:
  - F-A, F-B and the subscription cap (`MessageFeeder.cs:15-21`), by reading the code;
  - the local RavenDB's `/license/status` (`HasRavenEtl: true` on Developer);
  - that the client has no typed licence-status operation;
  - the local SQL Server's edition.
- **2026-12-05: grilling round 1** (§3). Nine questions; D5–D15 decided. Facts checked during the round:
  - Messaging's message model, deduplication and parking (Q2);
  - History's server-side diff and `AttributeWriteShield` (Q3);
  - that all three copies match their scripts (Q7);
  - the registry's RavenDB coupling (Q8).
- **2026-12-05: the follow-up on mixed stores and stale echoes** (§3). It added D16–D19, spike R11 and acceptance
  tests A1–A5. Checked during it: the `Id<T>` representation (`collection/key`; Guid keys equal on every store; Integer
  keys carry RavenDB's node tag, `1-a`, per `Id.cs:121`).
- **2026-12-05: implementation** (M1–M10, one pull request, as the owner asked). §2 "Outcome" has each spike's
  evidence. Deviations from the design, each with its reason:
  - **M1's red tests on today's code were not written.** The old SyncAction pipeline is removed by this same pull
    request, so a red test against it would have been deleted with it. The acceptance tests (A1–A5) are the
    regression tests instead.
  - **D10's analyzer is a runtime check.** An analyzer in the consumer can't see the owner's source type, which lives
    in another module's assembly. The owner checks each registered projection against its own type instead, and records
    a missing property as an error on the pair and feeds that copy nothing (`FeedManager.PlanAsync`).
  - **F12 is kept:** before feeding a collection, the owner checks the consumer's `Replicate/{collection}` right in its
    own `security.json`, as the module would be authorized on a request (`FeedAuthorization`). The design had dropped
    it with the deploy endpoint; without it, any registered module could copy any collection.
  - **D17 is applied by the consumer's apply endpoint,** so it covers reconciliation's full rows as well: no separate
    "skip rows with a pending write-back" in the reconciler.
  - **A refusal's revert passes over the write-back it answers.** A5 found that the owner's revert push could arrive
    while the refused write-back was still `Processing` on the consumer, so D17 skipped the revert and the copy kept
    the refused value until the next reconciliation. A push of the owner's row after a refusal carries
    `ReplicaChange.Reverts`, and the consumer's apply then ignores the open message being processed, never a newer
    pending one. `IOpenMessages` reports whether each open message is being processed (`SparkOpenMessage<T>`).
  - **Drift (D13)** is two consecutive reconciliations that repaired rows, the second one after the ETL hysteresis;
    the pair's `DriftSinceUtc` keeps the first so the condition can't reset itself.
  - **R3's scope:** set-based writes and raw session saves are left to reconciliation, not captured (§2).
  - **The initial load over HTTP is one push per row,** coalesced per row like any other, rather than a batched
    transfer.
  - **The module thumbprint is SHA-256** wherever it is computed (the validator always compared SHA-256; the feed
    manager read `X509Certificate2.Thumbprint`, which is SHA-1).
  - **A module's copies are the `[Replicated]` types of its own model** from another module; a scanned assembly may
    hold other modules' copies (a shared library, a test assembly with two hosts). A copy is never offered as a source.
  - **Found along the way, the SQL providers' second migration** (#536's scaffolder). SqlDemo's first migration after
    M2's columns recreated every table, while the summary printed only the two `AddColumn`s. Spark processed the last
    snapshot for its summary and its guard, and EF's scaffolder then read the same, finalized instance as "no previous
    model" (dotnet/efcore#36016 again). Each read now gets its own instance;
    `RelationalSchemaScaffolderTests.A_second_migration_holds_only_the_change` was red on both providers before the fix.
  - **Test entity:** the acceptance tests use `Contact`, not `Person`. Core's `SyncActionHandler` caches a collection's
    type in a static dictionary, and other hosts of the test assembly own a `People` collection of another type.
- **2026-12-14: the failures that came and went on CI (#808)** had one cause: a repair could be older than an edit sent
  before it. Found through the messages that a failing wait has listed since PR #845, and fixed there (D20, A8).
