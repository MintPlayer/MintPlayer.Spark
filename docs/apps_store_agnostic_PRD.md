# Every app on the store-neutral surface: PRD

Issue: [#756](https://github.com/MintPlayer/MintPlayer.Spark/issues/756), "Some apps are still on the hard-coded ravendb
paths". Builds on the relational providers ([#536](https://github.com/MintPlayer/MintPlayer.Spark/issues/536),
[`relational_providers_PRD.md`](relational_providers_PRD.md)), the storage-agnostic core (#551) and typed ids (#713,
[`typed_ids_PRD.md`](typed_ids_PRD.md)). The spikes, milestones and log are in
[`apps_store_agnostic_plan.md`](apps_store_agnostic_plan.md).

Status (2026-12-06): **every spike is done, and every milestone but CodeCoverage's tests: M8j had stopped short. The rest
moves to a store-neutral test driver, issue [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777), in a
pull request of its own (owner, 2026-12-06; D16). The pull request is #773. The gaps G1, G2, G3, G4, G7 and
G8 are closed in `libs/` (§9). SPARK069 holds every app, and no suppression is left. A10 designed the Replication
demo (`apps/Readings`). A9 found nothing left for `LegacyBranchCompatibility` to convert. A4 decided O5 (D13), and A5
decided O8 (D7), with the wait for a new view built. The porting guide is "Porting a RavenDB app" in
`guide-relational-stores.md`. M2 ported the small demos (SparkId, DemoApp, QnA, §4). M2b added `apps/Readings`, which
replicates SqlDemo's authors on PostgreSQL (§4, D11). M3 to M8 ported HR, Fleet, the template, MintPlayer, SeoTester,
Mercator and CodeCoverage (§4), and CI's PostgreSQL job runs the apps' neutral classes (M9).** Grilling round 1 (owner, 2026-12-05, plan §3) decided O1
and O4 and refined D8. Replication moved to its own issue, [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766),
which is merged (PR #768). Round 2, after #766, decided O2 (one pull request), O3 (D10, D11), O6 (D12) and O7 (D6).
Spike A4 decided O5 (D13) and spike A5 decided O8 (D7). The findings come from four
read-only passes at master `6579d6cfc`: one per group of apps, and one over `libs/` and `docs/` for the neutral
replacements and the gaps. The headline counts were checked again by hand (§2.1). Counts are grep counts. Read them as
sizes, not as exact numbers.

## 1. Goal

#536 made Spark run on RavenDB, SQL Server, PostgreSQL and InMemory. It proved that with a new app, `apps/SqlDemo`
(relational PRD §10 O3). **No milestone of #536 ported the existing apps** (relational plan §4; its "Apps: M6d" is the
`libs/apps` library, not `apps/`). Plan M7g even kept `apps/MintPlayer`'s `Likes_Count` as a native RavenDB index on
purpose. So all the apps except SqlDemo and DemoApp are still written against RavenDB. #756 is that gap.

**A store-agnostic app** (proposed, D1) is one where:

1. **The store is named in one place**, the registration in `Program.cs` (`spark.UseRavenDb()` and the like).
2. **No `Raven.*` type appears in app code** outside that line and the explicit RavenDB-only seams of D3. App code talks
   to `ISparkSession`, `ISparkStore` and the neutral contracts in `libs/spark/MintPlayer.Spark.Abstractions/Storage`.
3. **Indexes are `SparkView`s.** A context root is a plain `IQueryable<T>`, from `Session.Query<T>()` or
   `Session.Query<TRow, TView>()`.
4. **The app's tests run on the neutral harness** (`SparkTestDriver`, `SparkEndpointFactory<TContext>`), with the store
   chosen by `SPARK_TEST_DATABASE`. They are proven on at least one store besides RavenDB (O3), except HR's and
   Fleet's, which carry the RavenDB ETL proof of concept and stay on RavenDB (D10).

**Not the goal** (D2, owner, 2026-12-05): moving a production database off RavenDB. CodeCoverage, SeoTester,
MintPlayer and Mercator stay on their RavenDB databases. #756 makes their code portable and proves it in tests.
**Production documents stay as they are wherever possible.** Where a port cannot avoid a change to stored documents, a
RavenDB data migration (`ISparkMigration`) makes it. Copying data between providers stays the developer's own one-shot
migrator (relational PRD §11, D23 rule 11).

## 2. Findings

### 2.1 The apps (master `6579d6cfc`)

