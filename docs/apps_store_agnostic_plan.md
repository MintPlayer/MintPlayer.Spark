# Every app on the store-neutral surface: plan

Issue [#756](https://github.com/MintPlayer/MintPlayer.Spark/issues/756). Branch `feat/756-apps-store-agnostic`. The
findings, design and open questions are in [`apps_store_agnostic_PRD.md`](apps_store_agnostic_PRD.md).

## 1. Status (2026-12-05)

**Investigated; nothing built.** The PRD records the inventory of every app (§2.1), the neutral replacement for each
RavenDB construct (§2.2) and eleven framework gaps (§2.3). Every decision is proposed and open (PRD §7, O1–O8). The
spikes below wait for O1–O3, because those answers decide how far each spike has to go.

## 2. Spikes

Each spike ends with an entry in a new PRD section, "Spike results", with evidence: numbers, file:line, a red→green
test.

| # | Question | Done when | Gap | Status |
|---|---|---|---|---|
| **A1** | **Async LINQ operators.** Neutral `FirstOrDefaultAsync`, `AnyAsync`, `SingleAsync`, `SumAsync`, `MinAsync`, `MaxAsync` over a query from `ISparkSession`. Do they belong on the session, as `ToListAsync` and `CountAsync` do, or as `IQueryable` extensions that dispatch on the provider (RavenDB's `LinqExtensions`, EF's `EntityFrameworkQueryableExtensions`, InMemory's sync path)? Pick one shape (design-it-twice). | A conformance test per operator on RavenDB, InMemory, SQL Server and PostgreSQL, including an empty result and a projection. Every Raven async call in CodeCoverage, SeoTester and QnA has a 1:1 replacement. | G1 | open |
| **A2** | **A field write inside the unit of work.** `Patch` (set a field), `Increment`, a list remove, an upsert by key and a set-if-different, deferred to `SaveChangesAsync` and atomic with the session's other writes. On RavenDB: `Advanced.Patch`/`Increment`/`PatchCommandData`. On EF: a tracked update or `ExecuteUpdate` inside the save's transaction. Which one keeps "no load, no concurrency conflict"? Revisions (`ISparkRevisions`) must still record every write path (#536 S8). | Two sessions patching different fields of one row both commit on every provider. SeoTester's 29 patches, Mercator's increment and CodeCoverage's three JavaScript patches (`KnownChecks`, `RulesetNoticeBell`, `DependencyFileMergeQueue`) each map onto it. A revision is written. | G2 | open |
| **A3** | **Reading and deleting by id prefix.** A neutral `StreamStartingWithAsync<T>(prefix)`, and a replacement for CodeCoverage's sweeps across collections (`DeleteRepositoryDataRecipient.cs:162`, `DeletePullRequestBuildsRecipient.cs:60`): one `DeleteWhereAsync` per stored type found through `ISparkStoredTypes`, or a parent id stored on each child? Check the prefix escaping (`_`, `%`) on SQL, and Guid and integer keys, where `startAfter` throws (#536 M6d). | `DeleteRepositoryDataRecipient` deletes the same documents on RavenDB as it does today, and the same rows on PostgreSQL. SeoTester's `{siteId}/pages/{hash}` read runs on both. | G3 | open |
| **A4** | **Attachments → Files.** Can Files adopt CodeCoverage's existing report attachments in place, giving them a `StoredFile` over today's attachment name on RavenDB, with no byte copy? What does the data migration write, and how long does it take on a copy of the production `Coverage` database (never production itself)? Then the same for Mercator's content and SeoTester's PDF. | `UploadIngestor` → `ParseSessionRecipient` → `ReapReportAttachmentsCronJob` runs on RavenDB with Files' attachment store and on PostgreSQL with the FileSystem store. A pre-migration document's reports still read after the migration. | G4 | open, decides O5 |
| **A5** | **A native index becomes a view on production RavenDB.** Which name does a view deploy under (`X_View`, `X/View`)? Is the old native index removed in the same deploy? How long does the rebuild take on a copy of the `Coverage` and `MintPlayer` databases? What do queries see while it runs? #716 (a view next to a leftover native index broke messaging) is the failure to rule out. | A written deploy procedure. The rebuild is timed for `Likes_Count`, `Commits_ByRepository` and `ApiTokens_Overview`. A test fails when a native index and its view are both deployed. | G5 | open, decides O8 |
| **A6** | **A RavenDB-only feature in an agnostic app.** HR and Fleet use Replication, and SPARK060 refuses it next to another store at compile time. Can the store come from configuration, with Replication registered only on RavenDB, and SPARK060 still catching a real mistake? Or does each store need its own registration branch? | HR starts on RavenDB with Replication and on PostgreSQL without it, from one `Program.cs`. SPARK060 still fires for an unconditional `AddReplication` next to `UsePostgreSql`. | G11 | open, decides O4 |
| **A7** | **The neutral app test harness.** `SparkAppRouteHost` over `ISparkStore` instead of `IDocumentStore`; JSON fixture seeding over `ISparkSession`; a neutral wait for indexes; the E2E host's `SparkAppDescriptor.Store` used by an app besides SqlDemo. | DemoApp's and SparkId's route snapshots run on InMemory and PostgreSQL. One HR test class seeds from JSON on all four providers. | G7 | open |
| **A8** | **The analyzer** (PRD D6). It reports a `Raven.*` type in an assembly that declares a `SparkContext`, outside the seams: the registration, a migration that takes `IDocumentStore?`, a type marked RavenDB-only. How many hits on master, and how many false positives? | Run against master: hits per app, which should match PRD §2.1. Zero false positives on SqlDemo and the libraries. | G8 | open |
| **A9** | **CodeCoverage's `LegacyBranchCompatibility`.** It converts old documents from Raven's raw JSON (`BlittableJsonReaderObject`) as they load. How many documents still need it on a copy of the production database? Can a one-time data migration rewrite them, so the conversion can be deleted? | A count of the documents it still touches, then a migration that rewrites them, run on the copy. After it, the conversion has nothing left to convert. | — | open |

**Gates:**
- A1, A2, A3 and A7 gate M1 (the framework).
- A5 gates every milestone that turns a native index into a view.
- A4 gates M6–M8 (attachments).
- A6 gates M3.
- A8 and A9 can run at any time.

## 3. Grilling rounds

None yet. Round 1 is the owner's answers to PRD §7 (O1–O8).

## 4. Milestones

Every milestone keeps RavenDB green at each commit. "Tests" means the classes the change touches, run once at the end
of the milestone.

- **M0. Owner decisions:** O1–O8 answered and recorded in the PRD as decisions. O2 decides how the milestones below map
  onto pull requests.
- **M1. Framework gaps** (PRD D4): A1, A2, A3 and A7 built in `libs/`, with a conformance test each on all four
  providers. The analyzer (A8) lands as a warning. The relational guide gets a section "Porting a RavenDB app", with
  the replacement table of PRD §2.2.
- **M2. Small demos:** SparkId, DemoApp, QnA (PRD §4). Their tests move to the neutral harness and carry
  `SparkDatabase=Any` where they need no RavenDB (O3).
- **M3. HR and Fleet** (PRD §4):
  - `HRContext` onto `People_Overview_View`, which closes the issue's own example;
  - `Professions_Lookup` becomes a view;
  - the JavaScript migration goes behind the seam;
  - string references become `Id<T>?`;
  - Replication per O4/A6;
  - Fleet's `IRavenQueryable`, `Include` and `Store` option;
  - the tests of both.
- **M4. The template** (PRD D8): PostgreSQL and SQL Server choices, a neutral tests project for every store, and the
  `SparkIndex` item template emitting a `SparkView`. The template's own tests generate and build each store choice.
- **M5. MintPlayer** (production, S–M):
  - the session swap;
  - `Songs_ByYouTubeId` per O6;
  - `Likes_Count` per O8 and A5;
  - the thumbnail migration;
  - `LegacyRedirects` checked against lowercase ids;
  - its tests.
- **M6. SeoTester** (production, L):
  - the session and store swap;
  - patches onto A2, prefix reads onto A3, the PDF onto Files (A4);
  - delete-by-query and collection statistics onto the neutral contracts;
  - `SeoTesterHostFixture` onto the neutral harness.
- **M7. Mercator** (production, XL):
  - `DrawingService` onto `ISparkSession`;
  - content onto A3 and A4;
  - `Storage_ByOwner` as a `Concat` + `Reduce` view (A5);
  - `DeleteByQueryOperation` and `Increment` onto the neutral contracts;
  - its tests, including the E2E flows that save drawings.
- **M8. CodeCoverage** (production, XL), in slices that each leave the app deployable:
  - **M8a:** the mechanical swap from `IAsyncDocumentSession` and `IDocumentStore` to `ISparkSession` and `ISparkStore`
    (~150 files), with RavenDB's semantics unchanged;
  - **M8b:** Raven async LINQ onto A1;
  - **M8c:** prefix reads and the two sweeps onto A3;
  - **M8d:** report files and avatars onto Files (A4, O5), with the data migration;
  - **M8e:** the three JavaScript patches onto A2;
  - **M8f:** the four raw RQL queries and `ForgeQualifiedIdVerifier`;
  - **M8g:** the 19 JavaScript migrations and `BulkOperation` behind the seam (PRD D3(b));
  - **M8h:** `LegacyBranchCompatibility` per A9;
  - **M8i:** the two hand-written indexes as views (A5);
  - **M8j:** `CoverageRavenTest` split into a neutral base and a RavenDB base. The store-free classes carry
    `SparkDatabase=Any`.
- **M9. Close-out:**
  - the analyzer becomes an error (O7);
  - CI's PostgreSQL job runs the apps' `SparkDatabase=Any` classes (O3), joining that job, not adding a matrix entry;
  - CLAUDE.md gets one line: a new app is store-neutral;
  - the issue is closed.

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
