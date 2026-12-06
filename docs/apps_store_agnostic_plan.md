# Every app on the store-neutral surface: plan

Issue [#756](https://github.com/MintPlayer/MintPlayer.Spark/issues/756). Branch `feat/756-apps-store-agnostic`. The
findings, design and open questions are in [`apps_store_agnostic_PRD.md`](apps_store_agnostic_PRD.md).

## 1. Status (2026-12-06)

**Every spike done (A1–A5, A7–A10), M1 done (the framework), M2 done (SparkId, DemoApp, QnA), M2b done
(`apps/Readings`, Replication on PostgreSQL), M3 done (HR, Fleet), M4 done (the template), M5 done (MintPlayer), M6
done (SeoTester), M7 done (Mercator), M8 done (CodeCoverage) but for its tests, and M9 done (the close-out). M8j had
stopped short; its rest, M10, moves to its own issue and pull request, #777 (owner, 2026-12-06; PRD D16).** The PRD
records the inventory of every app (§2.1), the
neutral replacement for each RavenDB construct (§2.2), eleven framework gaps (§2.3) and the spike results (§9).

- **Decided in grilling round 1 (§3):** O1 (portability; production documents unchanged where possible) and O4
  (Replication becomes store-neutral in [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766), merged in
  PR #768).
- **Decided in round 2 (§3):** O2 (one pull request), O3 (HR and Fleet stay on RavenDB; a new app replicating from
  SqlDemo proves Replication on PostgreSQL), O6 (a song by any player's media id) and O7 (the analyzer is an error from
  the start).
- **Decided by spike A4:** O5, onto Files' store (PRD D13).
- **Decided by spike A5:** O8, convert the production native indexes by D7's procedure (PRD §9).
- **Every spike is done** (PRD §9): A1–A5 and A7–A10. A11, O9 and O10 moved to #777 with M10.

**Resume here:**
- **Branch:** `feat/756-apps-store-agnostic`, rebased onto master `e96db9d1f`. O2 makes it one pull request for all of
  #756. Rebase it again when master moves on; never merge master into it.
- **Commits so far:**
  - `e2f4a152e`: the PRD and plan.
  - `572094b3a` and `a6976e802`: grilling rounds 1 and 2.
  - `d55f96e74`: A1.
  - `febe9d435`: A2.
  - `aba24592c`: A3.
  - `3e148433a`: A7.
  - `4648bc78c`: A8.
  - `335d45467`: A7's fix (the override replaces the application's builder only).
  - `9eb52401e`: A10.
  - `c2d688efa`: A9.
  - `df7116533`: A4.
  - `8ce4f8991`: A5.
  - `94837902e`: M1, the wait for a new view's build.
  - `09af5100d`: M1, `Length` in Files' listing.
  - `9e4866de1`: M1, `ISparkEntityFiles`.
  - `f7ab18d5b`: the porting guide, which closes M1.
  - `e62e8cd36`: M2 (SparkId, DemoApp, QnA).
  - `327f54a39`: M2b (`apps/Readings`, SqlDemo as the owner, the refused-delete acceptance test).
  - `f1c5650dc`: M3 (HR, Fleet, the view-claim and twin-query fixes).
  - `d742a27ef`: M4 (the template, the CLI, three template defects).
  - `39cedb748`: M5 (MintPlayer, the twin's default claim).
  - `5540ce70b`: M6 (SeoTester, Files without uploads needs no scanner).
  - `1cc083607`: M7's framework part (Files' objects off RavenDB change only on a commit).
  - `1cfdb395f`: M7 (Mercator).
  - `62c428c2d`: M8 and M9 (CodeCoverage, the close-out, D14).
  - `15d743aa0`: Mercator's `translations.json` in the synchronize's key order, after the rebase onto master
    `e96db9d1f` (#765).
  - Every hash above is the one after that rebase.
- **Next:** the pull request is #773, without M10 (owner, 2026-12-06). CI is the sweep: its PostgreSQL job runs the
  apps' neutral classes. PRD D15 (natural ids under their collection, ids compared ignoring case, SeoTester's
  migration) and D16 were decided after it opened. After it: #777, the store-neutral test driver that finishes
  CodeCoverage's tests (M10).
- **The PostgreSQL job's duration, measured (run 47632503500):** 14.5 min, the slowest job of the run; the next took
  7.6 min. CodeCoverage's 171 neutral tests took 8 min 15 s, and ran alone for the last 8 minutes after the job's
  other eight projects finished. `MergeQueueEngineTests` (170 tests in one class, so one after another) boots the app
  per test: 0.96 s a test on RavenDB, 3.6 s on the local PostgreSQL, whose fsync is on (CI's server has fsync,
  synchronous commit and full-page writes off), about 2.9 s on CI's. The job stays the slowest until #777 removes
  the app boot per test and lays the job out (O10).
- **Running CodeCoverage's neutral classes locally:** `SPARK_TEST_DATABASE=PostgreSql` (or `RavenDB`, `InMemory`)
  with `SPARK_TEST_POSTGRESQL` as below, and `--filter "SparkDatabase=Any"`. `CoverageAppTest` boots the app on that
  store, with a temp folder for Files off RavenDB.
- **Running the Readings E2E locally:** set `SPARK_TEST_POSTGRESQL` as below, then run
  `dotnet test tests/MintPlayer.Spark.E2E.Tests --filter "FullyQualifiedName~SqlDemo"`. Both hosts boot in about a
  minute; `ReadingsReplicationTests` alone runs in 1.2 min.
- **Recording a spike:** an entry in PRD §9 with its evidence, the row's status in §2, and a line in §5.
- **Running the conformance suites locally, one class at a time** (CI runs the sweep):
  - `SparkStoreConformanceTests` runs on RavenDB and InMemory in `MintPlayer.Spark.Tests`. Set `RAVENDB_LICENSE` to
    the Developer licence and `SPARK_TEST_DATABASE=RavenDB`.
  - The relational subclasses (`SqlServer…`, `PostgreSql…`) run in `MintPlayer.Spark.Relational.Tests`. Set
    `SPARK_TEST_SQLSERVER='Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true'` and
    `SPARK_TEST_POSTGRESQL='Host=localhost;Port=5432;Username=postgres'` (a local PostgreSQL 18 with trust auth).
  - Without these variables the relational classes are skipped, not run.
  - A neutral class in `MintPlayer.Spark.Tests` (`SparkTestDriver`) runs on the store `SPARK_TEST_DATABASE` names:
    `RavenDB`, `InMemory`, `SqlServer` or `PostgreSql`, with the variables above. So do DemoApp's and SparkId's route
    tests (A7) with `RavenDB`, `InMemory` or `PostgreSql`.
  - Mercator.Tests' `SparkDatabase=Any` classes run the same way: `--filter "SparkDatabase=Any"` with
    `SPARK_TEST_DATABASE`. `MercatorAppTest` boots the app on that store, with a temp folder for Files off RavenDB.

## 2. Spikes

Each spike ends with an entry in a new PRD section, "Spike results", with evidence: numbers, file:line, a red→green
test.

| # | Question | Done when | Gap | Status |
|---|---|---|---|---|
| **A1** | **Async LINQ operators.** Neutral `FirstOrDefaultAsync`, `AnyAsync`, `SingleAsync`, `SumAsync`, `MinAsync`, `MaxAsync` over a query from `ISparkSession`. Do they belong on the session, as `ToListAsync` and `CountAsync` do, or as `IQueryable` extensions that dispatch on the provider (RavenDB's `LinqExtensions`, EF's `EntityFrameworkQueryableExtensions`, InMemory's sync path)? Pick one shape (design-it-twice). | A conformance test per operator on RavenDB, InMemory, SQL Server and PostgreSQL, including an empty result and a projection. Every Raven async call in CodeCoverage, SeoTester and QnA has a 1:1 replacement. | G1 | **done** (PRD §9): extensions on the session, over `ToListAsync`/`CountAsync`; first, any and single only, since nothing calls `Sum`/`Min`/`Max` |
| **A2** | **A field write inside the unit of work.** `Patch` (set a field), `Increment`, a list remove, an upsert by key and a set-if-different, deferred to `SaveChangesAsync` and atomic with the session's other writes. On RavenDB: `Advanced.Patch`/`Increment`/`PatchCommandData`. On EF: a tracked update or `ExecuteUpdate` inside the save's transaction. Which one keeps "no load, no concurrency conflict"? Revisions (`ISparkRevisions`) must still record every write path (#536 S8). | Two sessions patching different fields of one row both commit on every provider. SeoTester's 29 patches, Mercator's increment and CodeCoverage's three JavaScript patches (`KnownChecks`, `RulesetNoticeBell`, `DependencyFileMergeQueue`) each map onto it. A revision is written. | G2 | **done** (PRD §9): `PatchSet` and `PatchIncrement` as field writes the store applies, `Patch(id, change)` in C# for the merges; one contract on all four stores (a missing document skipped, a write that changes nothing keeps the version) |
| **A3** | **Reading and deleting by id prefix.** A neutral `StreamStartingWithAsync<T>(prefix)`, and a replacement for CodeCoverage's sweeps across collections (`DeleteRepositoryDataRecipient.cs:162`, `DeletePullRequestBuildsRecipient.cs:60`): one `DeleteWhereAsync` per stored type found through `ISparkStoredTypes`, or a parent id stored on each child? Check the prefix escaping (`_`, `%`) on SQL, and Guid and integer keys, where `startAfter` throws (#536 M6d). | `DeleteRepositoryDataRecipient` deletes the same documents on RavenDB as it does today, and the same rows on PostgreSQL. SeoTester's `{siteId}/pages/{hash}` read runs on both. | G3 | **done** (PRD §9): `StreamStartingWithAsync<T>`, a type's own collection, `object` for the sweeps, which keep their budgeted session deletes; the app-level proof comes with M6 and M8 |
| **A4** | **Attachments → Files.** Can Files adopt CodeCoverage's existing report attachments in place, giving them a `StoredFile` over today's attachment name on RavenDB, with no byte copy? What does the data migration write, and how long does it take on a copy of the production `Coverage` database (never production itself)? Then the same for Mercator's content and SeoTester's PDF. | `UploadIngestor` → `ParseSessionRecipient` → `ReapReportAttachmentsCronJob` runs on RavenDB with Files' attachment store and on PostgreSQL with the FileSystem store. A pre-migration document's reports still read after the migration. | G4 | **done** (PRD §9, decides O5 as D13): Files' `IFileStore`, not `SparkFile`. Every name but CodeCoverage's `sessions/…` is adopted as it is. Those are renamed server-side with no byte copy (measured: unique attachments unchanged, ~10,000 renames/s). M1 adds a write within a save and a listed `Length`. The pipeline runs move to M8's acceptance |
| **A5** | **A native index becomes a view on production RavenDB.** Which name does a view deploy under (`X_View`, `X/View`)? Is the old native index removed in the same deploy? How long does the rebuild take on a copy of the `Coverage` and `MintPlayer` databases? What do queries see while it runs? #716 (a view next to a leftover native index broke messaging) is the failure to rule out. | A written deploy procedure. The rebuild is timed for `Likes_Count`, `Commits_ByRepository` and `ApiTokens_Overview`. A test fails when a native index and its view are both deployed. | G5 | **done** (PRD §9, decides O8 via D7): a view keeps the native class's name; the deploy deletes `X/Y` and builds `X_Y` from scratch (#716), and #717's tests already fail when both are deployed. The build is under a second at production's volumes (11k map, 71k map-reduce docs/s measured), but ingestion reads `Commits_ByRepository`, so M1 adds a bounded startup wait for a view new to the database |
| ~~A6~~ | ~~A RavenDB-only feature in an agnostic app (Replication gated by store).~~ | — | G11 | **dropped**: O4 decided to make Replication store-neutral instead, in #766 |
| **A7** | **The neutral app test harness.** `SparkAppRouteHost` over `ISparkStore` instead of `IDocumentStore`; JSON fixture seeding over `ISparkSession`; a neutral wait for indexes; the E2E host's `SparkAppDescriptor.Store` used by an app besides SqlDemo. | DemoApp's and SparkId's route snapshots run on InMemory and PostgreSQL. One HR test class seeds from JSON on all four providers. | G7 | **done** (PRD §9): `SparkStoreOverride` lets the route host pick the store while `Program` keeps its line; `SparkJsonFixtures` seeds any store. The JSON proof is a framework class on all four stores, since D10 keeps HR on RavenDB; the E2E part moves to M2b |
| **A8** | **The analyzer** (PRD D6). It reports a `Raven.*` type in an assembly that declares a `SparkContext`, outside the seams: the registration, a migration that takes `IDocumentStore?`, a type marked RavenDB-only. How many hits on master, and how many false positives? | Run against master: hits per app, which should match PRD §2.1. Zero false positives on SqlDemo and the libraries. | G8 | **done** (PRD §9): SPARK069, an error from the start, on operations and symbols (0.14 s on CodeCoverage); 179 files in seven apps, each difference from §2.1 explained; no false positive; one `.editorconfig` section per file not yet ported |
| **A10** | **The Replication demo on PostgreSQL** (PRD D11). What the new app copies from SqlDemo (an author list fits SqlDemo's model), its name, and its E2E host: two app hosts on one PostgreSQL server, the module registry, the HTTP sync, a write-back and a refusal. What it adds to the E2E job's time, inside the 20-job limit. | A design entry with the app's model, a measured E2E time on the job it joins, and the E2E flow it runs. | G11 | **done** (PRD §9): `apps/Readings` keeps a copy of SqlDemo's authors beside readings of its own; the registry on PostgreSQL; a feed, a write-back and a refused delete in SqlDemo's E2E collection; about a minute on that shard, projected from PR #768's trx files and measured on M2b's run |
| **A9** | **CodeCoverage's `LegacyBranchCompatibility`.** It converts old documents from Raven's raw JSON (`BlittableJsonReaderObject`) as they load. How many documents still need it on a copy of the production database? Can a one-time data migration rewrite them, so the conversion can be deleted? | A count of the documents it still touches, then a migration that rewrites them, run on the copy. After it, the conversion has nothing left to convert. | — | **done** (PRD §9): the migration already exists (`M_202609190900`), covers the whole collection, and is marked only once complete; production started after it, so nothing is left to convert. Not counted on a copy (none on this machine); the PRD gives the owner a read-only query for one. M8h deletes the hook and its 5 tests |

**Gates:**
- A1, A2, A3 and A7 gate M1 (the framework).
- A5 gates every milestone that turns a native index into a view.
- A4 gates M6–M8 (attachments).
- #766 gates M3's Replication part.
- A8 and A9 can run at any time.
- A10 gates M2b (the Replication demo).

## 3. Grilling rounds

### Round 1: the owner (2026-12-05)

- **Replication (O4) → store-neutral, in its own issue #766, picked up first.** The PRD had called Replication
  RavenDB-only. The owner remembered an HTTP path to the owner module; the code shows that path is the write-back
  (SyncActions to `/spark/sync/apply`), itself carried by RavenDB (PRD G11). The owner's rules for #766:
  - on RavenDB, owner → consumer uses ETL by default when the licence has it, and an HTTP sync otherwise;
  - on SQL Server and every other store, owner → consumer uses the same HTTP sync, whatever the store package;
  - consumer → owner is always SyncActions;
  - no backward compatibility.
- **The template (D8):** it becomes store-agnostic and gets a SQL Server choice in `template.json`.
- **Production documents (O1, D2):** they should stay as they are; where they cannot, a RavenDB data migration helps.
- The rest of PRD §7 (O2, O3, O5–O8) is answered later.

### Round 2: the owner (2026-12-05, after #766 merged)

- **O2 → (a): one pull request for all of #756.** Claude had recommended (b), the framework first and then one per
  production app.
- **O3 → (a), and HR and Fleet stay on RavenDB** (PRD D10): "Fleet and HR together carry the RavenDB ETL
  proof-of-concept". For an app on PostgreSQL in E2E, the owner proposed other demo apps or Replication between
  DemoApp and SqlDemo, and left the choice to Claude. **Claude's choice (D11):** a new small app that replicates from
  SqlDemo, both on PostgreSQL. DemoApp stays the minimal example that CLAUDE.md says no new feature lands in.
- **O6 → keep or modify `Songs_ByYouTubeId`, and add a Spark endpoint** that answers a song for a platform (YouTube,
  Vimeo, SoundCloud, …) and its id (PRD D12). Claude had recommended deleting the index.
- **O7 → an error from the start** (PRD D6), with suppressions on the sites not yet ported. Claude had recommended a
  warning first.

## 4. Milestones

Every milestone keeps RavenDB green at each commit. "Tests" means the classes the change touches, run once at the end
of the milestone.

- **M0. Owner decisions:** O1–O4, O6 and O7 are decided (§3), A4 decided O5 (PRD D13), and A5 decided O8 (PRD D7).
  Every milestone below lands in the one pull request (O2).
- **M1. Framework gaps** (PRD D4): A1, A2, A3 and A7 built in `libs/`, with a conformance test each on all four
  providers. **Progress:** A1, A2, A3 and A7 are built, and their tests pass on all four stores (PRD §9). The analyzer
  is in, as SPARK069 (A8), an error from the start (O7), with each app's suppressions in its `.editorconfig`. Still to
  do in M1:
  - **The wait for a new view's build (A5, PRD D7): done.** `RavenIndexDeployment` waits, five minutes at most, until
    each view whose name the database did not hold before is non-stale. If the bound runs out, it logs and goes on.
    Two tests, red first; the relational guide says so.
  - **Files' two additions (A4, PRD D13):**
    - a public service that writes an entity's object within a save. **Done:** `ISparkEntityFiles` (`StoreAsync`,
      `CopyAsync`) defers into the batch on RavenDB (`ISessionFileStore.StoreInSaveAsync`/`CopyInSaveAsync`) and
      writes at once on any other store. Deletes are not in it: an app deletes after its own commit, on every store,
      since a delete before the commit could leave a committed entity naming bytes that are gone. So no after-commit
      hook on `ISparkSession` was needed;
    - `Length` on `SparkStoredObject`, in every store and in the conformance suite. **Done:** RavenDB reads the
      attachment's `Size`, FileSystem the file's length, Azure `ContentLength`, S3 `Size`. Red first on RavenDB and
      FileSystem (0 for 3 and 70,000 bytes). Azure and S3 run on CI only, since they need Azurite and MinIO.
  - **The porting guide: done.** `docs/guide-relational-stores.md` has "Porting a RavenDB app":
    - SPARK069 and its per-file suppressions;
    - the replacement table (PRD §2.2, as built);
    - a native index into a view of the same name (D7);
    - attachments onto Files' store (D13);
    - RavenDB-only work in a migration that takes `IDocumentStore?`;
    - the values a SQL store changes, with A7's `DateTimeOffset` offset.

    Its "Testing" section adds `SparkStoreOverride` and `SparkJsonFixtures`.

  **M1 is done.**
- **M2. Small demos:** SparkId, DemoApp, QnA (PRD §4). Their tests move to the neutral harness and carry
  `SparkDatabase=Any` where they need no RavenDB (O3). **Done:**
  - `SparkAppRouteHost.Start` boots an app's own `Program` on the test's database for any test, not only the route
    snapshot;
  - SparkId's relying-party tests use it;
  - QnA's five files are ported, and its suppressions are gone;
  - every test of the three apps passes on RavenDB, InMemory and PostgreSQL.
- **M2b. The Replication demo on PostgreSQL** (PRD D11, A10 in §9): `apps/Readings` beside SqlDemo, in an existing E2E
  job. In this order:
  - a refused delete in `ReplicationAcceptanceTests`, red then green on every store pair (the acceptance test `A5_…`
    proves only a refused edit);
  - SqlDemo as the owner (`AddReplication`, a registry on PostgreSQL, `Module:Readings` with `Replicate/Authors` and
    `ReadEdit/Author`);
  - the app;
  - its E2E class in SqlDemo's collection: the feed, a write-back, the refused delete and a reading that references
    the copy.

  Its pull-request run measures the shard's time against A10's projection.

  **Done** (§5, 2026-12-05). The pull-request run's shard time is read after the run, not committed into it.
- **M3. HR and Fleet** (PRD §4). Their code is ported, but their test runs stay on RavenDB (D10):
  - `HRContext` onto `People_Overview_View`, which closes the issue's own example;
  - `Professions_Lookup` becomes a view;
  - the JavaScript migration goes behind the seam;
  - string references become `Id<T>?`;
  - Replication on #766's store-neutral sync (this part waits for #766);
  - Fleet's `IRavenQueryable`, `Include` and `Store` option;
  - the tests of both.

  **Done** (§5, 2026-12-05).
- **M4. The template** (PRD D8): a SQL Server choice (owner) and a PostgreSQL one, a neutral tests project for every store, and the
  `SparkIndex` item template emitting a `SparkView`. The template's own tests generate and build each store choice.
  **Done** (§5, 2026-12-05).
- **M5. MintPlayer** (production, S–M). **Done** (§5, 2026-12-05):
  - the session swap;
  - `Songs_ByYouTubeId` widened to every platform, with a Spark endpoint that answers the song for a platform and an
    id (O6, PRD D12);
  - `Likes_Count` as a view of the same name, by PRD D7's procedure;
  - the thumbnail migration;
  - `LegacyRedirects` checked against lowercase ids;
  - its tests.
- **M6. SeoTester** (production, L). **Done** (§5, 2026-12-06):
  - the session and store swap;
  - patches onto A2, prefix reads onto A3, the PDF onto Files' store under its own name `report.pdf` (A4: no
    migration);
  - delete-by-query and collection statistics onto the neutral contracts;
  - `SeoTesterHostFixture` onto the neutral harness.
- **M7. Mercator** (production, XL):
  - `DrawingService` onto `ISparkSession`;
  - content onto A3 and Files' store, under its own names (`records.gz`, `colour`, `layer`, `part-{n}`; A4: no
    migration). The import's resume reads the parts' sizes from the listing's `Length`;
  - `Storage_ByOwner` as a `Concat` + `Reduce` view of the same name (PRD D7);
  - `DeleteByQueryOperation` and `Increment` onto the neutral contracts;
  - its tests, including the E2E flows that save drawings.
- **M8. CodeCoverage** (production, XL), in slices that each leave the app deployable:
  - **M8a:** the mechanical swap from `IAsyncDocumentSession` and `IDocumentStore` to `ISparkSession` and `ISparkStore`
    (~150 files), with RavenDB's semantics unchanged;
  - **M8b:** Raven async LINQ onto A1;
  - **M8c:** prefix reads and the two sweeps onto A3;
  - **M8d:** report files, file lists and avatars onto Files' store (A4, PRD D13):
    - the avatar keeps its name `image`;
    - a RavenDB migration renames `sessions/{id}/…` to `s-{id}-…` server-side and rewrites `RawFileNames`;
    - `UploadAttachments` takes the new rule;
    - acceptance: upload, parse and reap on RavenDB and on PostgreSQL with the FileSystem store, and a seeded
      pre-migration build that reads after the rename;
  - **M8e:** the three JavaScript patches onto A2;
  - **M8f:** the four raw RQL queries and `ForgeQualifiedIdVerifier`;
  - **M8g:** the 19 JavaScript migrations and `BulkOperation` behind the seam (PRD D3(b));
  - **M8h:** delete `LegacyBranchCompatibility`, its `Enable` call and `LegacyBranchCompatibilityTests`; keep the
    migration and its tests (A9);
  - **M8i:** `Commits_ByRepository` and `ApiTokens_Overview` as views of the same names (PRD D7). Ingestion reads
    the first, so it relies on M1's wait for a new view's build;
  - **M8j:** `CoverageRavenTest` split into a neutral base and a RavenDB base. The store-free classes carry
    `SparkDatabase=Any`. **Done only in part:** the neutral base (`CoverageAppTest`) holds the route test and
    `MergeQueueEngineTests`; the other 141 classes stayed on `CoverageRavenTest`. M10, in #777, finishes it (PRD D16).
- **M9. Close-out:**
  - the analyzer's last suppression is gone (O7);
  - CI's PostgreSQL job runs the apps' `SparkDatabase=Any` classes (O3), joining that job, not adding a matrix entry;
  - CLAUDE.md gets one line: a new app is store-neutral;
  - the issue is closed.
- **M10. CodeCoverage's tests on the neutral base** (PRD D16; reopened in review, 2026-12-06). **Moved to #777, its own
  pull request (owner, 2026-12-06):** a store-neutral `SparkTestDriver` that holds the store, seeding, JSON import and
  views, with no app host in an integration test. The steps below were planned for `CoverageAppTest`; #777 replaces
  M10a's base with that driver, and the class lists still hold.
  - **A11 (spike):** where a test's 2.9 s on CI's PostgreSQL go (database, schema, views, the app's boot), and what a
    template database or a shared app per class saves. Decides O9.
  - **M10a:** `CoverageAppTest` gains `OpenSession()` and `AddAppSession(services, session)`, in the shape O9 picks.
  - **M10b:** the harnesses on `ISparkStore`/`ISparkSession`: `DependencyHarness`, `WorkflowHookHarness`,
    `CommitGraphKit`, `CommandTestKit`, `TestRepositoryResolver`.
  - **M10c:** neutral host fixtures: `CoverageWebHostFixture`, `StubbedGitHubWebHostFixture`, `CoverageMcpHostFixture`,
    `HostMetricsHostFixture`, `CoverageMcpBudgetFixture`.
  - **M10d:** the classes, folder by folder. Each drops its `Raven.*` usings and the adapters, and carries
    `SparkDatabase=Any`. The replacements are PRD D16's. A class that turns out to test RavenDB itself stays and is
    added to the list below.
  - **M10e:** CI: CodeCoverage's class weights into `tools/test-shard-weights.json`, and the PostgreSQL job laid out
    as O10 decides, within 20 jobs.
  - **M10f:** `AddCoverageStorage`, `AddCoverageSession` and the adapters are deleted once nothing calls them.
    `CoverageRavenTest` keeps only the classes below. The porting guide gains the test half: a test project ports as
    its app does.
  - **They stay on `CoverageRavenTest`** (three read-only passes, 2026-12-06):
    - the data migrations: `ApiTokenReferencesItsAccountMigrationTests`, `ApiTokenForgeNeutralRenameTests`,
      `BranchesBecomePerLineArmSetsMigrationTests`, `ApiTokenIdMigrationTests`, `BuildSessionKeyBackfillTests`,
      `DisconnectedReasonRenameTests`, `ForgeQualifiedDocumentIdsMigrationTests`, `ApiTokenRepositoryIdListMigrationTests`;
    - the attachment migrations: `BuildAttachmentsIntoFilesMigrationTests`, `ForgeQualifiedMigrationGuardTests`;
    - `NoAutoIndexEndToEndTests` and `WriteRowFilterTests` (`RavenIdQueryRewriter`);
    - the upload dogfood classes `UploadActionDogfoodTests` and `UploadActionWindowsPathsTests` (a child server on the
      RavenDB URL);
    - to decide: `RegistrationInventoryTests` (a real boot's descriptors differ per store).
  - **They split**, the named tests staying on RavenDB:
    - `GitHubRestAdapterTests`, `UpstreamReleasesTests`, `RemainingActionsTests`: RavenDB's request counter;
    - `BackportRecipientTests`: the cap of 30;
    - `KnownChecksTests`: a document saved before `KnownChecks` existed (a raw patch);
    - `CommitsByRepositoryViewTests`: the index definition and the `M_202612061300` migration.
  - **To check while porting:** `RepositoryVisibilityTests` (its field-removal patch may seed a legacy shape) and
    `ForkContributionTests` (one `Operations` call).

## 5. Log

- **2026-12-05: investigation.** Four read-only passes at master `6579d6cfc`:
  - CodeCoverage;
  - SeoTester and MintPlayer;
  - Mercator, HR, Fleet, QnA, SparkId, DemoApp and the template;
  - `libs/` and `docs/`, for the neutral replacements and the gaps.

  Then checked by hand:
  - the headline counts per app (PRD §2.1);
  - the session's async surface: `ToListAsync`/`CountAsync` only (G1);
  - the missing `Increment` (G2);
  - `SparkAppRouteHost`'s `IDocumentStore` (G7);
  - the template's two store choices (G9);
  - the view support for `Concat` + `Reduce` (`RavenMultiMapViewIndex`). One pass had reported that multi-map views
    do not exist; they do.
- **2026-12-05: grilling round 1** (§3). The Replication finding was checked against `libs/replication`. ETL is
  inbound-only. The write-back's HTTP path runs on RavenDB documents, a RavenDB subscription and counter, and the
  shared `SparkModules` database. Issue #766 was filed for the store-neutral Replication.
- **2026-12-05: #766 merged (PR #768); the branch is rebased onto it.** Grilling round 2 (§3) decided O2, O3, O6 and
  O7. Checked for O6: nothing in the repository queries `Songs_ByYouTubeId`; `MediaUrl.TryParse`
  (`MintPlayer.Library/Media/MediaUrl.cs`) already parses six platforms into a `MediaRef(Platform, Id)`.
- **2026-12-05: spike A1 done** (PRD §9): first, any and single as extensions on `ISparkSession`.
- **2026-12-05: spike A2 done** (PRD §9): `PatchSet`, `PatchIncrement` and `Patch(id, change)` on all four stores.
  - Measured on RavenDB: the typed `Advanced.Patch` of an unchanged value moves the version, and a deferred script does
    not, so the field writes are scripts.
  - The relational `PatchAppend` now skips a missing row, as its contract says, instead of failing the save.
- **2026-12-05: spike A3 done** (PRD §9): `StreamStartingWithAsync<T>` on all four stores.
  - On RavenDB a type is a collection query by id prefix: measured, it creates no index.
  - The relational prefix rule is shared with `LoadStartingWithAsync`. A Guid or integer key now answers nothing for
    another collection's prefix, where it threw.
- **2026-12-05: spike A7 done** (PRD §9): the neutral app test harness.
  - `SparkStoreOverride`: a test host chooses the store, and the app's own `Use…()` line registers nothing. The route
    host refuses a boot with two stores.
  - DemoApp's and SparkId's route snapshots match on RavenDB, InMemory and PostgreSQL.
  - `SparkJsonFixtures` seeds RavenDB's fixture files into any store, proved on all four.
  - Found on the way: PostgreSQL reads a `DateTimeOffset` back at offset 0 (relational D5).
  - Changed against the plan: the JSON proof is a framework class, not HR (D10), and the E2E part goes to M2b.
- **2026-12-06: M8 under way (CodeCoverage, not committed yet).**
  - M8a–c: a Roslyn rewriter (scratch, not committed) swapped 122 files of the app and 15 of
    `CodeCoverage.GithubIntegration` (the session and store types, `OpenSession`, the async LINQ onto A1, `In` to
    `Contains`, `OptimisticConcurrency`, `Advanced.LoadStartingWithAsync`/`GetDocumentId`/`Evict`/`Clear`, the prefix
    streams onto `StreamStartingWithAsync`). Before it: 1,125 SPARK069 errors in 123 files; after it, 71 compile errors,
    fixed by hand.
  - Found by the port: a string passed to `session.Delete` binds to `Delete(object)`, which throws at run time on all
    four stores, and five call sites in CodeCoverage did that after the swap. `ISparkSession.Delete(string)` is now a
    default member marked `[Obsolete(error: true)]`, so the compiler refuses it in every app.
  - `ProjectInto<IdRow>` (two id lists) and the report's RQL projection read the entities whole: the neutral
    providers cannot project a typed id. The dependency-updates page reads `DependencyUpdateRunData` whole; on the local
    `Coverage` copy that is 38.9 KB per document against 4.9 KB for the projected report.
  - `WhatChanged()` in the nightly reconcile became a snapshot of the account's connected repositories before the
    reconcile, read back after it (the session hands out one instance per id).
  - M8e: the three scripts became `PatchSet` (the merge-queue state) and `Patch<T>` (the known-checks upsert, the bell's
    push).
  - M8f: `ForgeQualifiedIdVerifier` and its `--verify-forge-ids` verb are retired (PRD G6 allows either): a neutral
    version would stream ~220,000 `FileCoverage` documents whole where the JavaScript projection reads one flag, and its
    attachment check reads the names M8d renames. The deployed image still has the verb.
  - M8h: `LegacyBranchCompatibility`, its `Enable` call and its 5 tests are deleted (A9).
  - M8d: the reports, file lists and avatars go through Files' `IFileStore`, under Files-legal names.
    - **Changed against A4:** production configures Files on S3 (Garage, #700), so Files' store is not RavenDB's
      attachments there, and the attachment migration would have copied every report into S3. The run data now goes
      through `IRunDataFiles`, over the framework's new `GetDocumentFileStore`: attachments on RavenDB, Files' store
      elsewhere. The migration only renames (PRD D13). `DocumentFileStoreTests` 2/2; the migration's own tests
      (`BuildAttachmentsIntoFilesMigrationTests`: a legacy build renamed in place and read back, a second run, no RavenDB)
      pass.
    - **Found on the way:** an avatar whose bytes are not the image its header names was fetched again on every
      request, because the stored copy is typed by its signature when read. It is refused now
      (`An_avatar_whose_bytes_are_not_the_image_it_claims_is_refused`); the test stub served a 4-byte "PNG".
  - M8g: 23 migrations, not 19, behind the seam: an optional `[Inject] IDocumentStore? raven`, which the generator
    puts last; a migration returns when it is null. `BulkOperation` moved into the provider as `RavenBulkOperation`;
    the session's bulk calls use it. Its torn-state tests moved to Spark.Tests: 2/2, and the bulk conformance cases 4/4.
  - M8i: `Commits_ByRepository` and `ApiTokens_Overview` are views of the same names. `CommitsCarryTheirDate` fills
    the `Date` the commit view reads (4 tests in `CommitsByRepositoryViewTests`).
    - **Four framework defects, each red first:**
      - rows read through a twin were documents materialized as rows, tracked, so a later load of the entity threw
        `InvalidCastException` and computed columns were empty: rows are now projected;
      - a row's `Id` kept the stored key's case (`ViewEmployees/7`), unlike a loaded entity (#536 D7): now lower case
        (`RavenSparkViewTests` 13/13, view and store conformance 120/120);
      - the grids' custom queries over entities had to use `session.Query<T>()`, which makes RavenDB build an auto-index
        and breaks CodeCoverage's D-O18. A row-per-entity view now answers a query for its entities, from its index
        (`QueriesEntities`, on RavenDB, InMemory, SQL Server and PostgreSQL);
      - tests deploying indexes by hand skipped views: `RavenSparkIndexes.Deploy`.
  - M8j: the tests on the Spark session.
    - Adapters: `AsSparkSession()`/`AsSparkStore()` at 154 call sites, `AddCoverageStorage`/`AddCoverageSession`
      for hand-built containers (49 sites in 41 files), and the reflection helpers that substituted an `ISparkSession`.
      Run 2 of the touched classes: 172/176; the four were the id case and the avatar above.
    - **`CoverageAppTest`** boots the app on the test's database. The route test runs on it, and passes on RavenDB,
      InMemory and PostgreSQL. `Coverage:Files:Root` gives the app a folder store off RavenDB.
    - **The first PostgreSQL boot failed twice, at startup**, where the relational store renders every view:
      - `ApiTokens_Overview` loads the account by a `string` reference, and a SQL view loads by the key's type.
        `ApiToken.Account` is an `Id<Account>?` now: the same string in RavenDB; the claim is lower case, and the upload
        compares ignoring case.
      - The `[GenerateIndex]` twins copied `[ValueObject]` lists (`Build.Sessions` and seven more on four entities),
        child tables on SQL. A twin now leaves them out (generator test, 66/66 generator tests), and on SQL a row
        member its view leaves out is no column (`A_row_member_the_view_leaves_out_reads_as_its_default`; view and
        schema classes 60/60 on SQL Server and PostgreSQL). Only CodeCoverage's entities have such lists.
    - **`MergeQueueEngineTests` (145 tests) and the harness moved to `CoverageAppTest`.** The harness takes an
      `ISparkStore`; the eight other merge-queue classes stay on RavenDB through `AsSparkStore()`. On RavenDB the
      merge-queue filter ran 1209/1210: the one failure expected RavenDB's `ConcurrencyException`, where the app's own
      retries catch `SparkStoreConcurrencyException`, the exception every store's session throws. Fixed in the test.
    - **The first PostgreSQL run failed 163 of 171, from two causes:**
      - 132: on SQL, a `[Reference]` list of strings (`Repository.MergeQueueCheckExclusions`) was mapped as a join
        table but could not load back. Fixed in the relational store, red first on both servers
        (`A_reference_list_of_strings_loads_back_in_its_order`; the store classes 30/30).
      - 31: documents that are no persistent objects were not declared. A survey of the session calls and of the
        classes with a document id found 23. The app boots on PostgreSQL with them declared.
    - **Second run: 170/171.** A `[Reference]` list naming a repository's known checks (a `[ValueObject]`, keyed by
      name) came back lower case: the join table lowered each value as a document id. A `[Reference]` list of strings
      whose target has no table is now a plain list (`A_reference_list_to_rows_that_are_no_document_keeps_its_values_as_they_are`,
      red first on both servers; the store and schema classes 66/66). The failing test then passed: **171/171 on
      PostgreSQL**, in 10.3 min.
    - **D14 (owner):** the stored types come from the context. The owner asked whether they could be inferred from the
      context, and pointed at `[IgnoreProperty]`. A root so marked stays out of the model, and `UseContext` declares
      its type stored. The 23 CodeCoverage lines and the 12 of MintPlayer, SeoTester and Mercator moved into their
      contexts. Model tests 34/34, generator suite 765/765. SPARK056 now skips a view row's references (`A_reference_on_a_views_row_is_clean`,
      red first; generator suite 766/766). The four apps synchronize with no model file or hash changed; the
      route tests of CodeCoverage, Mercator and SeoTester and MintPlayer's 7 neutral tests pass on PostgreSQL.
- **2026-12-06: after the pull request opened (#773).** Defects in suites that no local run had covered. Each fix below
  was checked locally:
  - **Two app images' COPY lines and path filters.** Files.FileSystem (Mercator) and Files with Files.FileSystem
    (SeoTester) joined the csproj closure in M6 and M7. Their Dockerfiles and both workflows of each app now list them.
    Without them, the next production image build of either app would have failed at restore.
    `verify-mercator-deploy` and `verify-seotester-deploy` pass 24/24.
  - **`RavenSparkIndexes.ViewIndexNames` waited on views that never deploy:** a view shadowed by a native index of its
    name. It now leaves them out, as `DeployViews` does
    (`The_view_index_names_leave_out_a_view_a_native_index_shadows`, red first; 17/17 with the index helper tests).
  - **Readings' model files pointed one folder too shallow for their schema.** `SparkSchemaGeneratorTests` 16/16.
  - **CodeCoverage, 20 tests (PRD D15):**
    - the visible and administered repository ids are now ignore-case sets;
    - the tests that queried RavenDB's own session with the visibility filters' `Contains` now go through the Spark
      session, as the app does;
    - the forge client's test container gets an `ISparkSession`;
    - the mirror-deletion test expects the loaded, lower-case id.
    - The comments that still prescribed RavenDB's `In()` now say why `Contains` is safe.
    - The touched classes and the visibility consumers pass 119/119 on RavenDB.
    - A read-only audit of the other view-row queries found no other ordinal id comparison. It reported
      `ApiTokenActions` too, but `Id<T>` is lowered on every read, so that one compares lower case with lower case.
  - **SeoTester on PostgreSQL, 29 tests (PRD D15):** three natural ids outside their collection, now prefixed, with a
    RavenDB migration. The Organizations policy compared ids in memory with ordinal case. Test ids that a Guid-keyed
    collection cannot hold, and assertions comparing stored references ordinally, are fixed.
  - **A conformance test of mine expected RavenDB's id case** (`The_documents_of_ids_load_in_their_order_…`). It
    compares canonical ids now, as the class's other tests do. It passes on SQL Server and PostgreSQL locally.
  - **The fix above changed no Nx hash of `MintPlayer.Spark.Relational.Tests`,** which compiles the conformance files
    as links from `MintPlayer.Spark.Tests`. Its inputs covered only its own folder, so both database jobs replayed the
    earlier failure, old assertion text included. Its `project.json` now declares the four linked files in a
    project-level `default` (as `MintPlayer.Spark.Cli.Commands` does); `nx show project` resolves them into both build
    and test. Other projects link files the same way, two of them packaged libraries: issue #774, with a guard proposed.
  - **RavenDB's `Patch<T>` read each document it changes in a request of its own**, at the save (found in review).
    SeoTester's findings patch every page of a sample, so a sample past about 20 pages, or a retry after a conflict,
    would have hit RavenDB's 30 requests per session. The save now reads the documents the session does not hold
    together, one request per type, and a missing one costs no request either.
    `Changes_to_more_documents_than_the_request_budget_save_in_one_session` was red first on RavenDB ("The maximum
    number of requests (30) allowed for this session has been reached") and passes locally on RavenDB, InMemory, SQL
    Server and PostgreSQL, with `Concurrent_changes_to_one_document_all_land`.
- **2026-12-06: M8j reopened in review, as M10 (PRD D16).** The owner asked whether the test driver should be
  store-neutral like the apps. It already was: `SparkTestDriver` has no RavenDB dependency, and the provider package a
  test project references picks its store. But a count of the test bases showed that 141 CodeCoverage classes (1,329
  tests) still derive from `CoverageRavenTest`, so §1 and the PRD had called M8 done when M8j was not.
  - **Three read-only passes:**
    - the neutral base's design;
    - each class that touches RavenDB, sorted into stays, splits and moves;
    - the CI cost.
  - **Checked by hand:**
    - the base-design pass found the "store-free" list (a script's) not store-free. Recounted: 52 of its 65 classes
      open RavenDB sessions, 41 use `IDocumentStore`, 21 `IAsyncDocumentSession`, and 15 call `AddCoverageSession`;
    - all five host fixtures derive from `CoverageRavenTest`. A pass had named one by its file (`CoverageMcpHost`);
      the class is `CoverageMcpHostFixture`;
    - `ISparkSession.OptimisticConcurrency` exists, so `BoardAndResyncActionTests` moves whole;
    - every class M10 names exists under that name;
    - the job durations of run 47632503500, and the PostgreSQL job's log: its eight other projects finished at
      09:27, and `CodeCoverage.Tests` (171 tests, 8 min 15 s) at 09:35.
  - **Then the owner set the direction (2026-12-06):** the earlier RavenDB driver's principle on every store, with
    the driver holding the store, seeding, JSON import and views, so an integration test only seeds and asserts and
    starts no app host; one host per E2E collection. Two more read-only passes, checked by hand:
    - the old driver's API lives on only in `RavenSparkTestDriver`;
    - the schema and view steps (`SparkSchemaStartup.RunAsync`, `DeploySparkIndexes`) are internal, but each takes only
      an `IServiceProvider`;
    - 52 CodeCoverage files build their own container, 44 through `AddCoverageSession`/`AddCoverageStorage`, and none
      seeds from JSON;
    - Mercator's and MintPlayer's tests boot their app per test too.
  - **The owner moved M10 to its own issue and pull request, #777**, so #773 goes without it.
- **2026-12-06: M7 done.** Mercator is on the neutral surface, and its `.editorconfig` of SPARK069 suppressions is
  deleted. PRD §4 lists each change.
  - **The tests** moved to `MercatorAppTest`, which boots the app on the test's database. Every store-touching class is
    `SparkDatabase=Any`. On RavenDB: 117/117. The route snapshot gains Files' five routes, accepted with
    `SPARK_UPDATE_ROUTE_SNAPSHOT=1`.
  - **The first PostgreSQL run failed 35 of 120**, on two relational defects, each red first in the store conformance
    suite:
    - **A Guid id in the `N` form.** 33 failures were a 404: the drawing key failed Mercator's dashed pattern.
      `A_generated_id_is_the_collection_and_a_guid_with_dashes` was red on PostgreSQL (`confpeople/41e0…` without
      dashes), and so was the typed round trip once `RelationalStoreTests` built its ids in the canonical form
      (`loaded` was null). Both stores now generate and render `D`. The relational store, view, change-feed and
      conformance classes: 168/168 on PostgreSQL and SQL Server.
    - **The token overwrote an entity's own `Version`.** The snapshot tests read a frozen head's version as 1, not 3.
      `A_member_named_Version_is_the_entitys_own_value` was red on PostgreSQL ("Expected loaded.Version to be 42, but
      found 1"). The token is now the shadow `SparkVersion`, in the `Version` column. With the schema classes: 204/204 on
      PostgreSQL and SQL Server. Both new cases pass on RavenDB and InMemory (4/4 each).
  - **After both fixes:** Mercator on PostgreSQL 118/118, with the two benchmarks skipped.
  - **The one stored type with a `Version` of its own is `SparkMigrationRecord`**. Its token moves to a new
    `SparkVersion` column, so SqlDemo's and Readings' synchronize each wrote `SparkVersionToken`, one `AddColumn`.
    Before it, every record's `Version` held the row version rather than the migration's.
  - `SparkEntityFilesTests`' write-at-once case asserted M1's rule, which the commit rule replaced: rewritten, 4/4.
  - **Found, not #756:** CI's `--spark-verify-model` loop leaves Mercator out, and Mercator exits 3 on it: four style
    models declare `triggersRefresh` that no actions class implements. The models and the check are as on master.
- **2026-12-06: M7, Files' objects off RavenDB change only on a commit** (PRD D13). Found before porting Mercator: the
  reconcile deleted every object of an existing entity that no attribute held, so an app's own objects (SeoTester's
  PDF, Mercator's cell records) would have gone after the grace. M1's write also landed before the commit.
  - **The reconcile:** `The_reconcile_keeps_an_entitys_own_objects_while_it_exists_and_removes_a_gone_entitys` was
    red against the old rule: the existing car's `report.pdf` was deleted. Then green, with `ObjectStoreClaimTests`,
    on RavenDB and PostgreSQL (11/11). The claim tests' stand-in orphans now have an upload's id shape.
  - **The session:** `ISparkSession.AfterSaveChanges`, with `SparkAfterCommitActions` for the providers to hold.
    The conformance case `An_after_save_action_runs_once_after_the_commit` passes on RavenDB, InMemory, PostgreSQL
    and SQL Server (LocalDB).
  - **`ISparkEntityFiles`:** a pending object, then a move after the commit, and a new `DeleteAsync`.
    `An_entitys_object_changes_only_when_its_save_commits` was red against M1's write-at-once (the object was there
    before the save). Then green, with the class, on RavenDB, InMemory and PostgreSQL (5/5 each).
- **2026-12-06: M6 done.** SeoTester is on the neutral surface, and its `.editorconfig` of SPARK069 suppressions is
  deleted. The app and its tests compile clean; the tests run on CI (owner, 2026-11-27: SeoTester.Tests is left to CI).
  PRD §4 lists each change.
  - **The pipeline's writes** are neutral patches: progress and the run's fields with `PatchSet`, the stages done
    with `PatchAppend`, and a page's findings with `Patch<PageResult>(id, change)`, which replaces the same check's
    finding. The crawl frontier and the per-host cool-down are written with `StoreAsync(entity, expectedVersion, id)`,
    so of two deliveries of one batch only one commits, and a lost race is `SparkStoreConcurrencyException`.
  - **Prefix reads** (`LoadRunPagesAsync`, the catalogue's snapshots) stream with `StreamStartingWithAsync`; the
    monitoring sweep evicts what it read in place of `NoTracking`, and `.In(...)` became a local list's `Contains`.
  - **The organization's deletion** (D26) is three `DeleteWhereAsync` calls, pages first; its export streams.
  - **The operator dashboard** counts users, organizations, sites and runs from `ISparkStoreStatistics`, by
    `store.GetCollectionName(type)`.
  - **The report PDF** (A4) is written with `ISparkEntityFiles` in the save that stores its `RunReport`, and read from
    `IFileStore` at `EntityKey(id, "report.pdf")`. On RavenDB that is the same attachment as before, so no migration.
    `Program.cs` calls `AddFiles()`: `files.UseFileSystem(root)` when `SeoTester:Files:Root` is set, RavenDB's
    attachments otherwise. The route table gains Files' five routes, which answer 404 without a file attribute;
    the snapshot was written from the default `files.txt` snapshot, since the class runs on CI.
  - **A framework fix, red first:** `AddFiles()` refused to start outside Development without a malware scanner,
    though SeoTester takes no upload. A model without a file attribute now needs no scanner
    (`A_model_without_a_file_attribute_needs_no_scanner`; `FileScanningTests` and `FileScanningStartupTests` 4/4).
  - **Stored types:** `TargetCooldown`, `CrawlFrontier`, `LookupCache` and `RunReport` are declared with
    `AddSparkStoredType<T>()`.
  - **Tests:** `SeoTesterHostFixture` derives from `SparkTestDriver`. `SeoTesterWebAppFactory.Boot` starts `Program`
    inside `SparkStoreOverride` and keeps the background services the pipeline needs. Organizations are seeded with
    `SparkJsonFixtures` after boot; `RunPagesTests` moved onto the shared host with ids of its own. The export proof
    (`CrawledContentTests`) keeps the smuggler export on RavenDB and reads every stored type's rows elsewhere.
    New: `SeoOrganizationDataTests` (the delete and the export). Nine classes carry `SparkDatabase=Any`, for M9.
  - **The model** synchronizes unchanged (same hash).
- **2026-12-05: M5 done.** MintPlayer is on the neutral surface, and its `.editorconfig` of SPARK069 suppressions is
  deleted. PRD §4 lists each change.
  - **D12, a song by any player's media id.** A view cannot run `MediaUrl.TryParse`, so `Song.MediaRefs` stores the
    parsed `platform/id` keys with every save: a stored getter, `[IgnoreProperty]`, so it stays out of the model.
    `Songs_ByYouTubeId` keeps its name (a view under another name would leave the native `Songs/ByYouTubeId` indexing
    for nothing) and fans out over the keys. `GET /api/songs/media/{platform}/{id}` answers the song through
    `IDatabaseAccess`, so the read rights and row security apply; a deleted song is not in the view. Songs saved before
    the getter have no keys, so `M_202612051200_SongMediaRefs` loads and saves them in batches of 100.
  - **`Likes_Count`** is a view of the same name: both lists fanned out, joined with `Concat`, reduced per subject.
  - **Found by running on PostgreSQL:**
    - `UserLike` and `MediaThumbnail` are stored documents but no persistent objects, so a relational store had no
      table for them. Both are declared with `AddSparkStoredType<T>()`. RavenDB and InMemory need nothing, so nothing
      failed until a test ran on SQL. The porting guide now says so.
    - **A generator gap, fixed in the framework.** In an app that references RavenDB.Client, the `[GenerateIndex]`
      view twin carried no `[DefaultIndex]`, so on another store `Person` had no default and the model hash differed
      (`SparkModelOutOfSyncException`). The twin now always claims the default. On RavenDB the native index shadows it,
      so the catalog never reads that claim, and a bare marker on a view claims nothing at compile time. Red first
      (`With_RavenDB_Client_referenced_the_view_twin_still_claims_the_default_for_another_store`); two snapshots and
      the multi-map count test gained the twin's marker line; the generator tests 762/762.
  - **`LegacyRedirects`** builds `songs%2F{id}` in lower case: ids are canonical and lower case (#536 D7), and
    prerender's canonical redirect compares path segments ordinally, so a capital cost a second 301.
  - **The thumbnail migration** streams songs through `ISparkSession.StreamAsync`.
  - **Tests:** `MintPlayer.Tests` boots the real `Program` through `MintPlayerAppTest` (`SparkAppRouteHost`), on the store
    `SPARK_TEST_DATABASE` names, with a pickup folder for mail. New: `SongByMediaTests` (three) and `LikesCountTests`.
    The recipient tests moved onto the app. 46/46 on RavenDB, PostgreSQL and InMemory; the importer's tests 50/50.
    The app-booting classes carry `SparkDatabase=Any`. The new tests were written after the code; their first runs
    failed on the model hash and the mail transport, not on the behaviour.
  - **The stale-row precondition is RavenDB's.** A relational or in-memory store applies a patch by loading and saving
    the row, which computes the getter, so the migration test checks "not found before" on RavenDB only, where
    production runs (D2). After the migration, the song is found on every store.
- **2026-12-05: M4 done.** The template offers RavenDB, SQL Server, PostgreSQL and InMemory, and writes a neutral tests
  project for each. `spark-index` writes a `SparkView`, and `spark new` takes the four stores. PRD §4 lists each change.
  - **Pinned before their first release** (PRD §4, Template): the template pins the relational packages, which have not
    shipped yet, against the manifest's "join after the first release" rule. D8, the owner's decision, came after that
    rule. A pin cannot outrun its package: the template is packed only on a release line
    (`dotnet-build-master.yml`, #568 D15), whose versioning step tags a never-released package at `major.0.0`
    (`VersionCalculator.Next`) before the pack reads the tags. The release line has no relational code yet.
  - **Three defects that predate #756, found by the local matrix** (`tools/template-matrix.mjs`, local only, owner
    2026-11-17):
    - **`--no-client` left a stray `#endif` in `Program.cs` (CS1028).** The template engine keeps a false block's
      `#endif` when it is the file's last line. It reproduced on the template at `fc95abe38`, the template's first
      commit. The client-only `partial class Program` moved to `Program.Client.cs`, which a source modifier leaves out.
      The shell component's last block had the same shape, with a harmless stray `//#endif`, and now ends in its class.
      `No_template_file_ends_with_a_conditional_directive` guards every template file: red first, on both.
    - **The tests project failed with SPARK001.** `MintPlayer.Spark.Testing`'s targets set the flag that exempts a
      test project from the source-generator check, but under `build\` they reached only a direct reference. Since
      #536 the tests project references `Testing.RavenDB`, which brings `Testing` transitively. Packed to
      `buildTransitive\` now; its `AGENTS.md` copy reaches the tests project too.
    - **A `--` inside an XML comment** of the new relational block in the host csproj (MSB4025). It was mine, not old.
  - **Tests:** the template tests 28/28 (new: a relational store's guard, each store's tests package and host
    package, the file-ending guard), the CLI tests 50/50 (new: `A_relational_store_takes_sign_in_and_every_feature_but_OpenSearch`,
    red first).
  - **The matrix, run locally** with `--no-client` on `MinimalInMemory`, `MinimalRaven`, `MinimalSqlServer`,
    `MinimalPostgreSql` and `Defaults`: every step green, the first run failing on the three defects above. On the two
    relational stores, synchronize wrote `Migrations/<Provider>/…_SparkModel.cs`, and the new `rebuild` step compiled
    it. The PostgreSQL variant took every item template. The generated `PersonTests` then passed on InMemory, SQL
    Server (LocalDB) and RavenDB (embedded); PostgreSQL's embedded server was not started here.
  - **Changed against the plan:** "the template's own tests generate and build each store choice" is the local matrix,
    not CI, by the owner's 2026-11-17 decision. The xunit tests check the content and the generator.
- **2026-12-05: M3 done.** HR and Fleet are on the neutral surface; their runs stay on RavenDB (D10). PRD §4 lists
  each change.
  - **Two `[DefaultIndex]` claims on Profession.** HR's synchronize stopped with exit 2: `Professions_Lookup`, now a
    view, and the generated `Professions_Overview` both claimed Profession. The index generator read no claim from a
    view, so the generated index kept its marker. `DefaultIndexClaims` now reads a view's named type,
    `[DefaultIndex(typeof(Profession))]`. A view's bare marker still cannot be read: its type sits in an expression body,
    which a referenced assembly's metadata does not hold. Red test first in `GenerateIndexGeneratorTests`, then green.
  - **A query through a view twin found no index on RavenDB.** Fleet's `Recent_Cars`, now
    `Query<VCar, Cars_Overview_View>()`, listed nothing in `QuerySelectionTests`. The twin is named `Cars_Overview` and
    is never deployed, because the native index of that name shadows it. RavenDB knows that index as `Cars/Overview`
    only: a query by `Cars_Overview` answered 404 against the local Fleet database, and the client throws
    `IndexDoesNotExistException`. `RavenSparkSession` now opens the native index of the view's name from the view's
    assembly, as `Query<VCar, Cars_Overview>()` did before. Red test first
    (`RavenSparkViewTests.A_query_through_a_shadowed_view_reads_the_native_index_of_its_name`), then green with the other
    view tests (25/25). HR's `VPeople` and its company's people take the same path.
  - **Typed references are stored in lower case** (typed ids D7), so HR's MCP parity test and the reference picker's
    E2E now expect the canonical id. RavenDB still loads either case.
  - **HR's demo seed** takes ids from `NewAsync` rather than readable ones, which a store with typed ids does not keep.
  - **Changed against the plan:** HR's and Fleet's tests keep their `BulkInsert` seeds. That is RavenDB's fast path for
    the output-budget test's 2,360 documents, and D10 keeps these tests on RavenDB.
  - **Run locally on RavenDB:** HR.Tests 7/7, Fleet.Tests 6/6, and the E2E classes over the ported code
    (`QueryColumnOrderTests`, `ReferencePickerPagingTests`, `MetadataEndpointAuthTests`, `QuerySelectionTests`,
    `JwtBearerCredentialTests`): 18 of 19 the first time, the one failure being the twin query above. After the fix,
    `QuerySelectionTests` and `QueryColumnOrderTests` again: 9/9.
- **2026-12-05: M2b done.** `apps/Readings` replicates SqlDemo's authors, both on PostgreSQL, through a PostgreSQL
  registry (PRD §4, D11).
  - **The refused delete first:** `ReplicationAcceptanceTests.A6_a_refused_delete_brings_the_copy_back_and_is_recorded`
    (an owner hook refuses the delete) passed at once on every store pair. The whole-row push already restores a
    refused delete, so no library change.
  - **SqlDemo as the owner:** `AddReplication`, `Module:Readings` (`Replicate/Authors`, `ReadEdit/Author`). Synchronize
    reported no model change and no migration. Security synchronize and verify pass.
  - **The app:** model, migrations, `App_Data` and ClientApp written by the synchronizer and copied from SqlDemo. Every
    synchronize and verify command passes, the build has no SPARK warning, and `nx run @spark-demo/readings:build`
    passes.
  - **The E2E:** `ReadingsTestHost` boots beside SqlDemo's host in SqlDemo's collection. `ReadingsReplicationTests`
    runs A10's four steps, an author each, and all four pass locally.
    - The modules call each other on their http URLs, because Replication's client validates server certificates and
      the hosts' certificates are self-signed. Certificate mode is Development, as in `CrossModuleE2EFixture`.
    - Changed against the plan: a page notification is output only (`PersistentObject.Notifications` has no setter),
      so the typed client drops it. The first run failed on that, after SqlDemo had refused the delete and pushed the
      row back. The test now reads the raw `po/load` body, as `DisableActionsTests` does.
  - **Measured locally:** the refused delete's round trip is 0.9 s. The class runs in 1.2 min alone, almost all of it
    the two hosts' boot. SqlDemo's collection with the pair runs in 2.0 min. A10 projected 40–80 s more on the shard.
    The CI shard time is read from the pull request's run.
  - Wired into `package.json` workspaces, the E2E `project.json` (implicit dependency and ClientApp input),
    `tools/test-local.mjs`, `tools/verify-coverage-paths.mjs` (the `readings` host report), `MintPlayer.Spark.slnx`
    and the "SqlDemo + Readings" launch profile.
  - **CI's model and security verify steps now cover SqlDemo and Readings** (`pull-request.yml`). SqlDemo was never
    in them. Both verify with no database reachable (run locally with no launch profile and dead ports), as the
    RavenDB apps do.
- **2026-12-05: M2 done.**
  - QnA's five files are on `ISparkSession`/`ISparkStore`, and its `.editorconfig` of suppressions is deleted.
  - QnA's catch of `RavenTimeoutException` was the one RavenDB-only behaviour. A test with indexing stopped showed
    that RavenDB's client already throws a plain `TimeoutException` when a query is still stale after its wait.
    `RavenTimeoutException` (not a `TimeoutException`) is its request timeout. So the contract is written on
    `ISparkSession.Query<T>(TimeSpan)` and guarded by `RavenQueryWaitTests`; it passed at once.
  - SparkId's relying-party tests boot SparkId's own `Program` (`SparkAppRouteHost.Start`).
  - SparkId, DemoApp and QnA tests carry `SparkDatabase=Any`. QnA.Tests gained the PostgreSQL and InMemory databases.
  - Run once on RavenDB, InMemory and PostgreSQL: SparkId 3/3, QnA 5/5 each.
- **2026-12-05: M1 done, with the porting guide** ("Porting a RavenDB app" in `docs/guide-relational-stores.md`).
  Every API name in its table was checked against `ISparkSession`/`ISparkStore`.
- **2026-12-05: M1, a write within a save.** `ISparkEntityFiles` in Files: `StoreAsync` and `CopyAsync` take the
  save's `ISparkSession`. RavenDB joins the batch, so a new entity's document gets its attachment in the same commit,
  and a failed commit leaves none. Any other store writes at once, and the app's sweep reconciles. Deletes stay with
  the app, after its commit. Four tests, red first except the failed-commit guard, which passed against the empty stub
  as it must. Files' README documents it.
- **2026-12-05: M1, a size in Files' listing.** `SparkStoredObject.Length`, reported by all four stores. Its tests:
  `A_listing_reports_each_objects_length` in the conformance suite, and a new
  `RavenAttachmentFileStoreListingTests`, since the suite covers only the object stores and RavenDB's listing had no
  test. Both red at 0 first.
- **2026-12-05: M1, the wait for a new view's build.** `RavenIndexDeployment.WaitForNewViews` waits, bounded at
  five minutes, for each view the database did not hold before. Its polling starts at 10 ms and doubles, so a fresh
  test database adds milliseconds. Red first: right after `Deploy`, the view over 5,000 seeded employees was stale,
  and an expired bound logged nothing. Green after.
- **2026-12-05: spike A5 done** (PRD §9), deciding O8 through D7's procedure: convert. A view keeps the native
  class's name, and the deploy deletes the leftover `X/Y` and builds `X_Y` from scratch (#716). It cannot side-by-side,
  because its name is also the SQL view's. #717's tests already fail when both are deployed. Measured in a throwaway
  local database: 50,000 commit-shaped documents in 4.46 s, and 50,000 likes reduced to 2,000 subjects in 0.70 s.
  Production's volumes (156 likes; commits within ~8,400 non-coverage documents) make it under a second. Ingestion
  reads `Commits_ByRepository`, so a partial view would mean wrong writes. M1 therefore adds a bounded wait inside
  `UseSpark`, before Kestrel and the hosted services start. Not timed on a copy of production, since this machine has
  none.
- **2026-12-05: spike A4 done** (PRD §9), deciding O5 as D13. The apps' bytes go through Files' `IFileStore`, not
  `SparkFile`, which is a user-facing file with scanning and serving. On RavenDB that is still attachments. Every name
  but CodeCoverage's `sessions/…` is Files-legal and adopted as it is. Those are renamed server-side, which shares the
  bytes: measured in a throwaway local database, unique attachments stayed at 2,000 through the copy, and 2,000 renames
  took 0.19 s. Files lacks a write within a save and a size in its listing, so M1 adds both. Changed against the plan:
  the pipeline runs and the pre-migration read become M8's acceptance, since they need the port, and nothing was timed
  on a copy of production, since this machine has none.
- **2026-12-05: spike A9 done** (PRD §9): `LegacyBranchCompatibility` has nothing left to convert. Its migration
  (`M_202609190900`) is a whole-collection scan that is marked only once it completes, and production has started
  since, the latest deploy being run 47556409200. Nothing writes the old shape any more, and the deploy stops the old
  container first. Changed against the plan: no count on a copy, since this machine has none. The PRD gives the query.
- **2026-12-05: spike A10 done** (PRD §9): the Replication demo is `apps/Readings`, a copy of SqlDemo's authors with a
  PostgreSQL registry. Its cost was read from PR #768's E2E trx files (run 47551441390). A host's boot is the cost
  (17–74 s gaps; SqlDemo's tests run 5 s), so the pair adds about a minute to SqlDemo's shard. The refused delete it
  shows has no acceptance test yet, so M2b writes one first.
- **2026-12-05: A7 fixed:** the override skipped every `Use…()` in its scope, Replication's registry builder included,
  so HR and Fleet would have booted without a registry under it. It now overrides only the builder `AddSpark` handed
  it. Red test first. HR's, Fleet's, Mercator's and SeoTester's route snapshots were run this time.
- **2026-12-05: spike A8 done** (PRD §9): SPARK069, an error from the start.
  - A first version bound every identifier and cost 8.76 s on CodeCoverage's build. Rewritten on operations and
    symbols, it costs 0.14 s and reports the same files.
  - 179 files in seven apps carry a per-file `.editorconfig` suppression naming their milestone. Every app builds.
  - Each difference from PRD §2.1's grep counts is explained: migrations, unused usings, and native indexes that never
    spell `Raven`.