| App | Production | Store today | Raw RavenDB in production code | Native indexes | Tests bound to RavenDB | Size |
|---|---|---|---|---|---|---|
| **CodeCoverage** | yes | `UseRavenDb` | ~154 files: `IAsyncDocumentSession` injected in ~115, `IDocumentStore` in 11 (32 `OpenAsyncSession`); only 5 files use `ISparkSession` | 2 hand-written (`Commits_ByRepository`, `ApiTokens_Overview`), 7 `[GenerateIndex]` | `CoverageRavenTest : RavenTestDriver` is the base of 143 classes: ~1,900 of ~2,900 test methods | **XL** |
| **SeoTester** | yes | `UseRavenDb` | 27 files (16 sessions, 14 stores) | none (its queries run on auto-indexes) | 25 of 48 test files, through `SeoTesterHostFixture : RavenSparkTestDriver` | **L** |
| **Mercator** | yes | `UseRavenDb` | 9 files, ~100 hits, most in `Services/DrawingService.cs` | `Storage_ByOwner` (multi-map + reduce) | 6 of 14 test files | **XL** |
| **MintPlayer** | yes | `UseRavenDb` | 8 files; 5 inject `IAsyncDocumentSession` for Query/Load/Store/Save only | `Likes_Count` (fan-out reduce, kept native by #536 M7g), `Songs_ByYouTubeId` (unused) | 1 of 4 test files | **S–M** |
| **HR** | demo | `UseRavenDb` | 4 files; `HRContext.cs:5,12`, the issue's example (`using Raven.Client.Documents.Linq`, `Query<VPerson, People_Overview>()`) | `Professions_Lookup` (hand-written, a concatenated `[Search]` label) | 4 of 4 (`BulkInsert`, `WaitForIndexing`) | **M** |
| **Fleet** | demo | `AddSparkFull` with no `Store`, so RavenDB | 3 files: `IRavenQueryable`, query `.Include()`, `WaitForIndexesAfterSaveChanges` | none hand-written | 3 of 3 | **M** |
| **QnA** | demo | `UseRavenDb` | 5 files: `WaitForNonStaleResults`, `RavenTimeoutException`, Raven `AnyAsync` | none | 1 of 2 (the route snapshot) | **S–M** |
| **SparkId** | demo | `UseRavenDb` | none: already on `ISparkSession`/`ISparkStore` | none | 2 of 2 | **S** |
| **DemoApp** | demo | `UseInMemory` | none | none | the route snapshot, on `RavenSparkTestDriver` | **S** |
| **SqlDemo** | demo | `UsePostgreSql` | none | views only | neutral | done: the reference |
| **Readings** (new in M2b, D11) | demo | `UsePostgreSql` | none | none | E2E only, beside SqlDemo | done: Replication's reference |
| **Template** (`libs/templates/…/SparkApp`) | shipped | RavenDB or InMemory | `Person` has a string id; the `SparkIndex` item template emits `SparkIndexCreationTask` | — | the tests project exists only for RavenDB | **M** |

Not in scope: `apps/Iconic` and `apps/ReferenceData` have no tracked files on master (Iconic is draft PR #699);
`apps/MailRelay` and `apps/SparkSchemas` host no Spark app; CodeCoverage's git sidecars and SeoTester's fetcher have no
database by design; `MintPlayer.Migration` stays RavenDB (D9).

### 2.2 What the apps use, against what the neutral surface offers

The replacement column is what exists today. A **gap** has no neutral contract; §2.3 ranks them.

| RavenDB construct | Neutral replacement today | Who uses it |
|---|---|---|
| `IAsyncDocumentSession`, `IDocumentStore` | `ISparkSession` (scoped), `ISparkStore.OpenSession()`, `SparkContext.Session` | every RavenDB app |
| `IRavenQueryable<T>` | plain `IQueryable<T>` (`SparkContextQueryables.cs`) | Fleet, CodeCoverage (5) |
| Raven `ToListAsync`, `CountAsync` | `session.ToListAsync(query)`, `session.CountAsync(query)` (`ISparkSession.cs`) | CodeCoverage (~60), SeoTester (~30) |
| Raven `FirstOrDefaultAsync`, `AnyAsync`, `SingleAsync`, `SumAsync`, `MaxAsync` | `session.FirstOrDefaultAsync(query)`, `AnyAsync`, `SingleAsync`, `SingleOrDefaultAsync`, `FirstAsync` (`SparkSessionQueryExtensions`; gap G1, closed by A1, §9) | CodeCoverage, SeoTester, QnA |
| `Customize(WaitForNonStaleResults)` | `Query<T>(TimeSpan)`, `ISparkStore.WaitForConsistencyAsync` | CodeCoverage (4), SeoTester (5 + 14 in tests), QnA |
| `.Search()` | `string.Contains` (`LIKE` off RavenDB); site search through `StoreSearchProvider` | none in app queries |
| query `.Include()` | `LoadAsync(ids, includePaths)`, `PreloadAsync` | Fleet, CodeCoverage (1) |
| `.Statistics(out …)` | a separate `CountAsync` | CodeCoverage (2) |
| `Query<T, TIndex>` over a native index | `SparkView<TRow>` + `Query<TRow, TView>`; `[GenerateIndex]` already emits `{Index}_View` beside the native index | HR, Fleet, CodeCoverage, MintPlayer, Mercator |
| multi-map + reduce index | a view with `Concat` and `Reduce` (`RavenMultiMapViewIndex`, `NeutralReduceViewTests`) | Mercator `Storage_ByOwner` |
| `FieldIndexing.Search`, .NET code in a map (`Regex`) | **gap G5** | HR `Professions_Lookup`, MintPlayer `Songs_ByYouTubeId` |
| `Advanced.Patch`, `Increment`, `Defer(PatchCommandData)` | `PatchSet`, `PatchIncrement`, `PatchAppend`, `Patch(id, change)` for a script's merge (gap G2, closed by A2, §9) | SeoTester (29 single-field patches + 1 JS), Mercator, CodeCoverage (3 conditional JS) |
| `PatchByQueryOperation`, `DeleteByQueryOperation` | `UpdateWhereAsync` (constants only), `DeleteWhereAsync` | CodeCoverage migrations (19), HR migration, Mercator, SeoTester |
| `StreamAsync(startsWith:)`, cross-collection prefix sweeps | `StreamStartingWithAsync<T>(prefix)`, `object` for a sweep across collections; `LoadStartingWithAsync` (paged) (gap G3, closed by A3, §9) | CodeCoverage (21), SeoTester, Mercator, MintPlayer migration |
| attachments | Files' `IFileStore` / `ISessionFileStore` (RavenDB attachments are its default on RavenDB) | CodeCoverage (report files, avatars), Mercator (content), SeoTester (PDF), Fleet — **gap G4** |
| `@expires` set by hand | `SetExpiry`, `IExpiring` | CodeCoverage (1); SeoTester already neutral |
| compare exchange | `Reserve`/`Release`, `ISparkAtomicValues`, `ISparkStoreLock` | `MintPlayer.Migration` only |
| raw RQL, `DocumentQuery`, `Operations`, `Maintenance` | none; the pattern for RavenDB-only work is D3(b) | CodeCoverage (4 RQL, `BulkOperation`, `ForgeQualifiedIdVerifier`), SeoTester (collection statistics → `ISparkStoreStatistics`) — **gap G6** |
| `OptimisticConcurrencyMode`, `ConcurrencyException`, change vector | `session.OptimisticConcurrency`, `StoreAsync(expectedVersion)`, `SparkStoreConcurrencyException`, `GetVersion` | CodeCoverage (16), SeoTester, Mercator |
| `BulkInsert` | `StoreAsync` + `SaveChangesAsync` in batches | HR tests, SeoTester tests |
| Replication (ETL, SyncActions) | none yet; #766 makes it store-neutral (G11) | HR, Fleet |
| hand-built hierarchical ids (`{siteId}/pages/{sha}`, `Commits/{repo}/{sha}/builds/…`) | `Id<T>` with a natural key; `[IdTemplate]` is designed but not built (`typed_ids_PRD.md`) | CodeCoverage (~59 builders), SeoTester (5), Mercator, MintPlayer (1) — G10 |

### 2.3 Gaps outside the apps

Ranked by how many apps each blocks. Each one is fixed in the framework, never worked around per app (D4).

- **G1. Async LINQ operators** (closed by A1, §9). `ISparkSession` materialises a query only through `ToListAsync` and `CountAsync`
  (`ISparkSession.cs`). There is no neutral `FirstOrDefaultAsync`, `AnyAsync`, `SingleAsync`, `SumAsync`, `MinAsync` or
  `MaxAsync`, and sync enumeration is refused on RavenDB. ~90 call sites in CodeCoverage and SeoTester, plus QnA.
  `.Take(1)` + `ToListAsync` works but reads worse at every one of them.
- **G2. A field write inside the unit of work** (closed by A2, §9). SeoTester sets single fields with `Advanced.Patch` 29 times, and they
  commit atomically with the session's other writes. Mercator increments; CodeCoverage defers three conditional
  JavaScript patches:
  - an upsert by key (`MergeQueue/KnownChecks.cs:94`);
  - a push that skips duplicates (`RulesetNoticeBell`);
  - a set-if-different that avoids an optimistic-concurrency clash (`DependencyFileMergeQueue`).

  The relational PRD §4.1 promises "a field, or `ISparkSession.Increment`" for counters, and **`Increment` did not
  exist** at master `6579d6cfc` (checked: no such member in `libs/spark`); A2 adds it as `PatchIncrement`.
  `UpdateWhereAsync` runs at once, outside the save, with constants only.
- **G3. Reading by id prefix** (closed by A3, §9). CodeCoverage streams by prefix 21 times. Two of them are `StreamAsync<object>` sweeps
  across collections (`DeleteRepositoryDataRecipient.cs:162`, `DeletePullRequestBuildsRecipient.cs:60`), because its
  ids nest across collections. SeoTester reads `{siteId}/pages/{hash}` back by prefix. `LoadStartingWithAsync` pages,
  but cannot stream. On SQL, each collection is its own table, so a sweep across collections has to become one delete
  per type, and `startAfter` paging works only for text and natural keys (relational plan M6d).
- **G4. Attachments.** The Attachments capability exists only on RavenDB. CodeCoverage saves report files as attachments
  in the same `SaveChanges` as the `Build` (`Ingestion/UploadIngestor.cs:172`), reads them in three places and reaps them
  with `GetNames` (`ReapReportAttachmentsCronJob`). Files already covers a store that cannot join the save: it copies
  the upload before the commit, deletes after it, and lets a reconcile sweep clean up (`IFileStore.cs:26-37`). Files
  also uses RavenDB attachments by default on RavenDB. Moving onto Files still changes the stored shape (Files' keys and
  `StoredFile` members), so production data needs a migration (spike A4). *(Designed by A4, §9 and D13: Files' store,
  a rename for CodeCoverage's `sessions/…` names only, and two Files additions in M1.)*
- **G5. Native-index features a `SparkView` cannot express.** These are full-text `Search` fields, analyzers, .NET
  code such as `Regex` in a map, JavaScript indexes, dynamic fields and spatial. Two apps hit this: HR's
  `Professions_Lookup` (a searchable concatenated label) and MintPlayer's `Songs_ByYouTubeId` (`Regex`, and nothing
  queries it).
  - A view's `Load` needs a typed `Id<T>` on SQL; a `string [Reference]` is refused (`RelationalViewRenderer`).
  - Turning a production native index into a view rebuilds it. That is why #536 M7g kept `Likes_Count` native.
  - A view next to a leftover native index of the same name collided once already (#716): the view's `X_Y` against
    the native `X/Y` broke messaging.
- **G6. Raw RQL, `DocumentQuery`, `Operations`, `Maintenance`.** These have no neutral contract and need none. The
  libraries keep RavenDB-only work behind `[Inject] IDocumentStore?` and skip it when `ProviderName != RavenDb`
  (`libs/authorization/…/Migrations/M_202611251200_UserLookupReservations.cs:28-34`). The apps' 19 JavaScript data
  migrations, `BulkOperation` and `ForgeQualifiedIdVerifier` either take that seam or are retired.
- **G7. The app test harness** (closed by A7, §9, except the E2E host, which M2b's app uses). The pieces that were still
  RavenDB-only:
  - `SparkAppRouteHost.AssertSnapshotAsync` takes an `IDocumentStore` (`tests/Shared/SparkAppRouteHost.cs:38,47`). It
    alone keeps DemoApp's, SparkId's and QnA's route-snapshot tests on RavenDB.
  - JSON fixture seeding, `RqlRecorder` and `DeployIndexesAsync`/`WaitForIndexesAsync` in the testing packages.
  - The E2E host (`SparkAppDescriptor.Store`), which lives in the E2E test project and is not a package.
- **G8. No analyzer** (closed by A8, §9: SPARK069) flags `Raven.Client` in app code. SPARK050 covers MCP tool classes only. Three planned diagnostics
  from #536 were never built:
  - one for `x.Id` in raw-session queries (relational PRD, M3);
  - one for `SparkView` mistakes (§2.3);
  - one for `Split('/')` on `Id<T>.Value`.
- **G9. The template** offers RavenDB or InMemory only. It writes the tests project only for RavenDB, on
  `RavenSparkTestDriver` (`template.json:16,29-31`).
- **G10. Hierarchical ids.** `[IdTemplate]` is designed but not built. The hand-written id builders and their
  `Split('/')` parsers stay until it is.
- **G11. Replication is RavenDB-bound in both directions today** (`libs/replication`).
  - Owner → consumer is RavenDB ETL (`EtlTaskManager`), driven by a JavaScript `EtlScript` on `[Replicated]`. ETL needs a
    paid licence; Community fails the deploy with `LicenseLimitException`.
  - Consumer → owner (write-back) is an HTTP `POST` to the owner's `/spark/sync/apply`. It is carried by RavenDB: a
    `SparkSyncAction` document, a subscription worker on a RavenDB session, a RavenDB counter for its attempts
    (`RetryNumerator`), and a shared `SparkModules` RavenDB database for discovery.
  - `AddReplication` declares `SparkRequiresStore(Provider = RavenDb)` (SPARK060).

  **Decided (owner, 2026-12-05): Replication becomes store-neutral in its own issue,
  [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766), picked up first.**
  - On RavenDB, owner → consumer uses ETL when the licence has it, and an HTTP sync otherwise. Every other store uses
    the same HTTP sync.
  - Consumer → owner is SyncActions on every store.
  - No backward compatibility.

  `Search.OpenSearch` and Files' default attachment store stay RavenDB-only and declare it (SPARK060). An agnostic app
  uses them only behind D3(a).

### 2.4 The hardest items per app

- **CodeCoverage:**
  - report files and avatars as attachments (G4);
  - cross-collection prefix sweeps (G3);
  - the three conditional JS patches (G2);
  - `Services/LegacyBranchCompatibility.cs`, which converts old documents as they load, from Raven's raw document
    JSON (spike A9);
  - 19 JavaScript migrations (G6);
  - ~1,900 test methods on `CoverageRavenTest`.
- **SeoTester:** **Done in M6** (§4). The 29 single-field patches and the JavaScript `PatchCommandData` at
  `Crawler/RunPipeline.cs:144` (G2); page ids nested under the site's id and read by prefix (G3, G10); the PDF
  attachment (G4).
- **Mercator:** drawing content as id-prefixed documents plus attachments (G3, G4); `Storage_ByOwner`'s `CreatedBy` is a
  string, so the view cannot join on it on SQL, though it needs no join today (G5); `DeleteByQueryOperation`,
  `Advanced.Increment` (G2).
- **MintPlayer:** **Done in M5** (§4).
  - `Songs_ByYouTubeId` (widened to every platform, with an endpoint: D12);
  - `Likes_Count` (G5, O8);
  - `LegacyRedirects.cs:21` builds `Songs%2F{int}` with a capital letter, which the lowercase ids (#536 D7) may break;
  - search falls back to the RavenDB `Spark_Search` index when OpenSearch is down. On another store,
    `StoreSearchProvider` takes that place.
- **HR and Fleet:** Replication (G11: waits for #766). `AddSparkFull` picks RavenDB when `Store` is null.
  `Professions_Lookup` (G5).
- **QnA, SparkId, DemoApp:** G1 and G7 only.
- **Template:** G9, plus the `SparkIndex` item template. **Done in M4** (§4).

## 3. Design direction (owner's decisions marked; the rest proposed, open to the owner's override)

- **D1. What "store-agnostic app" means:** the four rules in §1.
- **D2. Production data stays on RavenDB, and its documents stay as they are** (owner, 2026-12-05, O1). #756 delivers
  portable code, proven by tests, not a database move. Where a port cannot avoid a change to stored documents, a RavenDB
  data migration (`ISparkMigration`) makes it, and the milestone says so. Index rebuilds are not document changes, but
  are measured (D7).
- **D3. RavenDB-only code is allowed only behind one of three explicit seams:**
  - (a) a feature package that declares its store requirement and is refused elsewhere (SPARK060): OpenSearch.
    Replication leaves this list with #766;
  - (b) a data migration or one-shot command that takes `IDocumentStore?` and skips itself on another store, the
    pattern the libraries already use (G6);
  - (c) the registration line in `Program.cs`.

  Nothing else in an app names RavenDB. The analyzer (D6) allows exactly these.
- **D4. The framework fixes the gaps.** G1, G2, G3 and G7 become neutral contracts in `libs/`, each with a conformance
  test on all four providers, before any app uses them. Framework behaviour lives in the library; the apps only call
  it.
- **D5. Order:** framework gaps first, because each unblocks several apps. Then the demos, smallest first (SparkId,
  DemoApp, QnA, HR, Fleet), then the template. Then the production apps, smallest first (MintPlayer, SeoTester,
  Mercator, CodeCoverage). RavenDB stays green at every commit.
- **D6. An analyzer** (a new SPARK id) reports an **error** on a `Raven.*` type in an assembly that declares a
  `SparkContext`, outside D3's seams (owner, 2026-12-05, O7: an error from the start). Every site not yet ported carries
  a suppression with a pointer to its milestone. The milestone that ports the site removes the suppression, so no app
  drifts back and the remaining work stays countable. G8's three planned diagnostics are considered alongside it, not
  promised.
- **D7. Native index → view on production RavenDB** follows a measured procedure (spike A5): the name the view deploys
  under, the rebuild time on a copy of the production database, and the removal of the old native index in the same
  deploy (#716). *The procedure, from A5 (§9):*
  1. **The view keeps the native class's name** (`Likes_Count` stays `Likes_Count`). The same commit deletes the
     native class. A view deploys under `SparkView.Name`, its class name by default. It cannot take RavenDB's `X/Y`
     form, because that name is also the SQL view's.
  2. **At startup, the old index goes in the same deploy.** `RavenIndexDeployment` deletes the leftover `X/Y` that no
     native task declares any more, then creates `X_Y` (#716 D1). A view under another name would leave `X/Y` behind,
     indexing for nothing.
  3. **The view builds from scratch.** It has a new name, so RavenDB's side-by-side replacement does not apply. A query
     before the build finishes would see a stale index with partial results.
  4. **So startup waits for a view that is new to the database** (M1): bounded, before `UseSpark` returns. Neither
     Kestrel nor a hosted service (cron, messaging) has started yet, so no request, job or recipient reads a partial
     view. The deploy's readiness bound covers it. At production's volumes the wait is under a second.
  5. On a relational store a view is computed when queried, so there is nothing to rebuild.
- **D8. The template becomes store-agnostic** (owner, 2026-12-05). It gets a SQL Server choice in `template.json`;
  PostgreSQL is proposed beside it. It writes a neutral tests project for every store, and its `SparkIndex` item
  template emits a `SparkView`.
- **D9. `MintPlayer.Migration` stays RavenDB-only.** It is a one-shot importer that writes the production RavenDB
  database. It drops and recreates the database through `Maintenance.Server`, bulk-inserts with explicit ids and writes
  compare-exchange values; its reconciler reads collection statistics and index errors. Its transform layer already has
  no store, so a neutral writer could sit beside `RavenWriter` later if anyone needs one.
- **D10. HR and Fleet stay on RavenDB in every test run** (owner, 2026-12-05, O3). Together they carry the RavenDB ETL
  proof of concept, so they do not boot on PostgreSQL. Their code is still ported: rules 1–3 of §1 apply to them.
- **D11. Replication on SQL gets its own demo: a new small app that replicates from SqlDemo, both on PostgreSQL**
  (Claude, 2026-12-05; the owner left the choice open between other demo apps and Replication between DemoApp and
  SqlDemo). DemoApp is not used: it is the guides' minimal example, on plain `AddSpark`, and no new feature lands there
  (CLAUDE.md, "apps/"). The new app boots in E2E beside SqlDemo, inside an existing E2E job (the 20-job limit). It
  shows, in an app, what #766's two-host acceptance tests prove in `MintPlayer.Spark.Tests`: a replicated copy, its
  write-back and a refusal. Spike A10 settles its name, what it copies and its E2E cost: `apps/Readings`, a copy of
  SqlDemo's authors, a registry on PostgreSQL, and about a minute of E2E (§9).
- **D12. MintPlayer finds a song by any player's media id** (owner, 2026-12-05, O6). `Songs_ByYouTubeId` stays and
  widens to every platform `MediaUrl.TryParse` knows (YouTube, Vimeo, Dailymotion, SoundCloud, Spotify, files). A Spark
  endpoint takes a platform and an id and answers the song. The map's `Regex` cannot be translated to SQL (G5), so the
  parsed references are computed in .NET (by `MediaUrl.TryParse`) and the lookup reads them. Whether they are stored on
  `Song` (a data migration fills them, D2) or computed inside a view is decided in M5, from what the view supports.
  **Decided in M5: stored on `Song`.** A view cannot call .NET code, so `Song.MediaRefs` is a stored getter, and a
  data migration saves the songs stored before it.
- **D13. Stored bytes go through Files' store, not through `SparkFile`** (O5, decided by spike A4 under the rule O5
  set: no byte copy). Every app's attachments become objects of Files' `IFileStore` under the entity's key
  (`EntityKey(entityId, fileId)`):
  - CodeCoverage's reports, file lists and avatars;
  - Mercator's content and import parts;
  - SeoTester's PDF.

  On RavenDB that store is attachments, so the same bytes stay on the same documents. They are not `SparkFile`
  attribute values: those are user-facing files with a sniffed type, a SHA-256, a malware scan and serving rules, and
  none of that applies to a CI report. Names that are already Files-legal are adopted as they are. CodeCoverage's
  `sessions/{id}/…` names are renamed server-side, with no byte copy (§9, A4). Files gains what the apps need from it
  (M1): a write within a save, and a size in its listing.

  **On RavenDB, an app's own data stays in the attachments, whatever store Files keeps uploads in** (M8d, found while
  porting CodeCoverage). A4 assumed Files' store is RavenDB's attachments on RavenDB, but CodeCoverage's production
  configures Files on S3 (Garage, `Files:S3`, #700) for the users' avatar uploads. Taking Files' configured store would
  have copied every report and file list into S3, against O5's rule (no byte copy). So:
  - `SparkFilesExtensions.GetDocumentFileStore(services)` is the store for data an app keeps with its documents:
    RavenDB's attachments when the app's store is RavenDB, Files' configured store otherwise (a SQL store has no
    attachments). `DocumentFileStoreTests`, 2/2.
  - CodeCoverage takes its run data (reports, file lists, avatars) through `IRunDataFiles`, registered over that store.
    Its migration therefore only renames (A4); the byte-copy branch is gone.
  - SeoTester and Mercator are unaffected: their `Program` chooses a folder only when configured, and attachments
    otherwise.

  **Off RavenDB, an app's object changes only when its save commits** (M7, found while porting Mercator). M1 wrote it
  at once, before the commit, and Files' reconcile deleted every object of an existing entity that no attribute held,
  after its grace. That would have deleted SeoTester's PDF and every Mercator cell's records an hour after writing
  them, and a save that lost its concurrency check would still have replaced the bytes. So:
  - `ISparkSession.AfterSaveChanges(action)` runs work once, after the session's next commit, on all four stores. A
    failed save keeps it for the next save, and `Clear()` forgets it.
  - `ISparkEntityFiles.StoreAsync` and `CopyAsync` write to a pending object of the entity, named as an attribute's
    file is, and move it to its name after the commit. `DeleteAsync` deletes after the commit, on every store.
  - The reconcile deletes a gone entity's objects, and an existing entity's attribute files that nothing holds
    (32 lower-case hex digits, `SparkFileKeys.IsAttributeFileId`). It keeps an existing entity's objects that the
    app named, and removes a pending object whose move never ran.
- **D14. The context lists every collection the app stores; `[IgnoreProperty]` marks one that is no persistent object**
  (owner, 2026-12-06, during M8j: "do you think we can infer these lines from the collections specified on the
  dbcontext?", then "we already have the IgnorePropertyAttribute that indicates that a type exists but shouldn't have a
  PersistentObject counterpart"). A store with a schema needs every stored type up front. M5–M7 declared the documents
  outside the model with one `AddSparkStoredType<T>()` line each in `Program` (12 lines), and CodeCoverage needed 23
  more. Now:
  - a context root marked `[IgnoreProperty]` gets no model file, takes no part in the model's hash or shape, and is no
    root for the generators (the plain-root marker, the value-object walk);
  - `UseContext<TContext>()` adds each such root's type to the stored types;
  - a nested class needs nothing (it is a JSON column of its owner's table, a `[ValueObject]` list a child table), so
    a collection is one line;
  - libraries, which have no context, keep `AddSparkStoredType<T>()` on `IServiceCollection`, as they are (owner: leave
    the libraries as they are; an app that needs no explicit call is the point).

  Rejected: a source generator reading the session calls. `StoreAsync(object)`, generic helpers and the calls in other
  assemblies would be missed, and a miss surfaces only at runtime, on SQL. Evidence: `StoredOnlyContextRootTests` (an
  ignored root gets no model file and leaves the entity hashes and the context-roots hash as they were; its type is
  stored), `An_ignored_root_is_not_marked`, `A_root_outside_the_model_is_not_walked`, each red first. The four apps
  synchronize with no model file and no hash changed (it only re-sorts Mercator's `translations.json`, whose keys a
  hand edit had left out of order), and each boots on PostgreSQL with its stored types from the context.
- **D15. A natural id starts with its own collection, and an id compared in memory is compared ignoring case** (found
  after the pull request opened, 2026-12-06; for the owner's review).
  - **The prefix.** A relational table keys a natural id by the text after its collection's prefix and refuses an id
    without it. SeoTester wrote three outside it: `PageResult` `{siteId}/pages/{hash}`, `CrawlFrontier`
    `{runId}/frontier` and `RunReport` `{runId}/reports/{culture}`. On PostgreSQL every page write, every audit start
    and every printed report failed. Each id now has its collection in front (`PageResults/…`, `CrawlFrontiers/…`,
    `RunReports/…`), the rest unchanged, so one page per site and URL still holds the latest result.
    - RavenDB took those ids, so `M_202612061800_NaturalIdsUnderTheirCollection` moves the page results and frontiers
      it holds: a copy under the new id and the old one deleted, in one save, with every field and the expiry kept
      (`NaturalIdsUnderTheirCollectionTests`).
    - Run reports are not moved. The report action prints one again when a member next asks for it. An old download
      link answers 404 until then, and the old report expires within its 7 days.
    - Rejected: a relational store that takes an id outside its collection. The prefix is how an id names its
      collection, and the store refuses a foreign id by it (#609).
  - **The case.** A relational store reads a reference back in its canonical lower case (#536 D7). RavenDB reads it as
    written, and a projected row's `Id` is lower case on both (M8i). A plain string that holds an id keeps its case
    everywhere. Two in-memory checks compared such ids ordinally, so they now compare through sets that ignore case:
    - **CodeCoverage's visible and administered repository ids:** the rows' lower-case ids never matched a commit's
      stored `Repositories/github/…`. An anonymous caller was refused a public repository's commits, builds and logs
      (`SparkAuthorizeEndToEndTests`, `LogAccessEndToEndTests`).
    - **The Organizations row policy:** a membership's `OrganizationId` is a plain string, and a site's is a
      reference. On PostgreSQL a member was refused their own site with a 404
      (`A_membership_written_in_another_case_still_grants_the_organizations_rows`, red first, then the 46 organization
      tests).
    - Typed ids (`Id<T>`) need nothing: every read lowers them.
  - Test ids follow both rules. A Guid-keyed collection's id holds a Guid, and stored references are compared ignoring
    case. The porting guide states the prefix rule.
- **D16. CodeCoverage's tests move onto the neutral base, all but those that test RavenDB itself** (owner, 2026-12-06,
  in review). **Moved out of this pull request (owner, 2026-12-06):** the work becomes a store-neutral test driver in
  `MintPlayer.Spark.Testing`, issue [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777), with a pull request
  of its own. The owner's direction is the earlier RavenDB driver's principle on every store: the driver holds the
  store, seeding, JSON import and views, an integration test only seeds and asserts and starts no app host, and an E2E
  collection shares one host. That supersedes the design below (a `CoverageAppTest` that boots the app). The class
  lists, the replacements and the measurements still hold, and #777 carries them.
  M8j had split off a neutral base (`CoverageAppTest`) but moved only two classes onto it. The other 141
  classes (1,329 tests, fixtures included) still derive from `CoverageRavenTest : RavenTestDriver`, so they never run
  on another store, against O3. The neutral harness itself was already in place: `SparkTestDriver` has no RavenDB
  dependency, and the provider package a test project references picks its store (#536 D35, O16). Three read-only
  passes sorted the classes (plan M10 lists them):
  - **They stay on RavenDB (14 classes, 61 tests), because RavenDB is what they test:**
    - the data migrations' tests: RQL `PatchByQuery`, `@collection` metadata, `Advanced.ExistsAsync`;
    - the two attachment migrations;
    - `NoAutoIndexEndToEndTests`;
    - `WriteRowFilterTests`, which runs `RavenIdQueryRewriter`;
    - the two upload dogfood classes, whose child server is pointed at the RavenDB URL.
    - `RegistrationInventoryTests` is open: it asserts the descriptors of a real boot, which differ per store.
  - **They split (6 classes): 7 tests stay and the rest move.**
    - Four tests assert RavenDB's request counter or its cap of 30. `ISparkSession.NumberOfRequests` is 0 on a store
      without that cap.
    - One test needs a document saved before a field existed, written with a raw patch.
    - Two test an index definition and its migration.
    - A pass had marked `BoardAndResyncActionTests` split for its concurrent edit, set through RavenDB's
      `OptimisticConcurrencyMode`. It moves whole: `ISparkSession.OptimisticConcurrency` covers it.
  - **About 125 classes and 1,250 tests move.** It is a port class by class, not a change of base class. 52 of the 65
    classes that use no RavenDB feature still seed and read back through RavenDB sessions. The 49 of those 65 not read
    one by one are checked as each is ported.
  - **The design** (Claude's proposal):
    - **The neutral base.** `CoverageAppTest` is the neutral base. It gains `OpenSession()` and
      `AddAppSession(services, session)`, the neutral twin of `AddCoverageSession`: one session shared by the test and
      the service it drives (15 classes).
    - **The shared kits.** The host fixtures and harnesses take `ISparkStore` or `ISparkSession`, as
      `MergeQueueHarness` already does.
      - Fixtures: `CoverageWebHostFixture`, `StubbedGitHubWebHostFixture`, `CoverageMcpHostFixture`,
        `HostMetricsHostFixture` and `CoverageMcpBudgetFixture`.
      - Harnesses: `DependencyHarness`, `WorkflowHookHarness`, `CommitGraphKit`, `CommandTestKit` and
        `TestRepositoryResolver`.
    - **The replacements:**
      - `WaitForIndexing` becomes `WaitForViewsAsync()`;
      - `LoadStartingWithAsync` and `StreamAsync(prefix)` become `StreamStartingWithAsync`;
      - a statistics count becomes `CountAsync`;
      - a seed by `PatchByQuery` becomes `UpdateWhereAsync`;
      - an attachment seed goes through `IRunDataFiles`;
      - a fault injected through `OnBeforeStore` becomes a throwing `ISparkSession` decorator;
      - `OptimisticConcurrencyMode` becomes `OptimisticConcurrency`.
  - **The cost decides the shape (O9).** `CoverageAppTest` boots the app per test case. Measured on CI's PostgreSQL
    (run 47632503500), that is about 2.9 s a test: CodeCoverage's 171 neutral tests took 8 min 15 s. The job's other
    eight projects finished 8 minutes earlier, and the job, at 14.5 min, was the slowest of the run; the next took
    7.6 min. At that rate 1,250 more tests would take about an hour of runner time.
  - **The risks.** Each is fixed in the test, or the test stays:
    - a stored id compared as a string (about 80 candidate lines; D15's case rule);
    - a seed with an id outside its collection (D15's prefix rule);
    - a test that relies on a stale index's window.

## 4. Per app: what changes

- **SparkId:** `Program.cs`'s registration only; its tests move to the neutral harness (G7). The route test moved in
  A7 (§9). **Done in M2:** `DevelopmentRelyingPartiesTests` boots SparkId's own `Program` on the test's database
  (`SparkAppRouteHost.Start`) and works through its `ISparkStore`. It carries `SparkDatabase=Any`, and passes on
  RavenDB, InMemory and PostgreSQL.
- **DemoApp:** the route-snapshot test moves to the neutral host (G7). Done in A7 (§9). Its `Testing.RavenDB` reference
  stays: the test runs on whichever database `SPARK_TEST_DATABASE` picks, and CI picks RavenDB. M2 marks it
  `SparkDatabase=Any`.
- **QnA:** **done in M2.**
  - `WaitForNonStaleResults` → `Query<T>(TimeSpan)`;
  - `RavenTimeoutException` is gone. A query still stale after its wait throws a plain `TimeoutException` on RavenDB
    (RavenDB's client throws it; `RavenTimeoutException` is its request timeout). `ISparkSession.Query<T>(TimeSpan)`
    now states this, and `RavenQueryWaitTests` guards it. QnA still fails closed on it;
  - `AnyAsync` → G1;
  - five files onto `ISparkSession`/`ISparkStore`, and its `.editorconfig` of suppressions is deleted;
  - its route test on the neutral harness, `SparkDatabase=Any`, passing on RavenDB, InMemory and PostgreSQL.
- **HR:** **done in M3.**
  - `HRContext` → `Query<VPerson, People_Overview_View>()` with no Raven using;
  - `Professions_Lookup` → a `SparkView` of the same name. Its label is a plain string field, which the executor
    searches with a wildcard on every store (G5). It claims Profession with `[DefaultIndex(typeof(Profession))]`. The
    index generator now reads a view's named claim (`DefaultIndexClaims`), so the generated `Professions_Overview`
    yields as it did to the native index. `Profession.json` is unchanged;
  - the JavaScript backfill behind D3(b) (`IDocumentStore?`, skipped on another store). The demo seed
    (`M_202606081200_BreadcrumbDemo`) moves onto `ISparkSession` with ids from `NewAsync`;
  - string references → `Id<T>?` (`Person.Company`, `Person.Professions`, `Company.Sector`, `CarreerJob.ProfessionId`).
    The documents keep plain strings, lower case from the next save on (typed ids D7);
  - `PersonActions` and `CarreerJobActions` on `ISparkSession`; its suppressions file is deleted;
  - Replication was already store-neutral (#766);
  - its tests stay on RavenDB (D10), including their `BulkInsert` seeds: those are RavenDB's fast path for the 2,360
    documents of the output-budget test, and D10 keeps the tests off other stores. Changed against this list, which
    said "tests off `BulkInsert`". The assertions on references now expect the canonical lower-case id.
- **Fleet:** **done in M3.**
  - `IRavenQueryable` → `IQueryable`, on `Cars_Overview_View`;
  - `.Include()`: Fleet calls none itself. `GetDefaultIncludes` is the framework's, which includes on every store;
  - `WaitForIndexesAfterSaveChanges` → `SaveChangesAsync` then `store.WaitForConsistencyAsync`;
  - `AddSparkFull`'s `Store` set explicitly (`spark.UseRavenDb()`);
  - `Car.Manager` → `Id<Fleet.Replicated.Person>?`;
  - the resource-server endpoint on `ISparkStore`;
  - Replication was already store-neutral (#766). Files keep RavenDB attachments, the default on RavenDB: Fleet stays
    there (D10), and on another store `AddFiles` must name a file store (Files says so at startup);
  - its suppressions file is deleted; its tests stay on RavenDB (D10).
- **SqlDemo and Readings (D11):** **done in M2b.**
  - SqlDemo owns the authors: `AddReplication` with `registry.UsePostgreSql(...)` from `ConnectionStrings:SparkModules`,
    and the group `Module:Readings` in its `security.json` (`Replicate/Authors`, `ReadEdit/Author`, no `New`, no
    `Delete`). No model change, so no migration.
  - `apps/Readings` is new: `Reading` (owned) and `Replicated/Author` (the copy), its own PostgreSQL database
    (`SparkReadings`), migrations, `App_Data`, and an Angular client copied from SqlDemo's without History.
  - `ReplicationAcceptanceTests.A6_a_refused_delete_brings_the_copy_back_and_is_recorded` proves the refused delete on
    every store pair. It passed at once, so the whole-row push needed no fix.
  - The E2E: `ReadingsTestHost` boots beside SqlDemo's host in SqlDemo's collection, on one PostgreSQL registry the
    fixture creates. `ReadingsReplicationTests` runs A10's four steps, one author each.
- **Template:** D8. **Done in M4.**
  - `--store` offers `RavenDB`, `SqlServer`, `PostgreSql` and `InMemory`, with computed `IsSqlServer`, `IsPostgreSql`
    and `IsRelational`. On a relational store, `Program.cs` calls `UseSqlServer()` or `UsePostgreSql()`, and
    Replication's registry is a database of its own (`ConnectionStrings:SparkModules`). `appsettings.json` carries the
    connection strings, LocalDB and `localhost:5432`. The host references `MintPlayer.Spark.Relational.Design` as a
    development dependency, so synchronize writes the migrations.
  - The tests project is written for every store. `PersonTests` derives from `SparkTestDriver` and seeds through
    `SparkEndpointFactory`, with no store code. The project references its store's testing package. On InMemory it
    names `InMemorySparkTestDatabaseProvider` itself, since no provider package adds it.
  - `spark-index` writes a `SparkView` claiming its type, `[DefaultIndex(typeof(T))]`, with no `[Search]` companion.
  - The template pins the relational packages (core; `MintPlayer.Spark.Relational` as a dependency), although none has
    shipped yet. The manifest's "unreleased" rule says a library joins once its first version ships, and D8 (the
    owner's, after that rule) adds the store choices now. That is safe, because the template is packed only on a
    release line. There the versioning step tags a never-released package at `major.0.0` (`VersionCalculator`: no
    stable version on its major) before the pack reads the tags, so the pins name versions that ship in the same run.
    The release line has no relational code yet (#536 is not backported), so no pack can pin them before they exist.
  - `spark new` offers the four stores and asks about sign-in on every store but InMemory.
  - Two older defects, found by the local matrix, are fixed with it (plan §5). The client-only part of `Program.cs`
    moved to `Program.Client.cs`, since a false block at the end of a file left a stray `#endif`. And
    `MintPlayer.Spark.Testing`'s targets are packed to `buildTransitive`, so a tests project that reaches the package
    through a provider's testing package is exempt from SPARK001 too.
- **MintPlayer:**
  **Done in M5** (plan §5):
  - five actions and recipients from `IAsyncDocumentSession` to `ISparkSession` (a straight swap);
  - `Songs_ByYouTubeId` widened to every platform, and a Spark endpoint that answers the song for a platform and an
    id (D12): `GET /api/songs/media/{platform}/{id}`, through `IDatabaseAccess`. The view keeps its name and fans out
    over `Song.MediaRefs`, the parsed `platform/id` keys, a stored getter kept out of the model by `[IgnoreProperty]`.
    `M_202612051200_SongMediaRefs` saves the songs stored before it once;
  - `Likes_Count` per O8: a view of the same name, both lists joined with `Concat` and reduced per subject;
  - its migration onto `ISparkSession.StreamAsync`;
  - `LegacyRedirects` builds lower-case ids, which the canonical redirect compares ordinally;
  - the unused `using Raven` in `MintPlayerContext.cs` removed;
  - `UserLike` and `MediaThumbnail`, stored but no persistent objects, declared with `AddSparkStoredType<T>()`, so a
    relational store has their tables;
  - the framework: a `[GenerateIndex]` view twin claims the entity's default in an app that references RavenDB too,
    so the model hash is the same on another store.
- **SeoTester:**
  **Done in M6** (plan §5):
  - sessions and stores swapped;
  - patches → G2: `PatchSet` for fields, `PatchAppend` for the stages done and the participants;
  - the JavaScript findings patch → `Patch<PageResult>(id, change)`, which replaces the same check's finding;
  - the crawl frontier's and the cool-down's change vectors → `GetVersion` and `StoreAsync(entity, version, id)`;
  - prefix reads → G3 (`StreamStartingWithAsync`);
  - the PDF → Files (G4): written with `ISparkEntityFiles`, read from `IFileStore` under `report.pdf`, so on
    RavenDB the existing attachments are read as they are. `AddFiles()` takes `files.UseFileSystem(root)` when
    `SeoTester:Files:Root` is set;
  - delete-by-query → `DeleteWhereAsync`;
  - collection statistics → `ISparkStoreStatistics` and `store.GetCollectionName(type)`;
  - `CatalogueSeeder`'s concurrency mode → `session.OptimisticConcurrency`;
  - `TargetCooldown`, `CrawlFrontier`, `LookupCache` and `RunReport` declared with `AddSparkStoredType<T>()`;
  - its test host → the neutral harness (`SeoTesterWebAppFactory.Boot` inside `SparkStoreOverride`);
  - the framework: `AddFiles()` needs no malware scanner when the model has no file attribute, so an app that only
    keeps files of its own starts outside Development.
- **Mercator:**
  **Done in M7** (plan §5):
  - `DrawingService`, `DrawingUploadHandler`, `MercatorSnapshots`, `ImportReportService`, the account hooks, the settings
    service and the actions onto `ISparkSession` and `ISparkStore`;
  - the content's prefix reads → G3 (`StreamStartingWithAsync`, `LoadStartingWithAsync`);
  - the content's deletes by id prefix: the ids are streamed, then deleted in batches of 512, one save per batch. Not
    `DeleteWhereAsync` on `DrawingId`: a relational store lowercases ids, and a field equality would then compare the
    case, while a prefix read ignores it on every store;
  - a cell's records and a raster's images → Files (G4), written with `ISparkEntityFiles` and read from `IFileStore` under
    their attachment names, so on RavenDB the existing attachments are read as they are. A snapshot's copies →
    `ISparkEntityFiles.CopyAsync`. A report's parts → `IFileStore.WriteAsync` under `part-{n}`; the report document
    exists before its first part. `AddFiles()` takes `files.UseFileSystem(root)` when `Mercator:Files:Root` is set;
  - `Storage_ByOwner` → a view of the same name (D7): the drawings and the editor snapshots joined with `Concat`, reduced
    per owner;
  - the import's `Increment` and field set → G2 (`PatchIncrement`, `PatchSet`);
  - the concurrency mode → `session.OptimisticConcurrency` and `SparkStoreConcurrencyException`;
  - `DrawingContent`, `DrawingChunk`, `DrawingCell`, `DrawingRaster`, `DrawingImport` and `MercatorUserSettings`
    declared with `AddSparkStoredType<T>()`; its `.editorconfig` with the SPARK069 suppressions deleted;
  - the route table gains Files' endpoints (`RouteSnapshots/Mercator.txt`). `GET /spark/files/content/{ticket}` is
    anonymous because the ticket is the credential; Mercator's model has no file attribute, so nothing issues one;
  - its tests → the neutral harness: `MercatorAppTest` boots the app on the test's database and lends a test's own
    container the store, a session per scope and Files' store. Every store-touching class is `SparkDatabase=Any`;
  - the framework:
    - `ISparkSession.AfterSaveChanges`, and Files' objects off RavenDB that change only when the save commits (D13);
    - `EditorSnapshot` declared as a stored type by `AddEditorSnapshots()`;
    - RavenDB's attachment stream reports its length, for `Content-Length`;
    - **a relational Guid id has the canonical `D` form** (dashes). #536 generated and rendered `N`, while typed ids
      (#713, D23) made `D` canonical and RavenDB and InMemory generate it. On PostgreSQL every Mercator drawing key failed
      its pattern (404), and a typed id made by `ISparkIds.NewAsync` read back as another string. The column holds the
      Guid, so rows written before read back in the new form; the Natural-kind ids that libraries build in `N` (logs,
      notifications, organizations, OIDC applications, MCP plans) are text and stay as they are;
    - **an entity's own member named `Version` stays its data.** The token was `Property<long>("Version")`, which EF
      maps onto such a member: every save overwrote Mercator's content, cell and raster versions with the row version.
      The token is now the shadow property `SparkVersion`, in the column `Version` as before, so no schema moves; a
      table whose types have a `Version` of their own keeps the token in a `SparkVersion` column.
- **CodeCoverage:** the same mechanical swap at ~150 files, then:
  - G1 (~60 calls), G2 (3 patches), G3 (21 prefix reads, 2 sweeps), G4 (reports, avatars);
  - G6: the JavaScript migrations behind D3(b) (23, not the 19 counted at master), plus `BulkOperation`,
    `ForgeQualifiedIdVerifier` and the 4 raw RQL queries (`Controllers/BrowseController.DependencyUpdates.cs:58` and
    others);
  - `LegacyBranchCompatibility` deleted: its migration already converted every document (A9, §9);
  - its two hand-written indexes → views (D7);
  - `CoverageRavenTest` → a neutral base, so the store-free part of ~1,900 test methods runs on any store.

  What M8 changed, beyond that plan:
  - **The run data stays in RavenDB's attachments on RavenDB** (D13's amendment): `IRunDataFiles` over
    `GetDocumentFileStore`, and the attachment migration only renames.
  - **The migrations' seam** is an optional `[Inject] IDocumentStore? raven`, last in the generated constructor: a
    migration returns when it is null. `BulkOperation` moved into the RavenDB provider as `RavenBulkOperation`, and the
    session's `DeleteWhereAsync`/`UpdateWhereAsync` use it, with its torn-state tests (`RavenBulkOperationTornStateTests`).
  - **`M_202612061300_CommitsCarryTheirDate`** gives every commit the `Date` the `Commits_ByRepository` view reads.
  - **Reads through a view** are rows, then `LoadDocumentsAsync` for the entities. A grid's custom query over an
    entity reads the view's entities: `Query<Build, Builds_Overview_View>()`, never `Query<Build>()`, which makes
    RavenDB build an auto-index (D-O18, `NoAutoIndexEndToEndTests`).
  - **23 stored documents are no persistent objects** (the merge queue's, the dependency runs', the coverage files',
    …). The context lists each as a root marked `[IgnoreProperty]` (D14).
  - **`ApiToken.Account` is an `Id<Account>?`**: a SQL view loads a reference by the key's own type. RavenDB stores the
    same string, so no document changes. A token's account claim is now lower case; the upload compares it ignoring case.
  - **The framework**, each red first:
    - a row-per-entity view answers a query for its entities (`SparkViewEntries.QueriesEntities`): from its index on
      RavenDB (no auto-index), from the table on SQL, from the collection in memory;
    - rows read through a twin are projected (`ViewRowTypes`): RavenDB had materialized the documents as rows and
      tracked them, so a later load of the entity threw `InvalidCastException`, and computed columns came back empty;
    - a row's `Id` is lower case, as a loaded entity's (#536 D7), though RavenDB keeps a key in its stored case
      (`A_rows_id_is_lower_case_whatever_case_the_key_was_stored_in`);
    - a `[GenerateIndex]` twin leaves out a list of `[ValueObject]`s, a child table on SQL that a SQL view's row cannot
      carry; on RavenDB it was already unsearchable (`FieldIndexing.No`), and the native index keeps it;
    - on SQL, a row member its view leaves out is no column of the view and reads as its default;
    - on SQL, a `[Reference]` list of strings loads back: the model already mapped it as a join table, but the load
      rebuilt only lists of `Id<T>` and threw, so every load of a CodeCoverage `Repository` failed
      (`A_reference_list_of_strings_loads_back_in_its_order`);
    - on SQL, a `[Reference]` list of strings whose target has no table (a `[ValueObject]` picked by its key) is a
      plain list, not a join table, so its values keep their case: the join had lowered them as document ids, and a
      repository's excluded check "GitGuardian Security Checks" came back as "gitguardian security checks"
      (`A_reference_list_to_rows_that_are_no_document_keeps_its_values_as_they_are`);
    - SPARK056 skips a `[Reference]` on a `SparkView<TRow>`'s row, as it skipped one on a `[FromIndex]` class: a view
      row is never edited. `VApiToken.CreatedByUserId` warned once `ApiTokens_Overview` became a view
      (`A_reference_on_a_views_row_is_clean`);
    - `RavenSparkIndexes.Deploy` deploys views beside native indexes, for tests that deploy by hand;
    - `IFileStore.EntityFiles()` for a service built by hand.
  - **Its tests, only in part (M8j; #777 finishes them, D16):** adapters to the Spark session (`AsSparkSession`,
    `AddCoverageStorage`, `AddCoverageSession`), and `CoverageAppTest`, which boots the app on the test's database.
    `Coverage:Files:Root` gives the app a folder store off RavenDB. Only the route test and `MergeQueueEngineTests`
    moved onto it (171 tests). The other 141 classes, 1,329 tests, stayed on `CoverageRavenTest` and reach the app
    through the adapters, so they run on RavenDB alone, against O3. An earlier version of this line said only the
    classes that test RavenDB itself stayed there.

## 5. Risks

1. **Production behaviour changes under a swap that looks mechanical.** An `Advanced.Patch` commits a field without
   loading the document. Load, modify and save does not, so it can raise a concurrency conflict where there was none.
   G2 exists to keep the first behaviour. Every production milestone states, per changed write path, whether its
   concurrency behaviour changed.
2. **Index rebuilds on deploy.** A native index replaced by a view is a new index on RavenDB. On CodeCoverage and
   MintPlayer that is a rebuild over production data. #716 showed that a leftover native index next to a view breaks
   messaging. D7 measures the rebuild and states the deploy order.
3. **Size and the one-pull-request rule.** CodeCoverage alone touches ~150 production files and ~2,900 test methods.
   One pull request for #756 will be the largest in the repository: the owner chose it (O2). Each milestone is
   therefore a commit series that leaves RavenDB green, so the pull request can be read milestone by milestone.
4. **CI at 20 concurrent jobs.** Running the apps' neutral test classes on PostgreSQL adds work. It joins the existing
   `PostgreSQL` job, through the `SparkDatabase=Any` trait, never a new matrix entry (CLAUDE.md "Running the test suites").
5. **Semantics that differ between stores:**
   - Eventual consistency on RavenDB against immediate reads on SQL. Tests that wait today keep waiting through the
     neutral wait.
   - String comparison. It ignores case on every store, through `spark_ignore_case` on PostgreSQL; SeoTester relies
     on it.
   - Null ordering (#536 D4).
6. **Performance.** `BulkInsert` becomes batched `StoreAsync`, and a JavaScript patch becomes a load and a save. Both
   cost more requests against the session's cap of 30.

## 6. Spikes, milestones, log

They are in [`apps_store_agnostic_plan.md`](apps_store_agnostic_plan.md).

## 7. Open questions for the owner

- ~~**O1. Code portability or a database move?**~~ **Decided (owner, 2026-12-05): portability.** Production stays on
  RavenDB, and its documents stay unchanged wherever possible, with a RavenDB data migration where not (D2).
- ~~**O2. The shape of the pull request.**~~ **Decided (owner, 2026-12-05): (a), one pull request for all of #756.**
  The options were (a), (b) one for the framework, the demos and the template, then one per production app, which was
  Claude's recommendation, and (c) one per milestone. The store-neutral test driver that finishes CodeCoverage's tests
  (D16) is the exception: its own issue, #777, and pull request (owner, 2026-12-06).
- ~~**O3. The bar for "proven".**~~ **Decided (owner, 2026-12-05): (a), each app's store-free test classes carry
  `SparkDatabase=Any` and also run in CI's PostgreSQL job, but not (b) for HR.** HR and Fleet carry the RavenDB ETL proof
  of concept and stay on RavenDB (D10). For an app on PostgreSQL in E2E, the owner proposed other demo apps or
  Replication between DemoApp and SqlDemo, and left the choice to Claude: a new small app that replicates from SqlDemo
  (D11). (c), InMemory only, proves too little: InMemory has no translation step.
- ~~**O4. Replication in HR and Fleet.**~~ **Decided (owner, 2026-12-05): make Replication store-neutral**, in its own
  issue [#766](https://github.com/MintPlayer/MintPlayer.Spark/issues/766), picked up first (G11). The alternatives
  were rejected:
  - registering it only on RavenDB, because HR on SQL would be half a demo;
  - declaring HR and Fleet RavenDB-only, because the issue's own example would fall outside the goal.
- ~~**O5. CodeCoverage's report files.**~~ **Decided by spike A4 (D13): (a), onto Files' store.** The rule was
  "(a) if the existing attachments can be adopted with no byte copy; otherwise (b)". They can: names that are already
  Files-legal as they are, CodeCoverage's `sessions/…` names by a server-side rename that shares the bytes (§9, A4).
  The options were:
  - (a) move them onto Files (G4), with a data migration that adopts the existing attachments;
  - (b) keep them as RavenDB attachments behind a small app-level interface with a blob implementation for other
    stores.

  A4 also refined (a). The files become objects of Files' `IFileStore`, not `SparkFile` attribute values.
- ~~**O6. `Songs_ByYouTubeId`.**~~ **Decided (owner, 2026-12-05): keep it, or modify it, and add a Spark endpoint that
  answers a song when a platform (YouTube, Vimeo, SoundCloud, …) and its id are given** (D12). Claude had recommended
  deleting it, since nothing queries it.
- ~~**O7. The analyzer** (D6).~~ **Decided (owner, 2026-12-05): an error from the start**, with a suppression on every
  site not yet ported. Claude had recommended a warning first and an error in the last milestone.
- ~~**O8. Production native indexes**~~ **Decided by spike A5: convert them (D7's procedure).** The rebuild at
  production's volumes is under a second (§9, A5), and startup waits for it, so nothing reads a partial view. The
  question was: convert `Likes_Count`, CodeCoverage's two and Mercator's to views (D7, a rebuild), or leave them native
  behind a fourth seam? Leaving them native would have defeated D1 rule 3.
- **O9 and O10 moved to [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777)** (owner, 2026-12-06): with no
  app host in an integration test, O9 becomes the cost of a database per test case with CodeCoverage's model. They are
  kept here as they were asked.
- **O9. CodeCoverage's neutral tests: an app per test, or one per class?** (D16; found 2026-12-06.) A boot per test
  costs about 2.9 s on CI's PostgreSQL, against about 1 s on RavenDB.
  - (a) A database and an app per test, as now, made cheaper where the time goes: for example, a PostgreSQL template
    database whose schema and views are built once, then cloned per test. The isolation stays as today.
  - (b) One database and app per class, as SeoTester does (`SparkSharedDatabase`). Each test scopes its data with ids
    of its own. This is the fastest. But every seed with a fixed id (`Repositories/github/1`) must change, and a test
    that counts or sweeps a whole collection cannot share.
  - (c) (b) for the large classes (`DependencySagaTests` 57, `GitHubEventsRecipientTests` 32,
    `VersioningControllerTests` 30, `MergeQueueEngineTests`), (a) for the rest.

  Claude recommends spike A11 first, as A4 decided O5. It measures where a test's 2.9 s go (database, schema, views,
  the app's boot) and what a template database saves. If a test gets near RavenDB's second, take (a) everywhere;
  otherwise take (c). The trap in (a): if the app's own boot is most of the time, a template database saves little,
  and (c) costs the porting time anyway.
- **O10. The PostgreSQL job's layout.** It is already the slowest job (D16), before a single class moves.
  - (a) Shard it with `tools/test-shard.mjs`, after measuring CodeCoverage's class weights into
    `tools/test-shard-weights.json`. If the run would exceed 20 jobs, join SeoTester's two shards into one.
  - (b) Keep one job and let it set the pace.
  - (c) Run only part of CodeCoverage's neutral classes on PostgreSQL.

  Claude recommends (a), with the number of shards taken from the measured weights once O9 is decided. The trap:
  SeoTester's two shards joined into one job may then set the pace instead.

## 8. Out of scope

- Moving a production database to another store, and any data copy between providers (D2; relational PRD §11).
- `MintPlayer.Migration` (D9).
- Apps with no tracked source on master (`apps/Iconic`, `apps/ReferenceData`), and those that host no Spark app
  (`apps/MailRelay`, `apps/SparkSchemas`).
- A full-text dialect for SQL (#536 S10 stays `LIKE`-first), MariaDB (#536 O6).
- `[IdTemplate]` (G10): the hand-written id builders stay unless a spike shows they block a store.

## 9. Spike results

### A1. Async LINQ operators (G1), 2026-12-05: closed

- **What the apps call:** `FirstOrDefaultAsync` 13 times, `AnyAsync` 9, `SingleAsync` 2, `SingleOrDefaultAsync` 1, in
  21 files (CodeCoverage 15, SeoTester 3, QnA 2, Mercator 1). None calls `SumAsync`, `MinAsync`, `MaxAsync` or
  `ToArrayAsync`, so the spike leaves them out. Only `AnyAsync` takes a predicate (5 calls); a `Where` replaces it.
- **The shapes compared:**
  1. Five more members on `ISparkSession`, implemented by each of the three providers. That is fifteen methods, and each
     would repeat its provider's rewrites: RavenDB's id rewriting and view projection, the relational join rewriting
     and hydration, and the request budget.
  2. **Chosen:** extensions on `ISparkSession`, composed once over `ToListAsync` and `CountAsync`
     (`SparkSessionQueryExtensions` in Abstractions). A first reads `Take(1)`, a single reads `Take(2)`, and an any
     counts `Take(1)`. Every rewrite applies, a call is still one round trip, and the names never clash with RavenDB's or
     EF Core's own `IQueryable` extensions, because these extend the session.
- **Evidence:** `SparkStoreConformanceTests.The_async_operators_answer_first_any_and_single` covers a match, an empty
  result, a projection to a string and to an int, and Single's refusal of none and of two. It did not compile before
  the extensions (red), and passes on RavenDB, InMemory, SQL Server (LocalDB) and PostgreSQL (embedded 18).
- **The port:** `query.FirstOrDefaultAsync(ct)` becomes `session.FirstOrDefaultAsync(query, ct)`, and
  `query.AnyAsync(x => …)` becomes `session.AnyAsync(query.Where(x => …))`.

### A2. A field write inside the unit of work (G2), 2026-12-05: closed

- **What the apps call:**
  - SeoTester: 30 patches in 7 files. 29 are typed `Advanced.Patch` field sets and list appends. One is a script that
    replaces a page's findings by check (`RunPipeline.cs:144`).
  - Mercator: an `Increment` and a field set (`DrawingUploadHandler.cs:271-272`).
  - CodeCoverage: three scripts. `KnownChecks` is an upsert by id with a max-date merge, conditional overwrites and a
    sorted cap. `RulesetNoticeBell` is a push guarded by key. `DependencyFileMergeQueue` is a set-if-different that must
    leave the saga's version alone.
  - The migration `M_202610021200_ApiTokenReferencesItsAccount` is RavenDB-only and stays that way (D3 seam (b)).
- **The shapes compared:**
  1. One general `Patch(id, change)` only. On RavenDB every field write would become a load and a store, so the 30
     SeoTester writes to the crawler's busy documents would lose "no load, no conflict". A set-if-different would also
     move the version.
  2. JavaScript scripts as the neutral contract. Only RavenDB runs them.
  3. **Chosen:** three members on `ISparkSession`, beside `PatchAppend`:
     - `PatchSet` and `PatchIncrement`, field writes the store applies to the stored document. RavenDB applies them as
       a patch script in the save's batch, the relational store under the row's lock in the save, and InMemory under
       the database's lock.
     - `Patch<T>(id, Func<T, bool> change)`, for the merges a field write cannot express.
- **One contract on all four stores:**
  - A patch is deferred to `SaveChangesAsync` and atomic with its other writes.
  - A missing document is skipped. That now includes `PatchAppend` on the relational store, which used to fail the
    save, against its own documentation (RavenDB and InMemory already skipped).
  - A patch of a document the same session also changes is refused.
  - A patch that changes nothing writes nothing: the version stays and no revision is written. For `PatchSet` that
    means the value is already stored, for `PatchIncrement` a zero, and for `Patch` a change that answers false.
- **RavenDB's `Patch`:** RavenDB runs no .NET on the server. The save therefore loads the document, runs the change,
  and stores the document under the change vector it read. When another write got there first, the batch fails as a
  whole. The save then evicts what the changes touched, reads it again and runs the changes again, at most 10 times. A
  change must therefore be repeatable: it may depend only on the document and its own arguments. The save reads the
  documents the session does not hold together, one request per type, so a save that changes more documents than
  RavenDB's 30 requests per session still fits (found in review, after the pull request opened).
- **Measured on RavenDB 7.2:**
  - A typed `Advanced.Patch` that set a value already stored moved the version (A:1 to A:3).
  - The same assignment deferred as a `PatchCommandData` came back NotModified (A:3 stayed A:3), as did a raw
    `PatchOperation`, a decimal field included.
  - So `PatchSet` and `PatchIncrement` defer scripts. The field path is checked by `RqlIdentifier.FieldPath`, and the
    value goes in as an argument.
  - A copy the save reads itself, after another session's script patch wrote the document, reports `HasChanged` although
    nothing touched it. So the refusal checks only a copy the session already held before the save.
- **Evidence:** red before the members existed. All four pass on RavenDB, InMemory, SQL Server (LocalDB) and
  PostgreSQL (embedded 18), except the retry test, which is RavenDB's own.
  - `SparkStoreConformanceTests.Field_patches_land_with_the_save_and_a_set_to_the_stored_value_writes_nothing`: two
    sessions read one document; a set and two increments both land; another write in the save lands with them; a
    same-value set keeps the version; patches of a missing document are skipped.
  - `Concurrent_changes_to_one_document_all_land`: six concurrent sessions, every change lands, and a false change keeps
    the version.
  - `RavenSparkStoreConformanceTests.A_save_retried_after_a_conflict_keeps_its_field_patches_once`: a retried save
    still sends its field patches, once.
  - `SparkRevisionsConformanceTests.A_patch_leaves_a_revision_and_one_that_changes_nothing_leaves_none`: each patch
    kind leaves one revision holding the patched document, and a patch that changes nothing leaves none. It passed at
    its first run, because every store already routes patches through its revision path (#536 S8).
- **The port:**
  - `Advanced.Patch(id, x => x.F, v)` becomes `session.PatchSet<T, TF>(id, x => x.F, v)`.
  - `Advanced.Increment` becomes `PatchIncrement`.
  - `list => list.Add(item)` becomes `PatchAppend`, one call per item.
  - A script, or a list remove, becomes a `Patch<T>(id, d => …)` written in C#: SeoTester's findings replace, the
    `KnownChecks` upsert, the bell's push.
  - `DependencyFileMergeQueue`'s set-if-different becomes a `PatchSet`.
  - On RavenDB a `Patch` costs a load and a store per document (risk 6); the field writes stay on the server.

### A3. Reading and deleting by id prefix (G3), 2026-12-05: closed

- **What the apps call:**
  - CodeCoverage: the prefix streams of §2.3 G3, its paged `LoadStartingWithAsync` reads, and the two sweeps across
    collections (`DeleteRepositoryDataRecipient.cs:162`, `DeletePullRequestBuildsRecipient.cs:60`). Each sweep streams
    `object` under a prefix and deletes each id through the session, in batches, within a budget.
  - Mercator: twelve prefix streams of a drawing's chunks, cells and rasters.
  - SeoTester: a run's pages by prefix (`RunPipeline.cs:173`).
  - MintPlayer: its migrations only.
- **The shapes compared:**
  1. **Chosen:** `StreamStartingWithAsync<T>(idPrefix)` on `ISparkSession`, untracked, like `StreamAsync`. A type reads
     its own collection only; `object` reads every collection. The sweeps keep their shape: stream the ids, then
     delete each one through the session with `Delete(row.Document.GetType(), row.Id)`. They delete the same documents
     along the same delete path, with its hooks and revisions, within the same budget.
  2. One `DeleteWhereAsync` per stored type found through `ISparkStoredTypes`: unbounded, while the sweeps delete in
     budgeted chunks on purpose (a continuation message per chunk).
  3. A parent id stored on each child, read by a query: it changes production documents (D2) and needs an index per
     type.
- **RavenDB:**
  - A type is read with a collection query, `from X where startsWith(id(), $prefix)`. The collection name passes
    `RqlIdentifier.Collection`; the prefix is a parameter. The server sends only that collection's documents, and a
    document of another type under the prefix is never deserialized as `T`.
  - The test measured no index after the read: the server answers it from its document storage.
  - `object` is the prefix stream the sweeps send today.
- **Relational:**
  - `LoadStartingWithAsync` and the stream share one rule (`UnderPrefix`):
    - a text key, or a natural key under its collection's prefix, is an escaped `LIKE` (D7);
    - a prefix that covers the whole collection reads the whole table;
    - another collection's prefix reads nothing;
    - a prefix inside a Guid or integer key throws `NotSupportedException`.
  - "Another collection's prefix reads nothing" is new for Guid and integer keys, which used to throw. The sweep needs
    it, since it reads every table.
- **A difference left as it is:** RavenDB's and InMemory's paged `LoadStartingWithAsync<T>` still return a document of
  another collection under the prefix, deserialized as `T`; the relational store reads `T`'s table. A filter on the
  client would shorten the pages, so ports with a mixed prefix use the stream.
  `CommitAssembler.cs:132` reads a commit's builds with `exclude` to skip the files nested under each build. It ports to
  `StreamStartingWithAsync<Build>`, whose collection query sends only the builds, as the `exclude` does today.
- **Evidence:**
  - `SparkStoreConformanceTests.A_prefix_stream_reads_its_collection_and_object_sweeps_them_all`, on RavenDB, InMemory,
    SQL Server (LocalDB) and PostgreSQL (embedded 18):
    - a typed stream reads its collection, in id order, case-insensitively;
    - `ConfTree/1/` leaves `ConfTree/10/` alone;
    - `_` and `%` match themselves;
    - `object` sweeps three collections, and the sweep's deletes land.
  - `RavenSparkStoreConformanceTests.A_typed_prefix_stream_creates_no_index`.
  - `RelationalFrameworkStoreTests.An_integer_keyed_entity_round_trips`, on both relational stores: an integer key
    reads its collection's prefix, reads nothing for another collection's, refuses a prefix inside a key, and lets
    `object` pass over its table.
  - The existing `LoadStartingWith_*` tests still pass on all four stores.
  - The plan's app-level proof (CodeCoverage's sweep and SeoTester's page read on PostgreSQL) comes with their ports,
    M8 and M6. This spike proves the contract they need.
- **The port:**
  - `await using var stream = await session.Advanced.StreamAsync<T>(prefix)` and its `MoveNextAsync` loop become
    `await foreach (var row in session.StreamStartingWithAsync<T>(prefix))`.
  - `StreamAsync<object>(startsWith: prefix)` becomes `StreamStartingWithAsync<object>(prefix)`.
  - `session.Delete(id)` becomes `session.Delete(row.Document.GetType(), row.Id)`.

### A7. The neutral app test harness (G7), 2026-12-05: closed, except the E2E host (M2b)

- **The problem:** a route snapshot boots the app's own `Program` (`WebApplicationFactory`), and `Program` names its
  store in one line, `spark.UseRavenDb()`. A test that picks the database has to replace that line without editing the
  app. `ConfigureTestServices` runs after `Program`'s registrations, too late to stop a provider from registering
  hosted services and seams. Only configuration set through `UseSetting` is visible that early.
- **The shapes compared:**
  1. **Chosen: `SparkStoreOverride`** (`MintPlayer.Spark.Abstractions/Builder`). The test opens a scope with the test
     database's own `UseProvider`. `AddSpark` registers that store before the app's configuration runs. Each provider's
     `Use…()` (`UseRavenDb`, `UseInMemory`, and `UseRelational` under `UseSqlServer`/`UsePostgreSql`) asks
     `SparkStoreOverride.Claims()` first and registers nothing when the host chose. The choice lives in an
     `AsyncLocal`. It flows into the thread `WebApplicationFactory` runs `Program` on and ends with the scope.
  2. A configuration key (`Spark:Store`) read by every `Use…()`. A RavenDB app would then have to reference the
     PostgreSQL package to switch to it, and every provider would have to know the others. The override carries a
     delegate from the test database instead, so no provider references another.
  3. Remove the app's store services in `ConfigureTestServices`. Each provider registers a dozen services, hosted
     services and seams among them, so the list would drift with every provider change.
  4. Each app reads its store from configuration. That changes every `Program.cs` and the one-line rule of §1.
- **Only the application's builder is overridden** (fixed after A7's first commit, red test first). Replication's
  registry is a store of its own, configured through a builder of its own
  (`UseRegistry(registry => registry.UseRavenDb(...))`). The first version answered "not yours" to every `Use…()` inside
  the scope, so it would have left HR and Fleet without a registry. A7 had only built their route tests, not run them.
  `Apply` now records the builder `AddSpark` handed it (weakly), and `Claims(builder)` answers false for that builder
  alone. `A_second_builder_such_as_the_replication_registry_keeps_its_store` pins it. HR's, Fleet's, Mercator's and
  SeoTester's route snapshots now run green under the override.
- **A guard against a silent pass:** `SparkAppRouteHost` refuses a boot with more than one `ISparkStore`. A RavenDB app
  whose own line still registered would otherwise reach the local :8080 server and pass on any database.
  `Two_store_lines_register_two_stores_and_under_an_override_one` pins that the count sees it.
- **The route host:** `SparkAppRouteHost` takes an `ISparkTestDatabase` instead of an `IDocumentStore`. It boots inside
  the override and calls the database's `ConfigureServices`. Results:
  - DemoApp's and SparkId's route tests derive from `SparkTestDriver`. Their test projects reference the RavenDB and
    PostgreSQL testing packages and opt into InMemory. CI's `SPARK_TEST_DATABASE=RavenDB` kept them on RavenDB until
    M9 added the apps' `SparkDatabase=Any` classes to the PostgreSQL job. Since M9 the apps' test targets run through
    `tools/test-shard.mjs`, which applies `SPARK_TEST_FILTER`, and their cache keys include `SPARK_TEST_FILTER` and
    `SPARK_TEST_DATABASE`, so the PostgreSQL job never replays a RavenDB result.
  - QnA, HR, Fleet, Mercator and SeoTester pass `Store.AsSparkTestDatabase()` until their milestones. HR and Fleet stay
    there (D10).
- **JSON fixtures:** `SparkJsonFixtures.ImportAsync` (`MintPlayer.Spark.Testing`), with
  `SparkEndpointFactory.SeedFromJsonAsync`, reads the same RavenDB query-result files as `JsonFixtureImporter`:
  - each entry becomes the stored type whose collection `@collection` names, among `ISparkStoredTypes`;
  - the type is read with the stores' document conventions (`SparkDocumentJson`) and stored under `@id` in one save,
    then the test database's wait runs;
  - an unknown collection, or one that two types share, is an error, and nothing is stored;
  - a field the type does not declare is dropped. RavenDB's untyped importer keeps it and stays for the RavenDB-only
    tests.
- **The wait for indexes** was already neutral: `ISparkTestDatabase.WaitForConsistencyAsync`. `RqlRecorder` records RQL,
  so it stays RavenDB-only.
- **Found:** PostgreSQL keeps a `DateTimeOffset`'s instant and reads it back at offset 0 (`timestamptz`, relational D5;
  documented at `SparkPostgreSqlExtensions.cs:198-203`). RavenDB, InMemory and SQL Server keep the offset. A port that
  shows a stored offset back to its user has to store the offset itself. The porting guide (M1) lists it.
- **What moved:**
  - The plan's proof named "one HR test class" for JSON seeding. D10 keeps HR's tests on RavenDB, so the proof is a
    framework class on all four stores instead.
  - The E2E host's `SparkAppDescriptor.Store` gets its second PostgreSQL app with M2b's Replication demo (D11), the
    first app ported for it.
- **Evidence** (run locally, one class at a time):
  - `SparkStoreOverrideTests` (5 tests). Red first: the two override tests failed while the providers did not ask
    `Claims()` (`Registers<IDocumentStore>` was true). The second-builder test failed against the first version
    (`Registers<IDocumentStore>(registry)` was false). Green after.
  - `SparkJsonFixturesTests` on RavenDB, InMemory, SQL Server (LocalDB) and PostgreSQL (embedded 18):
    - typed load, enum by name, the instant as written and the offset per store above;
    - a query by the seeded enum;
    - an unknown collection throws and stores nothing.
  - `RouteTableSnapshotTests` with `SPARK_TEST_DATABASE` set to `RavenDB`, `InMemory` and `PostgreSql`: DemoApp's and
    SparkId's route tables match their committed snapshots on all three, with the one-store guard. QnA's passes on its
    wrapped RavenDB store.
  - HR.Tests, Fleet.Tests, Mercator.Tests and SeoTester.Tests build.

### A8. The analyzer (G8, D6), 2026-12-05: closed, SPARK069 is an error

- **The rule:** SPARK069 (`RavenApiInAppAnalyzer`, `MintPlayer.Spark.SourceGenerators`) is an error on RavenDB's API in
  an application:
  - **RavenDB's API** is a type in the `Raven` namespace or under it, a type that derives from one, or a member declared
    on one, extension methods included. A native index on `SparkIndexCreationTask` is caught through its base type.
  - **An application** is an executable that declares a `SparkContext` and is not a test project. Microsoft.NET.Test.Sdk
    builds test projects as executables too, and Spark.Tests declares contexts in 114 files, so the generator's targets
    expose `IsTestProject` (`CompilerVisibleProperty`) and the analyzer skips it. Libraries are out of scope, since
    seam D3(a) is a library's own declaration (SPARK060).
  - **The seams** are not reported: (b) a type that implements `ISparkMigration`, and (c) the arguments of a
    `[SparkStoreProvider]` call, the registration line. No app has a one-shot command outside its migrations, so (b)
    needs no second marker.
- **Two shapes, measured on CodeCoverage's build** (`-p:ReportAnalyzer=true`):
  1. A syntax action that binds every identifier: **8.76 s**, 67% of all analyzer time.
  2. **Chosen:** operation and symbol actions, as Roslyn's banned-API analyzer works. Operations cover calls, member
     references, construction, explicit casts, type tests and patterns, `catch` types and type arguments. Symbols cover
     the types of fields, properties and events, signatures, base types and interfaces. **0.14 s**, 7%, with the same
     files reported in every app. It reports a little less: a `var` local is not a separate site.
- **Hits on the branch** (master `6579d6cfc` plus #756's spikes, which touch no app code):

  | App | Files | Sites | PRD §2.1 |
  |---|---|---|---|
  | SqlDemo, DemoApp, SparkId | 0 | 0 | none |
  | QnA | 5 | 19 | 5 files |
  | HR | 4 | 11 | 4 files |
  | Fleet | 3 | 16 | 3 files |
  | MintPlayer | 7 | 21 | 8 files |
  | SeoTester | 27 | 335 | 27 files |
  | Mercator | 10 | 330 | 9 files |
  | CodeCoverage | 123 | 1,125 | ~154 files |

  Each difference from a grep for `Raven.` is accounted for:
  - **Named but not reported:**
    - the migrations, seam (b): 23 in CodeCoverage, 2 in HR and 1 in MintPlayer;
    - an unused `using Raven.Client.Documents.Linq` in the `SparkContext` of MintPlayer, CodeCoverage, SeoTester, QnA
      and Fleet;
    - three unused usings in CodeCoverage's `MeController`.
  - **Reported without the word:** four native indexes on `SparkIndexCreationTask`: `VApiToken`, `Storage_ByOwner`,
    `Likes_Count` and `Songs_ByYouTubeId`.
  - An unused `using` is left to the port, which removes it with the code that needed it.
- **False positives:** none. SqlDemo, DemoApp and SparkId build with no hit. Libraries and test projects are outside the
  scope, and the unit tests pin both. Spark.Tests, Client.Tests and Cli.Tests declare contexts and build.
- **The suppressions** (D6): each app not yet ported has an `.editorconfig` beside its csproj, with one section per file
  (`[Services/DrawingService.cs]` with `dotnet_diagnostic.SPARK069.severity = none`) under a header naming the
  milestone that ports it. That is 179 files in seven apps. The port deletes a file's section, so the file is the list of
  work left, and a new file is held to the rule. Two alternatives:
  - One assembly-level `SuppressMessage` per type works too: a type scope covers the type's members, measured in the
    unit test before it was dropped. But it needs each type's full name, while the build's error list names files.
  - A `#pragma` per file would touch 179 files to say what one file per app says.

  `.dockerignore` does not exclude `.editorconfig`, so the app images build the same way.
- **Evidence:**
  - `RavenApiInAppAnalyzerTests`, 3 tests:
    - each RavenDB use outside the seams: a field's type, a session call, a Raven extension method and a native index's
      base type, while a migration and the registration's arguments are left alone;
    - a library and a test project are not an application;
    - a store-neutral application gets nothing, even with RavenDB's client compiled from source.
  - Every app built once without the suppressions, for the table above, and once with them: all green.
- **Not built:** G8's three diagnostics planned in #536: `x.Id` in raw-session queries, `SparkView` mistakes, and
  `Split('/')` on `Id<T>.Value`. D6 considered them alongside, without promising them, and none blocks a port.

### A10. The Replication demo on PostgreSQL (D11), 2026-12-05: designed, and built in M2b

- **The app: `apps/Readings`**, author readings: events where an author reads from their work. It owns its readings
  and keeps a copy of SqlDemo's authors. The copy is what D11 asked for: a small app that replicates from SqlDemo. An
  author list fits SqlDemo's model (`Author`: `Id<Author>`, `Name`, `Country`), and a reading is something a consumer
  would own next to it.
- **The model:**
  - `Readings.Library/Replicated/Author.cs`:
    `[Replicated(SourceModule = "SqlDemo", SourceCollection = "Authors")] partial class Author` with `Id`, `Name` and
    `Country`. The ids are SqlDemo's `Id<Author>`, the same on both PostgreSQL databases.
  - `Readings.Library/Entities/Reading.cs`: `Id<Reading> Id`, `Title`, `DateOnly Date`, `Venue`, and
    `Id<Author>? Author`, a reference to the copy.
  - `ReadingsContext`: `Authors` and `Readings`. The store line is `spark.UsePostgreSql()`, as in SqlDemo.
- **SqlDemo becomes the owner:** it gains `AddReplication`, and its `security.json` gains the group `Module:Readings`
  with `Replicate/Authors` and `ReadEdit/Author`. There is no `New` and no `Delete`, so a delete from Readings is the
  refusal.
- **The registry** is on PostgreSQL: `registry.UsePostgreSql(...)`, the database `SparkModules` on the same server as
  the two apps' own databases. The guide says the registry is any store; this is the first app pair that runs that way.
- **The E2E flow** (one class, in SqlDemo's E2E collection, so SqlDemo's existing host is the owner):
  1. An author created in SqlDemo appears in Readings' `Authors` query: the HTTP feed.
  2. Readings edits the copy's `Country`. SqlDemo's author gets it, and the copy keeps it: the write-back.
  3. Readings deletes the copy. SqlDemo refuses it, since Readings has no `Delete`, and the copy comes back with the
     refusal's warning on the row: the refusal. The acceptance tests prove only a refused *edit*
     (`A5_a_refused_write_back_reverts_the_copy_…`, refused by an owner rule). A refused delete comes back through
     `ReplicaPusher`'s whole-row push, which no test exercises yet. M2b therefore adds that case to
     `ReplicationAcceptanceTests` first, red then green, on every store pair, before the E2E relies on it.
  4. A reading saved in Readings references the copied author: the consumer's own data beside the copy.

  Both hosts run in Development certificate mode, as `CrossModuleE2EFixture` does. The certificate itself stays covered
  by `ReplicationEndpointAuthTests`.
- **Its cost, from PR #768's green run (47551441390), read from the two E2E shards' trx files:**
  - The E2E jobs set the pace of a full run: 11.6 and 11.1 min, against 9.9 for the next one (SQL Server).
  - A host's boot is the cost, not its tests:
    - SqlDemo's 5 tests run in 5 s;
    - the gaps before a new host's first class are 17–74 s;
    - the dedicated second Fleet host for `CrossModuleSyncTests` opens shard 2 at 156 s.
  - Shard 1 (SqlDemo's) ran 491 s and shard 2 ran 419 s.
  - The pair adds one host (Readings; SqlDemo's is shared) and about 10 s of tests: roughly 40–80 s on the shard that
    gets SqlDemo's collection. That is about a minute on the critical path unless the shards are rebalanced.
  - The trx durations leave out fixture time, so E2E weights from them would understate a host-booting class. M2b sets
    the balance by hand if the measured run needs it.
  - No new job, so the run stays at 20.
- **Measured with M2b:** the plan's "measured E2E time" needs the app and its test to exist, so it is the time M2b's
  pull-request run reports for the shard. This entry gives the projection it is checked against.
  - Locally (2026-12-05): SqlDemo's collection with the pair runs in 2.0 min, and `ReadingsReplicationTests` alone in
    1.2 min, nearly all of it the two hosts' boot. Its four tests take 0.3–2 s each.
  - The refused delete comes back with SqlDemo's warning within 0.9 s.
- **Built as designed in M2b, with two corrections:**
  - The modules call each other on their http URLs: Replication's client validates server certificates, and the
    E2E hosts' are self-signed.
  - The refusal's warning is read from the raw `po/load` body. `PersistentObject.Notifications` is output only, so
    the typed client drops it.

### A9. CodeCoverage's `LegacyBranchCompatibility`, 2026-12-05: nothing left to convert; M8h deletes it

- **What it is:** an `OnAfterConversionToEntity` hook (`Services/LegacyBranchCompatibility.cs:47`, enabled at
  `Program.cs:584`). It turns a `FileCoverage` written before #420, which held a flat list of edges
  (`{ Line, BlockId, BranchId, Taken }` plus a `BranchFormat` stamp), into per-line arm sets as it loads. It reads
  RavenDB's raw `BlittableJsonReaderObject`, so no other store can run it.
- **The migration A9 asked for already exists:** `M_202609190900_BranchesBecomePerLineArmSets` rewrites the same
  documents, with the same derivation and the same shape test (`Branches[0].BranchId` present). The hook was kept
  beside it only as a safety net, in case the migration failed. Its own remarks say so: "should this migration never
  run at all, nothing breaks".
- **Why production has no legacy document left**, read from the code and the deploy runs. Production itself was not
  touched:
  1. **The migration covers the whole collection.** It is a collection scan with no `where` clause
     (`from FileCoverages as f update {…}`), so no stale index can hide a document, and the shape test is inside the
     script.
  2. **Only a completed migration is marked.** The migration waits for the operation (`WaitForCompletionAsync`, line
     115). A faulted or timed-out operation throws. `SparkMigrationRunner` writes the marker only after `UpAsync`
     returns (`SparkMigrationRunner.cs:74–88`), and a throw aborts startup.
  3. **Production started after it.** The deploy fails unless the app becomes ready within its readiness bound. The
     deploys since September succeeded, the latest being `code-coverage-deploy` run 47556409200 (2026-12-05). So the
     migration's marker is in production's database, and the scan finished.
  4. **No document written since can be legacy:**
     - No code outside the hook, the migration and their tests writes `BranchId` or `BranchFormat`.
     - The deploy runs `docker compose down` before `up -d` (`code-coverage-deploy.yml:402`), so an old container
       never writes beside a new one's migration.
     - A restored pre-#420 backup would also lack the marker, so the migration would run again.
- **The count:** zero, by the argument above. It was not counted on a copy, because this machine holds no copy of
  production (its local `Coverage` database has 12 `FileCoverage` documents). The migration's own 2026-09-19
  measurements on a copy were 201,698 documents, of which 108,648 had branch data. If the owner wants the count before
  M8h, a read-only query on a copy finds none: `from FileCoverages where exists(Branches[].BranchId)`. It builds an
  auto-index, which is fine on a copy and the reason not to run it on production.
- **The decision:** M8h deletes the hook, its `Enable` call and `LegacyBranchCompatibilityTests` (5 tests). It keeps
  the migration and `BranchesBecomePerLineArmSetsMigrationTests`. The migration keeps its JavaScript patch behind the
  D3(b) seam, with an `IDocumentStore?` that skips itself on another store, like CodeCoverage's other 18 (M8g). On a
  new PostgreSQL database there is nothing to convert, since no legacy document was ever written there. The deletion
  also drops `Sparrow.Json` from the app and one file from CodeCoverage's SPARK069 suppressions.

### A4. Attachments onto Files, 2026-12-05: Files' store, a server-side rename, two Files additions (decides O5, D13)

- **Which part of Files fits:** its store, not its file attribute. `SparkFile` is a user-facing value: a sanitised
  name, a type sniffed from the bytes, a SHA-256, a malware scan, and served only when the scan is clean. Its upload
  service is internal, and built around a browser's prepare, upload and commit with tokens. A CI report, a file list,
  a drawing's records or a PDF the server renders needs none of that. Files' public `IFileStore` is the part that fits.
  It has RavenDB attachments, FileSystem, Azure Blob and S3 behind one conformance suite. Its keys are
  `EntityKey(entityId, fileId)`, and on RavenDB that is the attachment `fileId` on the entity's document
  (`RavenAttachmentFileStore.cs:116`).
- **Which names it can address as they are.** The RavenDB store splits a key at its last `/`, and refuses a name
  outside `^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$` (`RavenAttachmentFileStore.cs:21`, `Split` at :193). The names in use:

  | App | Attachment names | Files-legal |
  |---|---|---|
  | CodeCoverage | avatar `image` (`RepositoryGraphState.cs:124`) | yes |
  | CodeCoverage | `sessions/{id}/{n}-{file}` and `sessions/{id}/filelist` (`UploadAttachments.cs`) | **no**: a `/`, and `char.IsLetterOrDigit` lets non-ASCII letters through |
  | Mercator | `records.gz`, `colour`, `layer`, `part-{n}` | yes |
  | SeoTester | `report.pdf` | yes |

  Everything except CodeCoverage's session files is adopted in place: the same bytes, the same document, the same name.
- **CodeCoverage's session files are renamed with no byte copy.** The migration copies each attachment to its new name
  on the same document, deletes the old name, and rewrites `BuildSession.RawFileNames`, all in one batch per page of
  builds. The new name is `s-{id}-{n}-{file}` or `s-{id}-filelist`, with every character outside `[A-Za-z0-9_.-]` made
  `-` and capped at 128. `UploadAttachments.ReportName` changes to the same rule.

  Measured on the local RavenDB, in a throwaway database: 1,000 builds, each with a 40 kB report and a 40 kB file list,
  random bytes so nothing deduplicates. Script: `a4_rename.mjs` in the session's scratchpad.

  | | Attachments | Unique attachments | Size on disk |
  |---|---|---|---|
  | Seeded | 2,000 | 2,000 | 384.13 MB |
  | After the first batch's copies, before its deletes | 2,200 | **2,000** | 384.13 MB |
  | After the rename | 2,000 | 2,000 | 384.13 MB |

  - A copy adds a reference to the same stored content and writes no bytes. Unique attachments did not move, and
    neither did the size.
  - 2,000 renames took 0.19 s, about 10,000 a second. A renamed file list reads back whole (40,000 B), and the old
    name answers 404.
  - Production's volume, measured on 2026-09-19 (`ReapReportAttachmentsCronJob`'s remarks), was 1,899 report
    attachments (142 MB) and 36 MB of file lists. Reports are reaped 7 days after their build finalizes. File lists
    are kept for good, one per upload session. Even at 100,000 attachments the rename is about 10 s, well inside the
    deploy's readiness bound. Like every RavenDB data migration it sits behind the D3(b) seam, and on another store it
    skips itself, since there is nothing to rename there.
- **What Files lacks, added in M1 (G4):**
  1. **A write within a save.** Every app writes its bytes in the same session as the entity:
     - `UploadIngestor.cs:172` with the new `Build`;
     - `DrawingUploadHandler.cs:240` and `:268`;
     - `ReportPdf.cs:90`;
     - `CommitGraphAvatars.cs:166`.

     `IFileStore.WriteAsync` cannot do that. On RavenDB it is an operation outside the session, and it fails for a
     document the session has not committed yet. `ISessionFileStore.AttachAsync` joins the session but takes only a
     staged upload's key. M1 adds a public Files service that writes and deletes an entity's object within a save:
     - on RavenDB, deferred into the save's batch, as today;
     - on a store outside the session, written before the commit and deleted after it, as Files already does for
       `SparkFile` (`IFileStore.cs:34–37`).

     A failure between leaves an object under the entity's prefix. The app's sweep reconciles it, as
     `ReapReportAttachmentsCronJob` already sweeps by build.

     **Built in M1 as `ISparkEntityFiles`** (`StoreAsync`, `CopyAsync`). Deletes are not part of it: an app calls
     `IFileStore.DeleteAsync` after its own commit, on every store. A delete before the commit could leave a committed
     entity naming bytes that are gone, while a delete that never runs only leaves bytes for the sweep. So
     `ISparkSession` needed no after-commit hook.
  2. **A size in the listing.** `SparkStoredObject` carries a key and a date. Mercator resumes an import by comparing
     the parts' sizes (`ImportReportService.cs:116`, `GetNames(...).ToDictionary(a => a.Name, a => a.Size)`). Every store
     knows the size: an attachment's `Size`, a file's length, an S3 or Azure listing. M1 adds `Length` to it, and to the
     conformance suite. **Built in M1.**
- **What moves to the milestones:** A4's "done when" ran the pipeline on both stores. It needs both additions and the
  port, so it is M8's acceptance (M6 and M7 for their apps):
  - upload, parse and reap on RavenDB with the attachment store, and on PostgreSQL with the FileSystem store;
  - a pre-migration build's reports and file list read after the rename, in a RavenDB test that seeds the old names.

  The rename's time on a copy of production is not measured, since this machine has none. The throughput above, with
  production's 2026-09-19 volume, bounds it.

### A5. A native index becomes a view on production RavenDB, 2026-12-05: convert, and wait for the build (decides O8)

- **The name.** A view's RavenDB index is named `SparkView.Name`, which defaults to the class name
  (`SparkView.cs:87`), rendered verbatim (`RavenViewIndex.cs:135`). A class-based native index `X_Y` deployed as
  `X/Y`. The view `X_Y` cannot reuse `X/Y`, because its name is also the SQL view's name, and a `/` has no place there.
  So a converted index is always a new RavenDB index, with no side-by-side replacement.
- **The old index goes in the same deploy (#716).** `RavenIndexDeployment.DeployViews` deletes an existing `X/Y` that
  no native task declares, then creates the view (`RavenIndexDeployment.cs:106–120`). Each view deploys on its own, so
  one refusal keeps no other view out. A view must keep the native class's name for this to match (`Replaces`, :140).
  A renamed view would leave `X/Y` indexing for nothing.
- **"A test fails when a native index and its view are both deployed"** already exists, from #717:
  `RavenSparkViewTests.A_view_replaces_the_class_based_index_it_superseded` and
  `A_view_the_server_refuses_keeps_no_other_view_out`. Inside one application, a declared native index of a view's
  name shadows the view (`IndexCatalog.RegisterView`; the deployment skips it at :103). That is deliberate: it is how
  `[GenerateIndex]` emits both for a RavenDB app. So both are never deployed from one app.
- **What queries see while it builds:** a stale new index, with partial results. For `Likes_Count` that is a low count
  for a moment. For `Commits_ByRepository` it is worse, because ingestion reads it and writes what it finds:
  - `CommitAssembler.cs:449–487` reads the base candidates, children and later commits;
  - `BaseResolver.cs:52` resolves the comparison base;
  - `DeletePullRequestBuildsRecipient.cs:35` lists the commits to delete;
  - `BackfillCommitDeltasCronJob.cs:36` backfills deltas.

  A partial answer there is a durable wrong write: a wrong base, or a sweep that misses commits.
- **When the build happens:** `UseSpark` deploys the indexes synchronously (`SparkMiddleware.cs:498` →
  `DeploySparkIndexes`). That is before `app.Run()` starts Kestrel and the hosted services, so cron and messaging are
  not running yet. The deploy stops the old container first (`code-coverage-deploy.yml:402`). If `Deploy` waits for a
  view that is new to the database, no request, job or recipient ever reads it partial. **M1 adds that wait:**
  - bounded, for each view whose name was not among the database's indexes before this deploy;
  - a definition change of an existing view replaces it side-by-side, while the old one keeps serving, so it needs no
    wait;
  - on a fresh database the wait returns at once;
  - on timeout it logs an error and goes on, since a stuck build must not keep the site down;
  - a red test first: a view new to a database holding documents is non-stale when deployment returns.

  **Built in M1** (`RavenIndexDeployment.WaitForNewViews`), with five minutes as the bound
  (`NewViewBuildBound`). It polls each new view's statistics, 10 ms first and doubling up to 200 ms, so a fresh test
  database adds milliseconds to a boot. An index in error or disabled ends its wait with an error logged. Two tests,
  red first: `A_view_new_to_a_database_has_caught_up_when_deployment_returns` (5,000 seeded employees; stale at return
  before the change) and `A_view_still_building_when_the_bound_runs_out_is_logged_and_deployment_returns`.
- **The rebuild time,** measured on the local RavenDB in a throwaway database with 50,000 synthetic documents. Script:
  `a5_rebuild.mjs` in the session's scratchpad.

  | Index | Shape | To non-stale | Rate |
  |---|---|---|---|
  | `Commits_ByRepository` | map, its 15 fields | 4.46 s | ~11,200 docs/s |
  | `Likes_Count` | map-reduce by subject, 2,000 groups | 0.70 s | ~71,000 docs/s |

  Production's volumes are far below that:
  - MintPlayer holds 1,180 documents, 156 of them likes (`mintplayer_website_plan.md:20` and `:33`).
  - In Coverage, `FileCoverage` was 96% of about 210,000 documents (2026-09-19), so commits and API tokens are a part
    of the other ~8,400.
  - Mercator went live on 2026-12-03.

  Every rebuild is under a second here. On a slower VPS, or after ten times the growth, it is still seconds, far inside
  the deploy's 660 s readiness bound. Not timed on a copy of production, since this machine has none.
- **The decision (O8):** convert the four, by D7's procedure. They are `Likes_Count` (M5), `Commits_ByRepository` and
  `ApiTokens_Overview` (M8i), and `Storage_ByOwner` (M7). Leaving them native behind a fourth seam would keep a RavenDB
  type in each app, against D1 rule 3, and save under a second of startup.
