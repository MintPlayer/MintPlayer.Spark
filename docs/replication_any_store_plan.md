# Replication on every store: plan

Issue [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766). Branch `feat/766-replication-any-store`. The
findings, design and open questions are in [`replication_any_store_PRD.md`](replication_any_store_PRD.md).

## 1. Status (2026-12-05)

**Investigated; nothing built.**
- The owner's D1–D4 are decided.
- D5–D15 are proposed.
- O1–O8 go to grilling (§3).
- The spikes below run against the local RavenDB (`:8080`, Developer) and SQL Server 2022 (`localhost`), the
  embedded RavenDB with the machine's ETL-less licence, and embedded PostgreSQL.

## 2. Spikes

Each spike ends with an entry in a new PRD section, "Spike results", with evidence: numbers, file:line, a red→green
test. A spike's code lives under the branch's spike folder and does not ship.

| # | Question | Done when | Decides | Status |
|---|---|---|---|---|
| **R1** | **ETL availability.** Read `HasRavenEtl` through the client: a raw `GET /license/status` via the request executor, on an unsecured server and with a module certificate on a secured one (does a non-operator certificate get an answer?). On an ETL-less licence (the embedded server with the machine licence), which call fails, `PutConnectionStringOperation` or `AddEtlOperation`, and with what? Can a downgrade be noticed while running? | A probe answers correctly on the local Developer server and on the ETL-less embedded one; the failing call and its exception are recorded. | O7, D13 | open |
| **R2** | **The level-triggered push over Messaging** (D5, D7): a pending change per (consumer, type, id), coalesced; the recipient loads, projects and POSTs; `MaxConcurrency = 1`; retries never dead-letter. Fault injection: the consumer answers 500 at random, a slow consumer, two owner instances. | After 1,000 random writes and deletes on the owner, the consumer's copy equals the owner's projection, on SQL Server, RavenDB without ETL and InMemory. Sends per write are measured. | O1, D5, D7 | open |
| **R3** | **Capture completeness** (D6): every way an owner can write a source type: the PO pipeline, a raw `ISparkSession` save, `UpdateWhereAsync`/`DeleteWhereAsync`, the expiry sweep, a soft delete, a data migration. Which does `IAfterSaveCommitted`/`IAfterDeleteCommitted` see? What would capturing at the session level cost? | A table of write paths with seen or missed per store, and a red test for each missed one. | O3, D6 | open |
| **R4** | **Snapshot and resync** (D8): page the rows to the consumer under concurrent owner writes and deletes, then remove the leftovers. Does the generation rule ever resurrect a delete or drop a new row? | 50 runs with concurrent writes leave the copy equal to the owner, on SQL Server and RavenDB. | O5, D8 | open |
| **R5** | **Apply without an echo** (D9, F-H): the consumer's endpoint writes around the app's interceptors as a `Replica` operation. The round trip: HR edits a `Car`, the SyncAction reaches Fleet, Fleet's push comes back to HR. | The round trip settles in one cycle; no second SyncAction is created. History and audit fields behave as O8 decides. | O8, D9 | open |
| **R6** | **SyncActions on Messaging** (D12): enqueued in the edit's commit; the per-action results read; a refusal re-sends the owner's row to that consumer. Red tests first for F-A (207 marked done), F-B (a crash between commit and outbox) and F-C (the counter read). | F-A, F-B and F-C are red on today's code and green on the new one; a refused edit converges to the owner's state. | O2, D12 | open |
| **R7** | **Switching between ETL and HTTP** (D13): owner and consumer on RavenDB; ETL → HTTP when the licence loses ETL, HTTP → ETL when it gains it. ETL tasks are removed when a feed is unregistered (F-E). | Both switches leave the copy equal to the owner, with no window where an owner write is lost. The ETL task is gone after the switch or the unregistration. | D13 | open |
| **R8** | **Discovery and mTLS without `SparkModules`** (D11): the configuration shape for peers and pins; a consumer registering its feeds with the owner, kept in the owner's own store; HR ↔ Fleet in both directions. | HR and Fleet replicate both ways with no `SparkModules` database; a wrong certificate and an unknown module are refused (the existing `ModuleCertificateValidator` tests ported). | O6, D11 | open |
| **R9** | **The class as projection** (D10): generate the ETL script from the consumer's members. | The generated scripts for `Car`, `Person` and `Company` produce the same documents as today's hand-written ones, compared document by document. | O4, D10 | open |
| **R10** | **The two-host fixture** (D15): two Spark hosts in one test process, each on its own store, talking over the in-memory test server with module certificates. | One HR ↔ Fleet round trip on each pair of the matrix; the per-class cost is measured. | D15 | open |

**Gates:**
- R10 comes first, since every other spike needs two hosts.
- R1, R3 and R9 are reading and measuring only; they can run alongside it.
- R2, R4, R5 and R6 build on R10.
- R7 needs R1 and R2.

## 3. Grilling rounds

### Round 1: the owner (2026-12-05)

Pending: O1–O8 of the PRD, one question at a time.

## 4. Milestones

Each milestone keeps RavenDB with ETL green at every commit. Tests run once at the end of the milestone, on the
classes it touches.

- **M0. Decisions:** grilling round 1; O1–O8 recorded in the PRD.
- **M1. The fixture and red tests:** R10's two-host fixture; red tests for F-A, F-B, F-C, F-D and F-E on today's code.
- **M2. Projection and discovery:**
  - the consumer's class as the projection (D10);
  - `EtlScript` removed, the ETL script generated from the class;
  - peers and certificates from configuration, feeds registered at the owner (D11);
  - `SparkModules` gone.
- **M3. SyncActions on Messaging** (D12): F-A, F-B and F-C green; a refusal converges.
- **M4. The HTTP push:** capture (D6), transport (D7), the consumer's apply endpoint (D9), level-triggered sends (D5).
- **M5. Snapshot and resync** (D8).
- **M6. Choosing ETL or HTTP per pair, and switching** (D13); F-D and F-E green.
- **M7. Packaging:**
  - SPARK060 relaxed (D14);
  - AllFeatures and the template's `features.json` without the store pin;
  - the guides (`guide-cross-module-sync.md`, `guide-replication-mtls.md`, `guide-relational-stores.md`) rewritten;
  - the old PRDs in `docs/prd/` marked superseded.
- **M8. The matrix and the apps:**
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
