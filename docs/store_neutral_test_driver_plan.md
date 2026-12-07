# A store-neutral test driver: plan

Issue [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777). Branch `feat/777-store-neutral-test-driver`. The
findings, design and open questions are in [`store_neutral_test_driver_PRD.md`](store_neutral_test_driver_PRD.md).

## 1. Status (2026-12-07)

**M1–M9 done; every CI run's causes are fixed in the branch** (PRD D13; §5, and S6 Part C for what each move found).
The PRD records:
- the old driver and where its parts went (§2.1);
- how a store becomes ready (§2.2);
- how a test project picks its database (§2.3);
- who uses which base (§2.4);
- the cost per test case (§2.5).

Grilling round 1 (§3) decided every open question (PRD §7) into D2–D11. No owner question is open.

**Resume here:**
- **Branch:** `feat/777-store-neutral-test-driver`, from master `25e6b73ae`, which holds #756 (PR #773). Rebase it when
  master moves on; never merge master into it.
- **Next:** the owner's review of PR #779, which is queued only on the owner's word. The causes of runs 1–4 and 6 are
  fixed (§5):
  - run 3's: the PostgreSQL 17 step in jobs without the relational suite, sessions that asked again for a missing id,
    and on SQL Server a 3-second drop per case and serialised template builds;
  - run 4's: the wait for PostgreSQL 17 in those same jobs;
  - run 6's: a SQL Server drop that a late login beat. It now runs again; who logged in is not known yet.

  A later red leg: read its log, fix by cause, push once (D13). Per-database shard weights proved unneeded (§5). M9's
  docs are done (§4). A re-review of the whole diff found two defects, both fixed (§5, 2026-12-07): a deleted test class,
  and a seed that saves itself going unwaited. The product defects the moves found have issues, #780–#792, which the
  pull request closes.
- **Open for the owner:** CodeCoverage's id helpers (`Repository.DocumentId` and the others) build `Repositories/…`, and
  a relational store gives references back lower case. `DeleteRepositoryDataRecipient` now filters without case, as its
  query matches. Lower-casing the helpers would touch production's stored references, so it is the owner's call. The owner asked for everything in one go: implement every milestone, open the pull
  request, and make it fully green (2026-12-06).
- **Running one class locally** (no sweeps: CI is the sweep):
  - `SPARK_TEST_DATABASE` set to `RavenDB`, `InMemory`, `SqlServer` or `PostgreSql`;
  - `RAVENDB_LICENSE='C:\Repos\MintPlayer.Spark\.secrets\raven-license.log'`;
  - `SPARK_TEST_SQLSERVER='Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true'`;
  - `SPARK_TEST_POSTGRESQL='Host=localhost;Port=5432;Username=postgres'`.

## 2. Spikes

Each spike ends with an entry in PRD §9, with evidence: numbers, file:line, a red→green test.

| # | Question | Done when | Status |
|---|---|---|---|
| **S1** | **A store with no host.** Does `AddSpark` with a provider and `UseContext<T>`, plus D3's step (made public in the spike), give a working `ISparkStore` from a plain `ServiceCollection` on all four stores? Which host services does it ask for (`IHostEnvironment`, `IConfiguration`, Data Protection, logging)? Does RavenDB's store factory stay unused when the test database replaces the `IDocumentStore`? | A conformance test stores a document, queries a view and reads it back on all four stores, with no host. The list of what `AddSpark` needs without one. | **done**: passes on all four; D3's step is built (PRD §9 S1) |
| **S2** | **The model source** (D4). How does a referenced app's `App_Data` reach its test project's output: the Web SDK's content items, or something else? Does it also reach a project made by `spark new`, which consumes the packages? What happens when a test project references two Spark apps? | Each app's test output holds its own model, and so does a project made from the template. The behaviour with two apps is known, with a fix if they collide. | **done**: the Web SDK copies it; two apps merge silently, so M3 adds a guard (PRD §9 S2) |
| **S3** | **The cost per test case** (D5). Time creating, readying and dropping a database with CodeCoverage's model: on PostgreSQL, locally and from a CI run's log, and on SQL Server, locally. Compare a PostgreSQL clone of a migrated template. | Numbers for each step, on CI's PostgreSQL as well as locally. D5's rule then applies: a template if a case costs more than about 1 s there. | **done**: about 2 s a case, not commit-bound, so M2 builds the template; CI's figure is inferred, and M8 checks it (PRD §9 S3) |
| **S4** | **The one line** (D6). Build the required assembly line on DemoApp.Tests, with the packages' candidates and `Directory.Build.targets`' import. | Switching DemoApp.Tests from RavenDB to PostgreSQL is one line and a package. CI's variable still picks another referenced provider. A project with a package but no line fails with a message that names the fix. | **done**: the package's build writes the line, so an app's own project switches by its package alone; the variable moved into this repository's switching provider (PRD §9 S4) |
| **S5** | **Seeding that returns once queryable.** On RavenDB the old `SeedAsync` asked the server to hold the save until the indexes it touched caught up (`WaitForIndexesAfterSaveChanges`), with no poll over the whole database. Can `ISparkSession` offer that per save, or does the neutral `SeedAsync` call `WaitForConsistencyAsync` afterwards? Relational stores and InMemory are consistent at commit. | A test queries a view right after `SeedAsync` and passes on all four stores, with no wait of its own. The RavenDB wait is targeted or measured. | **done**: `SparkSeeding` waits on the written collections; without the wait RavenDB's view is empty (PRD §9 S5) |
| **S6** | **Sort Spark.Tests** (D9). Its 260 RavenDB-driver files: `RavenSparkTestDriver` 169, `RavenSparkSharedTestDriver` 69, `RavenSparkSharedDatabase` 7, `MessagingRavenTestDriver` 15. Which classes test RavenDB itself (stay), which move, and which split? Sort them by what each class uses, not by its usings: a file with no `using Raven.` can still call the RavenDB store the driver hands it. | A table per class: stays, moves or splits, with the RavenDB construct and its neutral replacement, as apps PRD D16 did for CodeCoverage. Counts checked by hand. | **done**: about three tests in four move (PRD §9 S6, [tables](store_neutral_test_driver_S6.md)) |

