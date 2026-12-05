# Replication on every store: plan

Issue [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766). Branch `feat/766-replication-any-store`. The
findings, design and decisions are in [`replication_any_store_PRD.md`](replication_any_store_PRD.md).

## 1. Status (2026-12-05)

**Designed; nothing built.** D1–D15 are decided (PRD §3): D1–D4 by the owner up front, and the rest in grilling
round 1 (§3). Next come the spikes below, which run against:
- the local RavenDB on `:8080` (Developer licence);
- SQL Server 2022 on `localhost`;
- the embedded RavenDB with the machine's ETL-less licence;
- embedded PostgreSQL.

## 2. Spikes

Each spike ends with an entry in a new PRD section, "Spike results", with evidence: numbers, file:line, a red→green
test. A spike's code lives under the branch's spike folder and does not ship.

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

**Gates:**
- R10 comes first, since every other spike needs two hosts.
- R1, R3 and R9 are reading and measuring; they can run alongside it.
- R2 gates R5, R6 and R7, since they all ride on coalescing.
- R4 and R8 build on R10.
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
- **M5. SyncActions on Messaging** (D12, R6): F-A, F-B and F-C green; a refusal converges and notifies; the pending and
  refused badges in ng-spark.
- **M6. The HTTP push** (D5, D9, R5): the consumer's apply endpoint, the `Replica` operation, deltas over coalesced
  queues.
- **M7. Reconciliation** (D8, R4): the initial load, the schedule, on demand.
- **M8. Choosing ETL or HTTP per pair, and switching** (D13, R1, R7): F-D and F-E green.
- **M9. Packaging:**
  - SPARK060 relaxed (D14);
  - AllFeatures and the template's `features.json` without the store pin;
  - the guides (`guide-cross-module-sync.md`, `guide-replication-mtls.md`, `guide-relational-stores.md`) rewritten;
  - the old PRDs in `docs/prd/` marked superseded.
- **M10. The matrix and the apps:**
  - the two-host matrix of D15 in CI, joining existing jobs;
  - HR and Fleet on the new configuration;
  - their route snapshots regenerated;
  - #756's G11 closed.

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