**Gates:**
- S1 gates M1 and M2.
- S2 and S5 gate M2.
- S3 gates D5's template rule (M2) and M8.
- S4 gates M3.
- S6 gates M4.

## 3. Grilling rounds

### Round 1: the owner (2026-12-06)

Started before #773 merged, with O1 asked: a generic driver with no host, or one around `SparkEndpointFactory`, or a
base class per app. The owner then split #777 out of #773. After the PRD was written, the owner gave the principle
(PRD §1): carry the two layers along, a relational server is the developer's in CI/CD, no backward compatibility. Then
eight questions, one at a time, each with Claude's recommendation:

| # | Question | Answer |
|---|---|---|
| Q1 | Is the database fixed by the base class (A: a driver per provider, by inheritance), or a part the driver holds (B), plus a pinned RavenDB driver (C)? The owner first raised RavenDB's start-up time (about 5 s, "a static RavenTestDriver instance is acceptable"). The server is already one per process (`SparkEmbeddedServer.cs:7`) | **C**, Claude's recommendation (D2) |
| Q2 | Data isolation: a database per test only (A), per class only (B), per test by default and per class or collection by choice (C)? | **C** (D5) |
| Q3 | The one line: a required assembly line (A), the package alone as today (B), a line in the test base class (C)? | **A** (D6) |
| Q4 | A relational test with no server configured: a connection string or nothing (A), the fallbacks everywhere (B), the variable required on CI with the fallbacks kept locally (C)? Spark's own CI already starts its servers (`test.yml:84-112`) | **C** (D10) |
| Q5 | The expiry stamper and the live change source in a test store: in (A), out (B), opt-in per class (C)? | **A** (D3) |
| Q6 | A PostgreSQL template database: only if S3 measures more than about 1 s per case (A), always (B), never (C)? | **A** (D5) |
| Q7 | The scope: the required part plus the apps and the template (A, Claude's recommendation), also every Spark.Tests class that tests no RavenDB feature (B), or only CodeCoverage and the template (C)? | **"All changes in a single pull-request"**: B (D9) |
| Q8 | CI: shard the database legs by measured weights (A), one job per leg (B), only part of the classes on the other stores (C)? | **A**, Claude's recommendation (D11) |

Claude settled one point itself and stated it in the round: an HTTP test keeps its host class on the driver's
`Database`, since a host needs its own container (D7).

## 4. Milestones

Every milestone keeps every store's tests green at each commit. "Tests" means the classes the change touches, run once
at the end of the milestone.

- **M0. Owner decisions: done** (§3, round 1).
- **M1. The framework:** D3's public `SparkStoreStartup.PrepareAsync`, with the expiry stamper and the live change
  source. `UseSpark` and `SparkMigrateCommand` call it. A test shows that a store readied by it holds the same schema and
  views as one readied by `UseSpark`, on all four stores.
  - *Built in S1:* the step, both callers, and `HostFreeStoreTests`. *Left:* the test against `UseSpark`.
- **M2. The drivers** (D2, D4, D5):
  - `SparkTestDriver<TContext>`, `SparkSharedDatabase<TContext>` and the pinned `RavenSparkTestDriver<TContext>`;
  - the PostgreSQL template, which S3 calls for: one per model hash and process, clones serialised, the clone's
    migrator told its schema is there, dropped at process end.

  A conformance class runs on all four stores:
  - seed, then query a view;
  - JSON fixtures;
  - a case that never reads the store creates no database;
  - dispose drops the database.

  **Design details, settled before building (2026-12-06):**
  - **`SparkTestDriver<TContext>` replaces the thin `SparkTestDriver`** (38 files), with no backward compatibility.
    - `Provider` is `protected virtual`, from the assembly's line, so the conformance class can count creates and
      drops through a decorator.
    - `Services` is synchronous and lazy, like the old `Store`. Its first read builds the container and runs
      `SparkStoreStartup.PrepareAsync` inside `Task.Run`, so the wait never blocks on xUnit's synchronisation context.
    - The content root is the test output, where the Web SDK puts the app's `App_Data` (D4, S2). A class that
      overrides `Models` gets a temporary root holding just those files, as `SparkEndpointFactory` writes them.
    - Dispose runs in reverse order: the container, the database, then the temporary root. A case that never read
      `Database` disposes nothing.
  - **The shared twin:**
    - `SparkSharedDatabase<TContext>` is the fixture, and the base class `SparkSharedTestDriver<TContext>` borrows it.
      Both carry `Database`, `Services`, `Store`, `OpenSession()`, the seeds and the wait. The base class adds
      `Scope`.
    - The fixture is created on first use, from the test class's assembly, as today: only the test class knows the
      assembly that has the line.
    - They replace `SparkSharedDatabase` and `SparkSharedTestDriver`.
  - **The pinned `RavenSparkTestDriver<TContext>`** derives from `SparkTestDriver<TContext>`, with RavenDB's provider
    fixed whatever the line says.
    - `Store` is hidden (`new`) by the `IDocumentStore`. The 178 classes that read `Store` as RavenDB's keep working,
      and Spark's store is `SparkStore`.
    - It keeps the old driver's members: `RequireLicense`, `IndexAssemblies`, `DeployIndexesAsync`,
      `WaitForIndexesAsync`, the raw-session `SeedAsync` and the importer's `SeedFromJsonAsync`.
    - RavenDB's `GetDocumentStore` (2 files) and `WaitForIndexing` (10 files) pass on to the provider's one
      `RavenTestDriver`. A derived overload is preferred over the base one, so the two `SeedAsync` overloads never make
      a lambda ambiguous.
    - The non-generic `RavenSparkTestDriver` stays as `RavenSparkTestDriver<EmptySparkContext>`, so a class that tests
      RavenDB with no model of its own changes nothing.
  - **The PostgreSQL template**, in the PostgreSQL package's provider. The shared relational database gets a hook for
    it, and SQL Server passes none.
    - A test database is created at its first schema apply, which is already the first touch: S3's create cost was
      0 ms.
    - The key is a hash of the model's create script.
    - The first case of a key builds its database, then copies it into a template: it clears its pool first, and the
      copy is `CREATE DATABASE … TEMPLATE`.
    - Later cases of the key are cloned from that template, one at a time per process. Each clone's migrator starts
      from the template's applied model, so the difference it applies is empty.
    - Templates are named like test databases (`spark_t_…`), so `Checked` guards their `DROP`, and they are dropped at
      process exit, best effort.
- **The approach for M4 to M6** (about 180 Spark.Tests classes, 147 in CodeCoverage):
  - A class moves by folder, in one commit per folder or group, and every commit builds.
  - A script makes the mechanical part of a move:
    - the base class;
    - `Store.AsSparkTestDatabase()` becomes `Database`;
    - raw `IAsyncDocumentSession` seeds become `ISparkSession` ones.

    The rest is read and edited by hand. A class that turns out to test RavenDB itself stays (S6's caveat), and the
    S6 table records it.
  - Verification follows CLAUDE.md: it type-checks per folder, and a few classes run locally on PostgreSQL and
    RavenDB. The full sweep is the pull request's CI (Spark.Tests, SQL Server and PostgreSQL jobs), and its failures
    are fixed from the job logs.
- **M3. The one line and the servers:**
  - ~~D6's required line and the message for a missing line~~ built in S4, with the repository's switching provider;
  - D10's rule: on CI, a missing `SPARK_TEST_SQLSERVER` or `SPARK_TEST_POSTGRESQL` fails with instructions. It breaks
    no current job: the only direct relational use outside the neutral driver is E2E's `PostgreSqlAppDatabase`, and
    its shards start PostgreSQL (`test.yml:46-47`, `postgres: true`).
  - S2's guard: a test project into whose output two referenced projects copy `App_Data/Model` fails to build, naming
    both. It is a target in the base package's `buildTransitive` file (`spark-testing.targets`), checked on S2's
    two-app scratch build.
- **M4. The framework's tests:**
  - Spark.Tests' 26 `SparkTestDriver` classes move onto the driver;
  - `SparkEndpointFactory` and `SparkAppRouteHost` run on the driver's `Database` (D7);
  - every class S6 marks as moving moves, the splits split, and the rest go onto the pinned driver or stay on the
    shared and messaging RavenDB drivers (D8, D9).
- **M5. The small apps:**
  - DemoApp, QnA and SparkId keep their route snapshots, on the driver's database;
  - MintPlayer and Mercator drop the app boot per test;
  - SeoTester's shared host moves onto the shared twin.
- **M6. CodeCoverage**, following apps plan M10a–f and its lists of classes that stay and split:
  - the harnesses on `ISparkStore`;
  - the five web-host fixtures on a shared neutral database;
  - the classes, folder by folder;
  - `CoverageAppTest`, `AddCoverageSession` and `AddCoverageStorage` deleted.
- **M7. The template:** `PersonTests` seeds and asserts, and `spark new` works for each `--Store`. D6's line is
  done (S4: the store's package writes it, and only an InMemory project has `SparkTestDatabase.cs`). Fleet and HR move
  onto the pinned RavenDB driver.
- **M8. CI** (D11): class weights from a real run's trx files into `tools/test-shard-weights.json`, and the SQL Server
  and PostgreSQL legs sharded by them within 20 concurrent jobs.
- **M9. Docs and close-out:**
  - `libs/testing`'s READMEs and `AGENTS.md`;
  - `guide-relational-stores.md` and `guide-authorization.md`;
  - CLAUDE.md;
  - the issue closes with the pull request.

  Done 2026-12-07, beside the milestones that changed each one. CLAUDE.md and the authorization guide already had the
  drivers (M4–M7). The SQL Server README, the relational guide and `AGENTS.md` gained D14's templates and the sweep, and
  `AGENTS.md` the view-twin trap (§5, run 2). The pull request body says `Closes #777`.

## 5. Log

- **2026-12-06: investigation.**
  - **Before #773 merged, two read-only passes:**
    - the framework's gaps;
    - how the test projects use the harness.
  - **At master `25e6b73ae`, three more:**
    - a store with no host;
    - choosing the database, and its cost;
    - every test project's bases.
  - **Checked by hand:**
    - The old driver's API lives on only in `RavenSparkTestDriver`.
    - The schema step and the view step are internal, and each takes only an `IServiceProvider`. `SparkCoreCommands.cs`
      runs both without HTTP.
    - The relational store's tables come from `ISparkStoredTypes`, which reads the model through `IModelLoader`
      (`SparkStoredTypes.cs:40-47`).
    - `SparkTestDatabases.Select`'s rules, and CI's two variables (`test.yml`).
    - The counts in Spark.Tests:
      - `RavenSparkTestDriver` 169 files, 47 of them with no `using Raven.`;
      - `RavenSparkSharedTestDriver` 69;
      - `RavenSparkSharedDatabase` 7;
      - `MessagingRavenTestDriver` 15;
      - `SparkTestDriver` 26;
      - `SparkSharedTestDriver` 1;
      - `new SparkEndpointFactory<` in 85 files.
    - The template's `PersonTests : SparkTestDriver`.
    - The E2E descriptors' `Store` line.
    - `App_Data/Model` in CodeCoverage.Tests' and Mercator.Tests' output, though neither csproj names it.
  - **Corrected:**
    - A pass reported the expiry stamper and the live change source as harmful in a test store. The PRD keeps them
      (D3, O3).
    - A pass counted "about 100" files constructing `SparkEndpointFactory`; the count is 85.
- **2026-12-06: grilling round 1** (§3). It decided every open question:
  - the composed driver with a pinned RavenDB driver;
  - a database per test by default;
  - a required assembly line;
  - a relational server required on CI;
  - expiry and live in a test store;
  - the template database only if it pays;
  - everything in one pull request;
  - sharded database legs.

  Checked during the round:
  - the embedded RavenDB server is already one per process (`SparkEmbeddedServer.cs:7`, `CoverageRavenTest.cs:32`);
  - the relational packages' fallbacks: PostgreSQL embedded through `MysticMind.PostgresEmbed`; SQL Server LocalDB,
    then Testcontainers;
  - CI's own containers (`test.yml:84-112`);
  - expiry and live act only when the model or a library uses them (`ExpirationStartup.cs`, `LiveStartup.cs`).

  S6 was added, for the scope.
- **2026-12-06: S1 and S6** (PRD §9).
  - **S1:** `SparkStoreStartup.PrepareAsync` built. `UseSpark` and `--spark-migrate` call it. `HostFreeStoreTests` went red
    (`CS0103`), then green on RavenDB, InMemory, SQL Server and PostgreSQL. `SparkMigrationCommandsTests`' provider gained
    an `IHostEnvironment`.
  - **S6:** a script sorted the 252 RavenDB-driver classes by construct. Two read-only passes judged each class, and three
    verdicts were checked by hand: all three held, one stated reason was corrected. About 1,420 of 1,860 tests move.
- **2026-12-06: S2** (PRD §9). The Web SDK's json content rule copies an app's `App_Data` into its test output; libraries'
  layers stay in their dlls. A scratch build of two apps in one test project merged both models with no warning, so M3
  adds a build guard. Every app test project here references one app.
- **2026-12-06: S5** (PRD §9). `SparkSeeding.SeedAsync` built on the session's own events and the store's targeted wait.
  `HostFreeStoreTests.A_view_reads_the_seed_right_after_SeedAsync` went red (`CS0103`), then green on all four stores.
  With the wait switched off it failed on RavenDB three times out of three.
- **2026-12-06: S3** (PRD §9). A probe in CodeCoverage.Tests, not committed, timed six databases per store with
  CodeCoverage's model. PostgreSQL: about 2.1–2.5 s a case, the same with asynchronous commits; a template clone about
  0.9–1.4 s. RavenDB about 0.4 s, InMemory about 0.06 s. CI's job logs and artifacts hold no per-case figure, so CI's is
  inferred.
- **2026-12-06: S4** (PRD §9). The owner moved the multi-store switch out of the product: a test project names its
  database in `[assembly: SparkTestDatabase<TProvider>]` alone, and Spark.Tests and the apps link
  `tests/Shared/SparkCiTestDatabaseProvider.cs`, which picks by `SPARK_TEST_DATABASE`. The packages' build targets are
  gone. A scratch project outside the repository switched from RavenDB to PostgreSQL with one line and one reference,
  and without the line failed naming it. DemoApp.Tests' neutral class passed on PostgreSQL through the variable.
- **2026-12-06: S4, refined with the owner** (PRD §9, D6). The owner preferred MSBuild targets, to keep downstream
  developers' lines to a minimum. Each provider package's `build/` targets compile its one line into the referencing
  project again (`ImplicitSparkTestDatabase=false` turns it off). The in-repo suites name the switching provider in
  their own `SparkTestDatabase.cs`, and the template writes a line only for InMemory. A scratch project consuming the
  targets as NuGet would: one package passed, switching the package switched the store, two packages failed with
  CS0579, and the property off with no line failed naming the fix. A pack put both `build/` files in the package.
- **2026-12-06: M1 done.** `HostFreeStoreTests.A_store_readied_with_no_host_matches_one_readied_by_UseSpark`: the same
  registrations readied by a host's `UseSpark` and by the host-free step end with the same shape (RavenDB's index names;
  the relational tables', views' and columns' names) and read one seed alike. Passed on all four stores.
- **2026-12-06: M2 and M3 built.** What the building settled, beyond §4's design:
  - **The machinery is one internal class**, `SparkTestStore<TContext>`, which the per-case driver and the shared twin
    each own. The driver's base, `SparkTestDriverBase<TContext>`, carries no trait. `SparkTestDriver<TContext>` adds the
    trait and the assembly's line, and the pinned `RavenSparkTestDriver<TContext>` fixes RavenDB. A pinned driver that
    inherited the trait would put every RavenDB class into the SQL legs, because xUnit hands a trait down.
  - **The non-generic `SparkTestDriver` and `SparkSharedDatabase` stay**, on an `EmptySparkContext`, as the RavenDB
    driver's does. A class that only boots hosts on `Database` needs no context, so the 38 classes on the old driver
    did not change. §4's "replaces, with no backward compatibility" is reversed for that reason.
  - **The pinned driver keeps `PreConfigureDatabase`**, which one Corax/Lucene class uses. It rides through the provider's
    one `RavenTestDriver` on the calling thread. The licence check moved from the provider into `InitializeAsync`, so
    `RequireLicense => false` still works.
  - **Conformance** (`SparkTestDriverConformanceTests`, 6 tests): seed then view, JSON fixtures, a second case starts
    empty, a case that reads nothing creates no database, dispose drops it, and the twin keeps one database. Passed on
    all four stores. With this one-table model a PostgreSQL case took 0.5–1 s, and the first 5 s (server, template).
  - **D10** (`SparkTestServer.RequireOnCi`): on CI (`CI` or `TF_BUILD`), a relational provider without its variable
    fails naming it and the fix. No CI job is affected: Relational.Tests reads the variables itself, and the E2E shards
    start PostgreSQL.
  - **S2's guard** (`CheckSparkTestingOneAppModel`, `SPARKTEST001`): the items name no source project in SDK 11.0.100, so
    an item's application is its path less its target path. On S2's scratch, two apps failed naming both, one app built,
    and `SparkTestingAllowSeveralAppModels=true` built.
  - **The neutral `SparkSharedHost<TContext>` derives from the shared twin**, so a class that borrows it is a
    `SparkSharedTestDriver`, as with the RavenDB `SharedSparkHost`. `OidcSharedHost`'s own hook became
    `ConfigureHostServices`, so it does not hide the twin's `ConfigureServices`.
- **2026-12-06: M4 done.** Spark.Tests' classes moved in nine batches, each run with a `FullyQualifiedName~` filter on
  PostgreSQL, RavenDB and InMemory, its failures fixed before the next. S6 Part C records each row that changed, what a
  moved test needed, and the defects. What decided the shape:
  - **A host's helpers seed and read through the host** (`Factory.SeedAsync`, `Factory.OpenSession()`): the host's
    container declares the libraries' stored types, which a relational store needs for their tables. The Organizations,
    Apps and Files hosts work that way.
  - **A RavenDB mechanism skips off RavenDB** (`[SkippableFact]`, `Skip.IfNot(OnRavenDb, …)`) when the case tests that
    mechanism, as `ReferenceAddNewEndpointTests` already did; a class whose every case does stays on the pinned driver.
  - **Ids are lower case on every store** (owner, mid-M4): the moved fixtures seed and expect lower-case ids, and the
    ignore-case asserts of the first batches were reverted.
  - **Ten defects** surfaced, nine in the product and one in the relational test database, each fixed with a test (S6
    Part C). The largest: the executor dropped a context
    property's predicate under a view binding (fail-open); an unchanged re-store was written on the relational stores
    and InMemory; and the Apps package keyed owner registries outside their collection, so no webhook could be created
    on SQL, which needs a RavenDB migration for CodeCoverage's production data.
- **2026-12-06: M5 and M7 done.** Each app's moved classes ran on PostgreSQL, RavenDB and InMemory:
  - **Mercator** (118 cases): `MercatorTest` is a `SparkTestDriver<MercatorContext>` that readies the store with Files
    and the editor's snapshots, as `Program` adds them, so its classes seed and assert with no app boot per test. The
    route snapshot boots `Program` alone.
  - **MintPlayer** (7): the likes count and the media recipient run on the driver; the composition tests keep their
    app host.
  - **SparkId** (2): the relying-party test takes the app's own store. **SeoTester**'s shared host is a
    `SparkSharedDatabase`; its tests are left to CI, as every SeoTester run is (it builds here).
  - **The template** (M7): `PersonTests` seeds a person and reads it back on the driver, the model given in code. A
    scratch project compiled it with the template's `SparkTestDatabase.cs` against the repository's testing project,
    and it passed (InMemory). `TemplateContentTests` checks each `--Store`'s testing package. Instantiating
    `spark new` per store is not possible before the release: the generated project pins the released packages, which
    do not have the driver yet. Fleet and HR were already on the pinned `RavenSparkTestDriver`.
- **2026-12-06: M6 (CodeCoverage) moved; the rest goes to CI.** 122 classes are on `CoverageTest`, the neutral driver; 17
  stay on `CoverageRavenTest` (data migrations, RavenDB's indexes and attachments); 10 keep a RavenDB-only case behind
  `[SkippableFact]` (a document written before a field existed, a request count, an auto-index). The seven web-host
  fixtures run on the driver's database.
  - **Batches 1–4 ran locally** on RavenDB (green), InMemory and PostgreSQL; batches 5–6 were stopped. PostgreSQL
    failed about 394 tests. The owner decided to make CodeCoverage relational-ready in this pull request (PRD D12), and
    to stop the per-batch runs: collect, fix by cause, push, and let CI run (D13).
  - **The causes and their fixes** are in PRD D12. Two are the framework's: the collection pluralizer (RavenDB's rules
    now, pinned by `SparkCollectionNamesTests`) and the value object's load (`RowSecurity`). One is the relational
    session's: an in-memory query. The rest are CodeCoverage's ids, with `M_202612062100_OwnedIdsUnderTheirCollection`
    for production, pinned by `OwnedIdsUnderTheirCollectionMigrationTests` (RavenDB).
  - **Not done:** CodeCoverage's host fixtures on InMemory need `Spark:DataProtection:Storage` other than `Store`
    (InMemory registers no key store). InMemory is no CI leg; left for after CI.
- **2026-12-07: PR #779's first run (47712974858), by cause.** The SQL Server and PostgreSQL legs hit the 20-minute
  step timeout (below, and M8). Red:
  - **CodeCoverage.Tests, 230 of 4,581:** 229 from one cause. RavenDB's RQL scanner reads the string literals inside
    a patch script's function body (`QueryScanner.FunctionBody` → `GetEscapedString`), and the SparkMessages script's
    regex held `"(Commits\/[^"]*)"`, so `\/` was an "unrecognized escape character" in a string. The migration runs at
    every host start, so every host-booting class failed, and the upload-action servers exited 134. The fix: the
    scripts carry no regex and no backslash (`indexOf`/`substring` only). The other one: `BrowseControllerAssemblyTests`
    expects the assembly's id lower case and got `CommitAssemblies/…`.
    The cause: `CoverageSources.ForCommitAsync` composed the assembly id from the loaded (lower-case) commit id and the
    mixed-case `CommitAssemblies/` prefix; it now lower-cases the whole id.
  - **The case of the old ids:** an id is stored as given, and since #536 an id built from a loaded id is lower case
    (the assembler's `commits/…/assembly`), so production holds both `Commits/…` and `commits/…`. The scripts' id tests
    now ignore case (`id(d).toLowerCase().indexOf('commits/')`), and the migration test seeds the assembly's ids lower
    case. The verify and delete queries needed nothing: `startsWith(id(d), $p)` scans RavenDB's lowered id keys.
  - **Spark.Tests, 51:** the external-login, passkey and linking classes (`ExternalLoginLinkingTests`,
    `ExternalLoginManagementTests`, `PasskeyEndpointTests`, `MapSparkIdentityApiTests`, `ConfirmByEmailStartupGuardTests`):
    "LocalCredentials = Disabled, but no external authentication provider is registered", routes 404. The cause: M4
    replaced the internal `AddSparkAuthentication` with `spark.AddAuthentication<TUser>()`, which registers one
    `SparkAuthenticationOptions` instance behind `IOptions<>` (`SparkBuilderExtensions.cs`), so the tests' later
    `Configure<SparkAuthenticationOptions>` changed nothing. The options now go to `AddAuthentication`'s `configure`,
    also in `ExternalLoginRefusalTests`, which passed only because its mode did not matter.
  - **`SparkExtensionsPrivateHelpersTests`** reflected on the private `CreateSparkIndexes`, which S1 replaced with the
    internal `DeploySparkIndexes(IServiceProvider, …)`; the tests call it directly now.
  - **Angular suites, 1:** `mercator-render`'s `triangulates a 10,000-vertex boundary … quickly`: the fastest of three
    warm calls took 1,140 ms against its 1,000 ms bound, in the job that runs 19 projects side by side. This pull
    request touches nothing it measures. If it fails again, it gets located (CLAUDE.md: a load-only failure is a defect).
  - **The database legs ran out of time.** With every neutral class on them, PostgreSQL's Spark.Tests took 14 m 51 s
    (48 failed: the auth cause above, and `MessageQueueRouterTests`), its CodeCoverage.Tests was cut off mid-run, and SQL
    Server's Spark.Tests never finished. M8 shards them (below).
  - **CodeCoverage on PostgreSQL**, the classes that ran before the cut, by cause:
    - `WorkflowHookTests` (24): the probe type was no stored type. `ConfigureSpark` adds it
      (`AddSparkStoredType<ProbeDocument>`), and its id is `probedocuments/1`.
    - `ReadRowFilterTests` (17): a build id outside its collection (`Build.PrefixFor`), and (1) the seeded commit ids'
      case. The relational store keeps a reference as the lower-case id it names, so the constants are lower case.
    - `CommitAssemblerTests` (6): `session.Evict` took the loaded dictionary's values as one array; it evicts each file.
    - `UploadFlagBoundsTests` (6): the request named a repository that was never stored; the test seeds it.
    - `ApiTokenRowFilterIsTranslatableTests`, `RevokeTokenActionTests` (2): an empty account id is a foreign key to
      nothing; no account is `null`.
    - `IngestionJobsTests` (2): the commit id lower case, as stored.
    - `BrowseControllerRemainderTests` (1): `SparkListPositions.Sort` threw on a null row (a `Load` of a missing id);
      it returns, and the conformance suite has `A_projection_to_a_member_reads_its_nulls` beside it.
    - `UpcomingChangelogRecipientTests` (1): my own earlier lower-casing sweep changed a pure helper's expectation;
      reverted.
    - `ApiTokensOverviewIndexTests` (4), `ApiTokenRowFilterIsTranslatableTests` (1): "column a.AccountLogin does not
      exist", the view's columns (below).
  - **`MessageQueueRouterTests.Losing_the_claim_mid_handler_is_reported`:** the relational store checks a loaded row's
    version, and the claim renewal writes every 20 ms, so the test's reclaim retries on `SparkStoreConcurrencyException`.
  - **`UploadActionWindowsPathsTests`** (RavenDB, local) selected the build's files by the old `{buildId}/files/`
    prefix; it uses `FileCoverage.FilesPrefix(buildId)`.
- **2026-12-07: M8, the database legs sharded** (D11). The step timeouts left no trx on those legs, so the first split
  uses the RavenDB weights, and the next run's trx files add per-database ones. The run stays at 17 test jobs:
  - Spark.Tests on RavenDB: four shards to three. Each shard's test step was 3-4 min of a 7.5-12 min job.
  - SeoTester.Tests: two shards to one (4.2 and 5.9 min, ~1.5 min of each setup).
  - The library, git and app suites: one job, not two. The dependency-action integration slices: one job of four
    groups (1.5-2 min each), with a 20-minute bound.
  - SQL Server: two shards of Spark.Tests, the relational suite in the second.
  - PostgreSQL: four jobs. Spark.Tests in two shards (the relational suite with the first, the small apps and
    SeoTester.Tests with the second), and CodeCoverage.Tests in two shards.
  - `tools/test-shard.mjs` gained `SPARK_TEST_SHARD_PROJECTS` (`shardFor`): a job's matrix entry names the suites it
    shards, and its other suites run whole. Without it, `SPARK_TEST_SHARD=2/2` would have run half of each small suite.
    CodeCoverage.Tests' test target now has the shard variables and the weights file as inputs, as the other sharded
    suites have.
  - OpenSearch, the file stores and ClamAV start only for the RavenDB Spark.Tests shards (`&& !matrix.database`): SQL
    Server's first shard now runs `MintPlayer.Spark.Tests` alone too.
- **2026-12-07: PostgreSQL's leftover databases** (PRD D5). Reading a view's SQL on the local server found 288
  `spark_t_*` databases, created from 18:47 to 00:44 by this pull request's runs. The last run left three, all schema
  templates (only `__SparkFrameworkMigrations` rows), whose drop at process exit never finished. The rest came from runs
  that were stopped. LocalDB held none. The fix is an owner per process, held as an advisory lock, and a sweep at first
  use; `PostgreSqlTestDatabaseSweepTests`.
- **2026-12-07: `libs/testing/Shared` is an input** (#774's gap). Both relational testing packages compile
  `libs/testing/Shared/*.cs` as links, which this pull request extends, and Nx inferred them with their own folder as
  their only input. A change to `Shared/` alone would have replayed stale builds and tests. Each package now has a
  `project.json` whose `default` named input adds `{workspaceRoot}/libs/testing/Shared/**/*`, as #773 did for
  `MintPlayer.Spark.Relational.Tests`. `nx show project` confirms the input.
- **2026-12-07: a view row's reference list** (PRD D12). `ApiTokens_Overview`'s "column a.AccountLogin does not exist":
  `RelationalViewTests.A_view_reads_several_values_through_one_reference` reproduced it only once the row held
  `Skills = p.Skills`. EF evaluated the projection on the client, and the view's SQL selected the person's columns and two
  unnamed subqueries. `SparkViewJoin`: no column, filled from the join table after the query, refused in a filter.
- **2026-12-07: the second run, 47720698315, by cause** (D13). Seven red jobs:
  - both SQL Server jobs, at their step timeout;
  - PostgreSQL 2/4 (Spark.Tests: one failure, A4), 3/4 and 4/4 (CodeCoverage.Tests: 25 in 4/4);
  - `CodeCoverage.Tests` on RavenDB: five cases, all `PrSizeLabelSwitchEndToEndTests`;
  - E2E 1/2: one case.
  - **SQL Server ran past its 20-minute bound** in both jobs: each neutral case built its own schema, about 1 s on CI.
    PRD D14 gives SQL Server D5's templates as a backup it restores (0.44 s against 3.2 s on LocalDB), with
    PostgreSQL's owner and sweep. `SqlServerTestDatabaseSweepTests` pins the sweep. Seen on LocalDB: a test process left
    its two templates and their backups, its exit cut short as PostgreSQL's was, and the next process's sweep removed
    all four.
  - **A view's twin in the test project.** An xUnit v3 test project is an executable, so the index generator gives it
    an undeployed copy of every generated view, in `<test namespace>.Indexes`. `PrSizeLabelSwitchEndToEndTests`' bare
    `Indexes.Repositories_Overview_View` named that copy, red on every store. It now names the app's view.
  - **A breadcrumb loaded a value object** (framework). `BreadcrumbResolver.LoadManyAsync` loaded the targets of a
    reference to `ForgeCheck`, which has no documents; a relational store refuses the load. It answered the 500s of
    `RunScheduledSlotNow` and `DependencyOnboardingTamper`. `SparkStoredTypes.HasDocuments` is now the one test, used
    by the stored-type scan, `RowSecurity` and the breadcrumbs.
  - **Seeds a relational store refuses:** an upload token without `ApiToken.NewDocumentId()`, and tokens whose account
    did not exist (`CoverageMcpSeed`, `DeleteRepositoryDataRecipientTests`).
  - **Ids read back lower case** (#536 D7). `DeleteRepositoryDataRecipient` pruned a token's repository ids with `!=`
    against `Repository.DocumentId`, which builds `Repositories/…`, while its query matched them ignoring case. The
    filter now agrees with the query. `HostMetricsDashboardTests` seeds and expects the lower-case id.
  - **Replication's apply race** (#766 D17; the Spark.Tests PostgreSQL shard's A4). Below.
  - **E2E 1/2:** `FleetNavbarTests` timed out on its navigation to `/query/cars`, the second time after #768's run. The
    branch touches no Fleet client code. Commented on #769.
- **2026-12-07: replication's apply race** (PRD D15). A4 failed once on PostgreSQL: the copy took a late owner change
  over the consumer's own edit. `ReplicationApply` read the row's pending write-backs before it loaded the row. A
  consumer's edit commits its row and its write-back together, so an edit committed between the two reads was neither
  pending nor kept, and the save overwrote it. A7 reproduces it: a decorator of `IOpenMessages` commits the consumer's
  edit right after the apply's read. Red on RavenDB without the fix, on both store pairs: the copy held the consumer's
  value for one sample, then the owner's 0.1 s later. The apply now loads the row first, reads the write-backs after it,
  and saves with optimistic concurrency: an edit committed in between fails the save, and the apply reads both again,
  three times at most.
- **2026-12-07: the third run, 47726688819, by cause** (D13). RavenDB, E2E and the RavenDB CodeCoverage job were green;
  five database jobs were red:
  - **PostgreSQL 2/4, 3/4 and 4/4: the PostgreSQL 17 step.** Every test of 2/4 and 3/4 passed, then the step that runs
    `PostgreSqlBehaviourTests` on PostgreSQL 17 failed: "The argument …/MintPlayer.Spark.Relational.Tests.dll is
    invalid". Since M8 only job 1/4 builds the relational suite. The step, and its PostgreSQL 17 container, now run only in
    the job whose `projects` list that suite.
  - **PostgreSQL 4/4: `ReleaseFlowTests.A_release_that_places_many_tags_records_every_one`** hit the session's 30
    requests. `ReleaseRecipient` loads every tag's record in one batch and then each one, relying on RavenDB's session,
    which remembers the ids it found nothing for. The relational and in-memory sessions asked again for each missing id.
    Both now remember them, by table, until the id is stored or the session cleared. The conformance test
    `An_id_a_load_found_nothing_for_is_not_asked_again_in_the_session` pins it on every store.
  - **SQL Server 1/2 and 2/2: still the 20-minute bound, with no test output at all,** as in run 2. Before #777, the
    SQL Server job ran 549 cases in 7 min 11 s. Measured on LocalDB with two classes (LookupReferenceServiceTests and
    SoftDeleteTests, 67 cases), there were two causes:
    - **Every case's drop took 3 s.** In a trx, each case spanned about 3.5 s while its reported duration was 0.4 to
      1.1 s; on PostgreSQL the gap was about 0.3 s. Stopwatch laps in the store's steps (temporary, not committed) put
      the 3 s in the database's disposal: median 3,030 ms over 32 cases, against 107 ms on PostgreSQL. Within the
      drop, the time is in `SET SINGLE_USER WITH ROLLBACK IMMEDIATE` (median 3,012 ms; `DROP` itself 17 ms). The
      database still held one sleeping session, EF Core's, its last statement the test's own query. EF Core 11 names
      its application in the connection string, so its connections sit in a pool that the `ClearPool` before the drop
      does not clear. A repro with one sleeping pooled session took 3,031 ms (4 of 4). Killing the sessions first
      takes 16 ms, and clearing the matching pool 17 ms. The drop now kills the database's sessions, then sets
      `SINGLE_USER`, which is then quick, and drops it. `SINGLE_USER` still covers a session that came in after the
      kills, and a server where `KILL` is not permitted.
    - **The template builds ran in turn.** The templates' process-wide gate was held across a build, so every class's
      first case waited for every other class's build, and Spark.Tests has a model per class or so. On LocalDB the two
      classes took 137 s with their cases adding up to 104 s; side by side, the builds took 111 s. A model's build is
      now a task its cases share, and different models build side by side (PRD D14).
- **2026-12-07: the fourth run, 47732787071, by cause** (D13).
  - **PostgreSQL 2/4, 3/4 and 4/4 failed before their tests:** "No such container: postgres17" for 60 s. Run 3's fix
    started PostgreSQL 17 only beside the relational suite, but the "Run tests" step still waited for it in every
    PostgreSQL job. The wait now has the same condition.
- **2026-12-07: per-database shard weights are not needed.** Run 3's PostgreSQL shards, split by RavenDB's weights,
  ended within a minute of each other: Spark.Tests 8 and 9 min, CodeCoverage.Tests 16 and 17 min (12.5 min of tests
  each). SQL Server's outlier was the 3-second drops and the serialised builds, above. With those fixed (run 4),
  Spark.Tests' two SQL Server shards took 9 min 44 s and 13 min, the second beside the relational suite. Its "Run
  tests" step took 16.4 of its 20 minutes. PostgreSQL's matching shard took 5 min 50 s. SQL Server-measured weights
  would even out the 3 minutes between the two shards; they are the lever if the second one nears its bound.
- **2026-12-07: a re-review of the whole diff, at the owner's request** (549 files). The production and library code was
  read in full: CodeCoverage's entities, ingestion and migration, `libs/spark`, `libs/testing`, the workflow and the
  tools. The 455 test files were classified by script by the kind of each changed line. Every file that lost a test
  method or an assertion, or gained a skip, was then read. Two defects, both fixed:
  - **`LogIdsTests` was deleted, not moved.** M4 rewrote `LogScopeTests.cs` and dropped the class beside it: 3 tests,
    15 cases of `LogIds.ForKey`'s rule. Found by listing every removed test method whose name the repository no longer
    holds; the others were the old multi-provider rule's tests, rewritten for D6. Restored as it was, in
    `Logging/LogIdsTests.cs`.
  - **`SparkSeeding.SeedAsync` recorded the collections it waits on only in its final save.** A seed that saves inside
    its lambda wrote before the recorder was attached, so the seed returned without waiting, and on RavenDB a query
    right after it could read a stale index. No test seeds that way today. The recorder is now attached before the
    seed runs. `SparkSeedingTests` pins it: it failed without the change ("Expected waited not to be null") and passes
    with it.
  - The 21 classes that gained a skip each name a RavenDB mechanism, as S6 sorted them: auto indexes, a RavenDB data
    migration, a document without a field, the 30-request cap, `OnBeforeStore`, the Changes API, a revision's
    attachments. Otherwise no test lost an assertion.
- **2026-12-07: the sixth run, 47779108244, by cause** (D13). Both SQL Server jobs failed one case each, in its
  teardown, not its test: "Cannot drop database "spark_t_…" because it is currently in use" (3702), from
  `SqlServerSparkTestDatabaseProvider.DropAsync` (`WebhookDeliveryTests`, 1 s, and `UploadSessionTests`, 0.9 s). That is
  2 of about 2,500 drops.
  - **Mechanism:** the drop sets `SINGLE_USER` from `master`, so the database's one session stays free. A login that
    waited for the `ALTER` is admitted right after it, before the `DROP` in the same batch.
  - **Who logged in is not known.**
    - A trace of the two classes on LocalDB (temporary, not committed) covered 32 drops. Every session at the drop was
      one of EF Core's sleeping pooled connections, and none came back within 250 ms of the kills. No system session
      was in a database.
    - Expiration's sweep was ruled out: its first run is after 36 hours.
    - The two hosts' background services stop with their host, and the store disposes its services before the drop.
  - **The fix:** on 3702 the drop records the database's sessions and runs again, which kills the newcomer, five times at
    most. Past that it fails naming every session it saw: program, process, last statement.
  - **The kill now targets user sessions only.** `KILL` refuses a system session, and inside the `TRY` that error
    skipped every `KILL` after it.
  - No test reproduces the race: it needs a login to land inside the `ALTER`, and a test that waits for that would be
    flaky itself.
