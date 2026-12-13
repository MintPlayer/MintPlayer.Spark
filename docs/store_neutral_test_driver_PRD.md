# A store-neutral test driver: PRD

Issue: [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777), "Store-neutral SparkTestDriver: store, seeding
and views on every database, no app host".
- **Follows #756** (PR #773): [`apps_store_agnostic_PRD.md`](apps_store_agnostic_PRD.md) D16, plan M10. Its class lists
  for CodeCoverage carry over.
- **Builds on the relational providers' test harness:** #536 D35 and O16, in
  [`relational_providers_PRD.md`](relational_providers_PRD.md).
- **The spikes, milestones and log** are in [`store_neutral_test_driver_plan.md`](store_neutral_test_driver_plan.md).

Status (2026-12-06): **investigated and grilled; nothing built yet.**
- **The evidence:** five read-only passes, two before #773 merged and three at master `25e6b73ae`. Their key claims
  were checked by hand (plan §5).
- **Grilling round 1** (owner, 2026-12-06, plan §3) decided O1–O6 (§7) and two more questions, now D10 and D2's
  shared twin. Every decision in §3 is the owner's, except D7's host classes, which Claude settled and stated.
- **Next:** spikes S1–S6 (plan §2).
- **Counts** are grep counts: read them as sizes, not as exact numbers.

## 1. Goal

The owner's principle (2026-12-06) comes from the earlier RavenDB driver, `SparkTestDriver` at `64704f810`:

> The RavenTestDriver holds the store with the documents, the SparkTestDriver is built around it to add features like
> seeding, initialization, integration with XUnit, .... The only concern of the test-class is to import some data from
> json files, and write the assertions. Nothing more, nothing less. What I have in mind is the exact same principle, but
> database agnostic.

The owner also said:
- "Switching in between databases should preferably also be a one-line change and a package-reference switch", as an
  app switches its store (one `Use…()` line in `Program.cs` and the provider's package).
- For E2E, "spawning just a single application host is the desired behavior."
- In grilling round 1:
  - "Ideally the concepts of the RavenTestDriver/SparkTestDriver can be carried along. The RavenTestDriver has a built-in
    document-store. For SqlServer/PostgreSql/MariaDB the spark-app-developer will need to spawn his own server in the
    CI/CD workflows. The SparkTestDriver adds features like seeding, ... We don't yet need to care about backward
    compatibility."
  - On RavenDB's start-up time (about 5 s): "The data in the test-database must be specific to test-classes/methods and
    not interfere with each-other. A static RavenTestDriver instance is acceptable." The embedded server is already one
    per process (`SparkEmbeddedServer.cs:7`). A test case or class only creates a database on it.

**A store-neutral test project** (proposed, D1):

1. **The database comes from a package.** The provider testing package the project references supplies a database per
   test case, and the store on it. That is what `RavenTestDriver` did.
2. **The driver adds the rest.** `SparkTestDriver<TContext>` adds a lazy store, seeding that returns once the data is
   queryable, JSON fixtures, the views and the xUnit lifetime. A test class seeds and asserts.
3. **An integration test starts no application host:** no `Program`, no test server.
4. **Switching the database is one line and a package reference** (owner).
5. **An E2E collection shares one application host** (owner).
6. **A class that tests RavenDB itself stays on `RavenSparkTestDriver`**, as today (#536 D35).

**Not the goal:**
- changing how the E2E project hosts an app: it already shares one host per app and collection (§2.4);
- moving HR's and Fleet's tests off RavenDB (#756 D10).

## 2. Findings

### 2.1 The old driver, and where its parts went

| Old driver (`64704f810`) | Today |
|---|---|
| `Store`: a database per test case, created on first read. 76 of 1,102 Spark.Tests cases (7%) never read it, so they created none (measured, its remarks) | Only `RavenSparkTestDriver` has one. The neutral `SparkTestDriver` (`SparkTestDriver.cs:17-35`) holds only `Database`, created eagerly in `InitializeAsync`. A neutral store comes only from a host |
| `PreInitialize`: Spark's conventions on the store | `RavenSparkTestDriver`; elsewhere a host's `AddSpark` |
| `IndexAssemblies`, `DeployIndexesAsync`, `WaitForIndexesAsync` | `RavenSparkTestDriver.cs:138,311,168`. Neutral views deploy only inside `UseSpark` |
| `SeedAsync`: a write that returns once its indexes caught up | `RavenSparkTestDriver.cs:279`; neutral on the host, `SparkEndpointFactory.cs:300` |
| `SeedFromJsonAsync` | `RavenSparkTestDriver.cs:298`; neutral on the host, `SparkEndpointFactory.cs:315`, through `SparkJsonFixtures` |
| (none) | `WaitForConsistencyAsync` on `ISparkTestDatabase` and `SparkEndpointFactory.cs:318` |

### 2.2 How a store becomes ready

- **A store is built by `AddSpark` with a provider and `UseContext<T>`.**
  - The relational store is built from `ISparkStoredTypes.Types` and the views of the index assemblies
    (`SparkRelationalExtensions.cs`, around line 84).
  - `SparkStoredTypes` reads those types from `IModelLoader`, which reads `IModelSource`, the `App_Data/Model` files
    (`SparkStoredTypes.cs:40-47`). `UseContext` adds the `[IgnoreProperty]` roots on top.
  - **So a relational store needs the app's model files, not only its context.**
- **`UseSpark` readies the store** (`SparkMiddleware.cs`). Its steps, and what a test store needs of each:

| Step | Where | A test store |
|---|---|---|
| The schema: `SparkSchemaStartup.RunAsync` | `:491`; `SparkSchemaStartup.cs`. Internal, and takes only an `IServiceProvider`. Nothing to do on RavenDB and InMemory | needs it |
| The views and indexes: `DeploySparkIndexes` | `:833`. Internal, and takes only an `IServiceProvider`. It fills and freezes the index catalog, then deploys | needs it |
| The expiry stamper and the live change source on the store | `:533`, `:537` | needs them (D3) |
| The `AfterSpark` module tasks: the data migration runner and the module starters | `:540` | no: a fresh database has nothing to migrate, and a test starts no module |
| The HTTP pipeline, the model-hash, security and action checks, `VerifySparkValueObjectKeys` | `:289-483`, `:507-528`, `:548` | no |

- **`--spark-migrate` is the precedent** (`SparkCoreCommands.cs:85-108`). It runs the schema, the views and the data
  migrations without serving HTTP, from a built service provider.
- **RavenDB's store factory reads `IHostEnvironment`** (`SparkRavenDbExtensions.cs:57`). The test database replaces the
  `IDocumentStore`, so the factory should not run there. S1 checks that, and the rest of `AddSpark`'s needs without a
  host.
- **A referenced app's `App_Data` reaches its test project's output.** CodeCoverage.Tests' and Mercator.Tests' `bin`
  folders hold `App_Data/Model`, and neither test project names it. How it gets there, and from a package, is S2.

### 2.3 How a test project picks its database today

- **The packages write the choice.** Each provider package's targets write
  `[assembly: SparkTestDatabase(typeof(…))]` (`Targets/spark-testing-*.targets`).
- **`SparkTestDatabases.Select` takes it** (`SparkTestDatabases.cs:39-60`):
  - no attribute throws;
  - `SPARK_TEST_DATABASE` picks the one of that name;
  - a single attribute is taken;
  - several attributes throw.

  There is never a default.
- **In-repo projects import the targets by hand.** They take the packages as `ProjectReference`s, which do not apply a
  package's targets. So each csproj imports the targets, and adds InMemory's attribute, itself
  (`DemoApp.Tests.csproj:42-56`, `CodeCoverage.Tests.csproj:78-87`).
- **Who references what:**
  - Spark.Tests references all four;
  - seven app test projects reference RavenDB and PostgreSQL, most with InMemory too;
  - Fleet and HR reference RavenDB only.
- **CI:**
  - `test.yml` sets `SPARK_TEST_DATABASE` (RavenDB by default). On a database leg it also sets
    `SPARK_TEST_FILTER=SparkDatabase=Any`, which `tools/test-shard.mjs` adds to the run's filter.
  - `ProviderNeutralTraitTests` (`:30-40`) requires the trait on the neutral bases and forbids it on `RavenTestDriver`
    classes.
- **An app, by comparison,** names its store in one line of `Program.cs` and references the provider's package. A test
  host overrides that line with `SparkStoreOverride` (an `AsyncLocal`). The app's own `Use…()` then calls `Claims` and
  registers nothing (`SparkStoreOverride.cs:25`, `SparkMiddleware.cs:217`).

### 2.4 Who uses what (master `25e6b73ae`)

| Project | Today | Notes |
|---|---|---|
| MintPlayer.Spark.Tests | `RavenSparkTestDriver` 169 files, `RavenSparkSharedTestDriver` 69, `RavenSparkSharedDatabase` 7, `MessagingRavenTestDriver` 15; `SparkTestDriver` 26, `SparkSharedTestDriver` 1; `new SparkEndpointFactory<` in 85 files | About 35–45 classes test RavenDB itself: messaging, subscriptions, index definitions, search, Files, History, ETL, migrations. 47 `RavenSparkTestDriver` files have no `using Raven.`, which only hints at a portable class: the driver's `Store` is a RavenDB store |
| CodeCoverage.Tests | `CoverageRavenTest : RavenTestDriver`, 141 classes, 1,329 tests; `CoverageAppTest`, 2 classes, 171 tests, the app booted per test | 14 classes (61 tests) test RavenDB itself, and 6 classes split (apps PRD D16). Five web-host fixtures share a host per collection on `CoverageRavenTest`. 52 files build their own container, 44 through `AddCoverageSession` or `AddCoverageStorage`. None seeds from JSON |
| Mercator.Tests, MintPlayer.Tests | `SparkTestDriver`, the app's `Program` booted per test (`MercatorAppTest.cs:24`, `MintPlayerAppTest.cs:20`) | |
| QnA, SparkId, DemoApp | `SparkTestDriver` with `SparkAppRouteHost` | 1–2 classes: route snapshots |
| SeoTester.Tests | `SeoTesterHostFixture : SparkTestDriver`, a shared host (`SeoTesterHost.cs:209`) | |
| Fleet, HR | `RavenSparkTestDriver`, 3 classes each | stay (#756 D10) |
| The template | `PersonTests : SparkTestDriver`, with `SparkEndpointFactory` and a model written in the test | |
| E2E | one `SparkAppTestHost` per app per collection, about 11 per run | Tests keep apart by unique names, with no reset. The `SparkAppDescriptor.Store` line names the app's store: SqlDemo and Readings on PostgreSQL, the others on RavenDB |
| Client, Cli, Gs1, Webhooks, Migration tests | no store | |

### 2.5 Cost

- **RavenDB:** a create/delete cycle costs 96–204 ms of server CPU (the old driver's remarks). Deleting a database with
  an index took 21.8 s under CPU starvation, which `RavenDatabaseDeletion` handles (`RavenSparkTestDriver` remarks).
- **SQL Server and PostgreSQL:** creating and migrating a database costs 0.77–1 s per case on SQL Server and 0.65–1 s on
  PostgreSQL. That includes the host start and the drop, with small models (relational PRD, around line 383). The first
  case pays the server's warm-up: 17 s and 4–5 s.
- **CodeCoverage's app per test:** about 2.9 s on CI's PostgreSQL (run 47632503500). Its 171 tests took 8 min 15 s, and
  the job, at 14.5 min, was the slowest of the run.
- **Templates:**
  - PostgreSQL can clone a migrated template (`CREATE DATABASE … TEMPLATE`). The relational PRD named it (around line
    366) and found create-and-migrate cheap enough, with small models.
  - SQL Server has no `CREATE DATABASE … TEMPLATE`. A `RESTORE` of a backup does the same at 0.44 s on LocalDB, against
    3.2 s to create an 80-table schema (D14).

## 3. Design (decided by the owner in grilling round 1, 2026-12-06, unless marked)

- **D1. The target** is §1's: the owner's principle and its six rules.
- **D2. The two layers, composed** (round 1 Q1: C, which is O1 (a) in the shape asked).
  - **The provider layer:** the provider package's `ISparkTestDatabaseProvider` supplies the database and its store.
    - RavenDB's is built on `RavenTestDriver`'s embedded server, started once per process (`SparkEmbeddedServer`).
    - The relational ones connect to the developer's own server (D10) and create a database on it.
  - **The Spark layer:** `SparkTestDriver<TContext>` replaces the thin `SparkTestDriver`, with no backward
    compatibility (owner). It holds that database as a part, and has no host. Its members:
    - `Database`: created lazily, as the old driver did (D5).
    - `Services`: built per test case, before the first use. It holds `AddSpark` with `UseContext<TContext>` and the
      database's provider, then the database's `ConfigureServices`, then D3's step.
    - `Store` (`ISparkStore`) and `OpenSession()`.
    - `SeedAsync(Func<ISparkSession, Task>)`, which returns once the views have caught up (S5);
      `SeedFromJsonAsync(params string[])`; `WaitForConsistencyAsync()`.
    - Hooks for a project's base class:
      - `protected virtual void ConfigureServices(IServiceCollection)`, for the app's own services, such as
        CodeCoverage's file store and run data;
      - `protected virtual void ConfigureSpark(ISparkBuilder)`, for Spark modules.
    - `protected virtual IEnumerable<EntityTypeFile> Models`, for a test that writes its model in code: the framework's
      tests and the template's sample (D4).
    - The trait `SparkDatabase=Any`, as now.
  - **A shared twin:** `SparkSharedDatabase<TContext>`, a class or collection fixture with the same members (round 1
    Q2: C, D5).
  - **The pinned driver:** `RavenSparkTestDriver<TContext>` is `SparkTestDriver<TContext>` fixed to RavenDB. It exposes
    RavenDB's own API (`IDocumentStore`) to a class that tests RavenDB itself, carries no `SparkDatabase=Any`, and never
    runs on another store (D8).
  - Rejected: one driver per provider by inheritance (`CoverageTest : PostgreSqlSparkTestDriver<…>`), because CI could
    not run the same class on another store; and plain composition with no pinned type, because a RavenDB class would
    have to fish RavenDB's store out of a neutral object.
- **D3. One public step readies a store** (proposed by Claude; round 1 Q5 decided its content: A).
  `SparkStoreStartup.PrepareAsync(IServiceProvider, CancellationToken)`, in `MintPlayer.Spark`.
  - **It runs:**
    - the schema;
    - the views and indexes, with the module registry's assemblies and deployment filter;
    - the expiry stamper and the live change source. They act only when the model or a library uses them, exactly
      as `UseSpark` runs them (Q5).
  - **It does not run:** data migrations, the module starters and hosted services (messaging, cron, Replication), the
    HTTP pipeline, or the startup checks.
  - **`UseSpark` and `--spark-migrate` call it** in place of their internal calls. So a test store is readied by
    production's own code.
  - Why expiry and live are in: the old driver's own lesson was a test store that quietly differed from production's
    (its `PreInitialize` remarks, on RavenDB's stock ids). A misdeclared expiring type or live query now fails while the
    store is readied, as the app fails at startup. A test that writes an expiring document gives it a lifetime longer
    than the test, or RavenDB's expiration sweep may delete it mid-test.
- **D4. The model comes from the app** (proposed by Claude). The driver reads the `App_Data` that the referenced app
  puts in the test output. A framework test gives its model in code (`Models`). S2 checks this on every app, and from a
  package.
- **D5. A database per test case by default; per class or collection by choice** (round 1 Q2: C).
  - `SparkTestDriver<TContext>` creates its database lazily, on the first read (the old driver's rule): a case that
    never reads the store creates none.
  - `SparkSharedDatabase<TContext>` gives one database to a class or a collection. It is for host fixtures and for
    large classes that seed once and only read. A class on it must not depend on test order.
  - **A template database on PostgreSQL only if it pays** (round 1 Q6: A). If S3 measures more than about 1 s per case
    on CI's PostgreSQL for an app's model, the driver builds one migrated template per model, keyed by the model hash,
    and clones it per case. It drops the templates of other hashes, since the server is the developer's own.
  - **Nothing is left on the developer's server** (2026-12-07). A template was dropped only at process exit, which
    VSTest's test host does not live to finish: 288 databases were left on the local server after six hours of this
    pull request's runs, three templates (73, 74 and 27 tables, schema only) per CodeCoverage run, and every database
    of a run that was stopped. Now each test process puts an owner key in its databases' names
    (`spark_t_<owner>_<12 hex>`) and holds it as a session advisory lock on a connection it never closes. The first use
    of a server drops every harness database whose owner's lock is free, since its process is gone, and one named
    before owners existed when no session uses it. `PostgreSqlTestDatabaseSweepTests` pins both outcomes. SQL Server
    does the same since D14 gave it templates: an `sp_getapplock` session lock in `master` is its owner's lock
    (`SqlServerTestDatabaseSweepTests`).
- **D6. The database is the testing package; its build writes the line** (round 1 Q3: A, a required line; refined with
  the owner in S4, 2026-12-06: "I like the use of msbuild targets to minimize the number of custom lines for downstream
  Spark-app developers").
  - **The line:** a test assembly's database is one assembly line,
    `[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]`. `SparkTestDatabases` reads it. The attribute
    is generic and takes one provider: the constraint rejects a type that is no provider, and CS0579 rejects a second
    line.
  - **The package writes it.** Each provider testing package's `build/` targets compile its line
    (`build/SparkTestDatabase.<Store>.cs`) into the test project that references it. A downstream project writes no
    line, and switching stores is switching the package. Two provider packages in one project fail the build with
    CS0579.
  - **Written by hand** only for InMemory (no package of its own) or for a provider of the project's own. Beside a
    provider package, the project then sets `<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>`.
  - **A missing line:** the first test on a neutral driver fails, and the message names the packages first and the
    hand-written line second. There is no environment variable in the product and no default (#536 O16's rule holds).
  - **The template** references its store's package and writes no line. Only an InMemory project gets
    `SparkTestDatabase.cs`, through a source modifier.
  - **Several stores is this repository's need, not an application's** (owner, S4). Spark.Tests and the apps' test
    projects:
    - link `tests/Shared/SparkCiTestDatabaseProvider.cs`, which passes every call on to the provider
      `SPARK_TEST_DATABASE` names;
    - name it in their own `SparkTestDatabase.cs`. A `ProjectReference` applies no package build files, so no package
      line sits beside it.

    The provider:
    - reports the chosen provider's `Name`, not its own;
    - fails without the variable, on an unknown name, and when the project does not reference the named provider's
      package.

    CI's legs, filters and Nx inputs stay as they are.
  - **Changed from #536 O16's (d):** the targets now write one line, not a candidate among several. Nothing in the
    product picks among candidates by a variable. The hand-written InMemory attribute and the in-repo imports are gone.
  - **Rejected with the owner:**
    - a required hand-written line in every project (S4's first build): one line more per downstream project;
    - three framework test projects, one per store: every shared class would be linked into each and compiled three
      times, and the apps' tests would split the same way;
    - the switch in the product: no application needs it.
- **D7. Hosts** (owner: a single host; the host classes are Claude's call, stated in round 1).
  - An integration test starts none.
  - An HTTP test (an endpoint, a route snapshot, an MCP tool, a web-host fixture) keeps its host class, constructed on
    the driver's `Database`:
    - `SparkEndpointFactory` for a Spark host;
    - `SparkAppRouteHost` for the app's `Program`.

    A host needs its own container, so it cannot share the driver's. Two containers on one database already work: the
    relational migrator applies only the differences.
  - That host is shared per collection wherever tests can share data.
  - E2E stays as it is: one host per app and collection.
- **D8. The classes that test RavenDB itself stay on RavenDB.** They move to the pinned `RavenSparkTestDriver<TContext>`
  (D2), or stay on `RavenSparkSharedTestDriver` and `MessagingRavenTestDriver`. `ProviderNeutralTraitTests` keeps its
  rule. From now on a new test goes on the neutral driver unless it tests RavenDB itself.
- **D9. Everything in one pull request** (round 1 Q7, owner: "All changes in a single pull-request"):
  - the core's step;
  - the drivers;
  - every app's test project and the template;
  - every Spark.Tests class that tests no RavenDB feature. S6 sorts Spark.Tests' 260 RavenDB-driver files first, as
    #756 sorted CodeCoverage's.
- **D10. A relational server is the developer's** (owner; round 1 Q4: C).
  - **On CI:** a workflow starts its own SQL Server, PostgreSQL or MariaDB and names it in `SPARK_TEST_SQLSERVER` or
    `SPARK_TEST_POSTGRESQL`, as Spark's own workflow already does (`test.yml:84-112`). On CI, recognised by `CI` or
    `TF_BUILD`, a missing variable fails the first test with a message saying to start a server in the workflow.
  - **Locally:** the zero-setup fallbacks stay: an embedded PostgreSQL, and LocalDB or then Testcontainers for SQL
    Server.
  - MariaDB gets its test package with its provider (relational O6).
- **D11. CI shards the database legs** (round 1 Q8: A).
  - **The weights:** the SQL Server and PostgreSQL legs are split by `tools/test-shard.mjs`, with class weights measured
    from a real run's trx files after the classes have moved.
  - **The limit:** each new shard joins or replaces an existing job, so the run stays at 20 concurrent jobs or fewer.
  - **The cost:** each shard pays its own setup, so no finer split than the weights justify.
  - **How (M8, 2026-12-07):** SQL Server in two jobs, PostgreSQL in four (Spark.Tests and CodeCoverage.Tests two shards
    each), paid for by Spark.Tests' fourth RavenDB shard, SeoTester's second, and joining the library and app suites'
    jobs and the integration slices'. A job may run a sharded suite beside whole ones: `SPARK_TEST_SHARD_PROJECTS`
    (the matrix's `shardProjects`) names the suites `tools/test-shard.mjs` shards. The evidence: the first run's
    timeouts (plan §5, 2026-12-07).
- **D12. CodeCoverage becomes relational-ready in this pull request** (owner, 2026-12-06: "Fix it in this PR", asked
  once CodeCoverage's moved classes ran on PostgreSQL). The run (batches 1–4 of M6, 2026-12-06) failed about 394 tests,
  and they come down to the causes below. Each cause is fixed where it lives: in the framework when the framework was
  wrong, in the app when the app was.
  - **The framework named some collections unlike RavenDB** (the largest cause, with the next one). `SparkCollectionNames`
    had a pluralizer of its own. RavenDB's inflector, dumped by reflection from `Raven.Client.Documents.Conventions.Inflector`
    (client 7.2.7), differs on 27 of the repository's class names: `FormatRuns` → `FormatRuns` (Spark said `FormatRunses`),
    and likewise `CommitGraphMetrics`, `BackportRegenerations`, `Settings`, `Child`, `Index` and `Datum`. Ids written by
    RavenDB's names were refused as "not an id of collection" (FormatRunses 24, CommitGraphMetricses 15,
    BackportRegenerationses 1). The pluralizer is now RavenDB's rules, and `SparkCollectionNamesTests` compares it with
    `DocumentConventions.DefaultGetCollectionName` per name. No table of SqlDemo's or Readings' migrations changes name
    (their 12 tables were checked).
  - **Ids outside their collection** (Builds 142, DependencyUpdateRunDatas 59, BuildTreeSummaries 3). Builds, file
    coverages, tree summaries and commit assemblies nested under the commit's id (`Commits/github/1/{sha}/builds/7-1`), the
    run data used the singular `DependencyUpdateRunData/`, and the package records `PackageReleases/`. Each now carries its
    collection in front of the old id (`Builds/Commits/github/1/{sha}/builds/7-1`), as SeoTester's page results did in
    #756 M9. `M_202612062100_OwnedIdsUnderTheirCollection` moves coverage.mintplayer.com's documents in the four phases of
    `M_202609210900_ForgeQualifiedDocumentIds`, which re-keyed the same collections on a restored production copy (228,059
    documents: put about 80 s, delete about 20 s). It rewrites the references (`LatestBuildId`, `BuildId`,
    `Origin.FromBuildId`, an assembly's builds) and the open messages' build ids, and copies each build's attachments,
    its uploaded reports and file lists. The prefix reads and the two delete recipients read each collection under its
    own prefix and type. A test that read the queue with `LoadStartingWithAsync<object>` now reads `SparkMessage`s: a
    relational load needs a stored type ("System.Object is not a stored type", 10), where a stream of `object` sweeps
    every table.
  - **A value object's persistent object loaded a document** (ForgeCheck, 27). `RowSecurity.LoadBaseDocumentsAsync` asked
    the store for a `[ValueObject]` type, which has no document of its own: RavenDB answered nothing, and a relational
    store, which has no table for it, refused. It now asks only for types with documents, by the rule `SparkStoredTypes`
    already applies.
  - **The relational session ran no in-memory query** (2). An action's empty sequence (`Enumerable.Empty<T>().AsQueryable()`)
    went to EF, which refused it. RavenDB's session runs such a query in memory, and now the relational one does too.
  - **An empty string as a reference** (`ApiToken.CreatedByUserId`, 22). A relational store keeps a reference as a foreign
    key, and `""` refers to no row. The field is now null when no user is known.
  - **The tests' own RavenDB habits:** `Repositories_Overview` queried as RavenDB's native index (79; now the view, as
    the app reads names), tokens referring to accounts and repositories never seeded, mixed-case fixture ids (D15 of the
    apps PRD), a dangling reference (RavenDB only now), a `DateTimeOffset`'s offset (PostgreSQL keeps the instant only,
    `guide-relational-stores.md`), and a driver store without messaging's tables (`Program` adds them through
    `AddMessaging()`).
  - **A view row that holds its source's reference list** (`ApiTokens_Overview`, 5, found by PR #779's first run).
    `RepositoryIds = token.RepositoryIds` is a join table (D26 of #536), which EF cannot write as a column. EF therefore
    evaluated the whole projection on the client, and the view selected the token's columns and two unnamed subqueries
    under their own names ("column a.AccountLogin does not exist"). `RelationalViewTests.A_view_reads_several_values_through_one_reference`
    reproduced it; two loads alone did not. Such a member is now no column of the view (`SparkViewJoin`), and the session
    fills it from the join table by the row's id, as it fills an entity's list. A query that filters on it is refused by
    name. The guide's views section has the rule.
- **D13. A large port runs once and is fixed by cause** (owner, 2026-12-06: "just run the tests, fix all failing tests at
  once, and commit + push and let the github-actions run the tests"). M6 first ran its classes batch by batch on each store
  locally. From D12 on, the failures were collected once, fixed by cause, and pushed; CI's legs are the test run.
- **D14. SQL Server gets D5's templates too, as a backup it restores** (Claude, 2026-12-07, from CI's second run,
  47720698315).
  - **Why:** both SQL Server jobs ran into their 20-minute step timeout. Every neutral case created and migrated its own
    database, about 1 s each on CI, against 0.25 s on PostgreSQL's templates.
  - **Measured on LocalDB** with an 80-table schema:
    - creating the database and its schema: 3.2 s per case;
    - a `RESTORE` of a backup of it: 0.44 s, and four side by side 177 ms each;
    - `DBCC CLONEDATABASE`: 1.3 s, and it first needs `AUTO_CLOSE OFF` on LocalDB.
  - **How:** `SqlServerSchemaTemplates` builds one schema per model and process, keyed by the hash of its create script,
    backs it up `COPY_ONLY` beside its files, and restores every later database of that model from it.
  - **Builds side by side** (run 3, 47726688819). A process-wide gate held across a build made every class's first
    case wait for the others' builds, and Spark.Tests has a model per class or so. On LocalDB two classes ran in turn:
    137 s, with their cases adding up to 104 s. A model's build is now one task its cases share. PostgreSQL keeps its
    gate, because a clone needs the template to have no other session. A SQL Server restore only reads its backup.
  - **The drop kills the sessions first** (run 3). `SET SINGLE_USER WITH ROLLBACK IMMEDIATE` takes 3 s when a sleeping
    session is in the database: 3,031 ms in 4 of 4 on LocalDB, and 16 ms with the sessions killed first. EF Core's
    pooled connection is such a session: EF Core 11 names its application in the connection string, so the
    `ClearPool` before the drop clears another pool. That was 3 s of every case: a median of 3,030 ms to dispose a
    database, against 107 ms on PostgreSQL. With the builds above, it kept both SQL Server jobs past their bound.
    The drop now kills the database's sessions, then sets `SINGLE_USER`, which catches a session that came in after
    the kills or a server where `KILL` is not permitted, and drops the database.
  - **A login can still come in before the `DROP`** (run 6, 47779108244: 2 of about 2,500 drops). `SINGLE_USER`, set from
    `master`, leaves the database's one session free, and a login that waited for the `ALTER` is admitted before the
    `DROP` ("currently in use", 3702). The drop then runs again, killing it, five times at most. Each time it reads the
    database's sessions, and a drop that still fails names them. Who logged in is not known yet (plan §5).
  - **Cleanup:** as on PostgreSQL. The template database stays beside its backup and is the record of the file. Listing
    the data folder is no option: LocalDB's is the developer's home folder, and `sys.dm_os_enumerate_filesystem` timed
    out on it after 30 s. The sweep drops a dead owner's databases and deletes the backup beside each, through
    `xp_delete_file`, which deletes backups only. SQL Server on Linux has no system extended procedures; its usual
    server is a container, whose files go with it.
- **D15. Replication's apply reads the row before its pending write-backs, and saves it checked** (Claude, 2026-12-07; a
  defect of #766 D17 that CI's PostgreSQL leg found, fixed here per D9).
  - **The defect:** `ReplicationApply` read the row's pending write-backs, then loaded the row and saved the owner's
    values over it, unchecked. A consumer's edit commits its row and its write-back together. One committed between the
    two reads was neither pending nor kept: a late or repeated owner change overwrote it (A4, run 47720698315).
  - **The fix:** the row first, its write-backs after it, and the save under optimistic concurrency. An edit committed
    before the row was read is among the write-backs; one committed after it fails the save, and the apply reads both
    again, three times at most. Past that the owner retries, as for any passing failure.
  - **The proof:** A7 commits the edit at the worst moment, from a decorator of `IOpenMessages` on the consumer. Without
    the fix it was red on both store pairs: the copy held the edit for one sample and the owner's value 0.1 s later.
- **D16. Stores with the same model share one EF model** (Claude, 2026-12-13; the owner: "20 minutes is too long").
  - **Why:** CodeCoverage's two PostgreSQL jobs ran into their 20-minute step timeout on a run without the Nx cache (run
    49061560670). Nothing hung: one job was stopped at 16 minutes of tests, and the other passed in 12.9.
  - **The cause:** EF's model cache went by the store's `SparkContextSetup`, and each case has a store of its own. So each
    case built the model of 79 tables again, rendered its views, wrote its create script to find its template, and
    compiled its own queries.
  - **How:** the cache goes by `SparkModelIdentity`: the dialect, the tables with their keys and stored types, the
    attribute ids and the views. A store with `ConfigureModel` hooks shares no model, since hooks can't be compared, and
    one with context options of its own renders its own views. An app has one store, so nothing changes for it. The
    script's hash is kept per EF model (`RelationalSchemaKey`), on SQL Server too.
  - **Measured** on 77 of CodeCoverage's cases (`VersioningControllerTests`, `AutomaticReleaseTests`) on a local
    PostgreSQL, medians per case:

    | Step | Before | After |
    |---|---|---|
    | The store, with its model and views | 770 ms | 99 ms |
    | The template's key | 697 ms | 0 ms |
    | The difference with the template | 88 ms | 0 ms |
    | Waiting for another copy | 0 ms | 492 ms |
    | The copy | 1,437 ms | 1,195 ms |
    | The whole case | 3.98 s | 2.10 s |
    | All 77, by the clock | 235 s | 117 s |

  - **What is left is the copy,** made one at a time (D14). A trial without that gate also worked, with eight copies of
    one template at once, and took 108 s instead of 117 s. The gate stays until the owner decides.

## 4. Per project: what changes

- **`libs/spark`:** D3, and `UseSpark` and `SparkMigrateCommand` call it.
- **`libs/testing`:**
  - D2's drivers;
  - D6's line (built in S4);
  - D10's rule for a missing server on CI;
  - D5's template, if S3 calls for it;
  - `SparkEndpointFactory` and `SparkAppRouteHost` on the driver's `Database`;
  - the READMEs.
- **MintPlayer.Spark.Tests:**
  - the 26 `SparkTestDriver` classes move onto D2;
  - of the 260 RavenDB-driver files, every class that tests no RavenDB feature moves (D9, after S6);
  - the rest go onto the pinned driver or stay on the shared and messaging RavenDB drivers (D8).
- **CodeCoverage.Tests:**
  - the 141 classes, per apps PRD D16: about 125 move, 6 split and 14 stay;
  - `CoverageAppTest` and the adapters (`AddCoverageSession`, `AddCoverageStorage`) are deleted;
  - the five web-host fixtures move onto a shared neutral database.
- **Mercator.Tests and MintPlayer.Tests:** the app boot per test goes. The classes seed and assert.
- **QnA, SparkId and DemoApp:** the route snapshots keep `SparkAppRouteHost`, since they test the app's composition. They
  run on the driver's database.
- **SeoTester.Tests:** its shared host moves onto the shared twin.
- **Fleet and HR:** onto the pinned RavenDB driver (#756 D10).
- **The template:** `PersonTests` seeds and asserts, with the model from the app. The store's testing package writes
  D6's line; only an InMemory project gets `SparkTestDatabase.cs` (built in S4).
- **CI:** D11.
- **Docs:**
  - `libs/testing`'s READMEs and `AGENTS.md`;
  - `guide-relational-stores.md`: Testing (around line 172) and "Porting a RavenDB app" (around line 197);
  - `guide-authorization.md` (around line 575);
  - CLAUDE.md: the lines on test databases, the neutral harness and CI's layout.

## 5. Risks

- **`AddSpark` has only ever run inside a host.** It may ask for more host services than `IHostEnvironment` and
  `IConfiguration` (S1).
- **D3 is new public API in the core.**
- **The cost per test case with an app's model is unmeasured** on the relational stores (S3).
- **Two referenced apps' `App_Data` may collide** in one test output (S2).
- **Ported tests meet #756 D15:** ids compared ignoring case, and natural ids under their collection (apps PRD D16's
  risks).
- **A test that relies on a stale index's window cannot be neutral.** It stays on RavenDB.
- **RavenDB's teardown under load** is solved by `RavenDatabaseDeletion`. The new driver keeps it on RavenDB.
- **RavenDB habits stay hidden until CI's other legs run** (D2). Once the database is no longer in a class's base type,
  a class can lean on RavenDB behaviour, such as an id's case or a stale index, without showing it. It passes on RavenDB
  and fails only on CI's PostgreSQL or SQL Server leg, which is what those legs are for.
- **A shared database invites order dependence** (D5): one test can leave data another passes on by accident.
- **CI is recognised by environment variables** (D10), a heuristic. A CI system that sets neither `CI` nor `TF_BUILD`
  takes the local fallback: slower and unpinned, but working.
- **The size of D9:** Spark.Tests' portable classes are uncounted until S6. Each one that moves also runs on CI's SQL
  Server and PostgreSQL legs (D11).

## 6. Spikes, milestones, log

They are in [`store_neutral_test_driver_plan.md`](store_neutral_test_driver_plan.md).

## 7. Open questions for the owner

None open. Grilling round 1 (owner, 2026-12-06) decided each, as below. The plan's §3 has the questions as they were
asked.

- ~~**O1. The driver's shape.**~~ **Decided: (a), a generic driver with no host, in a composed shape** (D2). The
  principle the owner gave settled (a): the provider holds the store and the driver adds the rest. Round 1's Q1 then
  chose composition with a pinned RavenDB driver (C) over:
  - (A) one driver per provider by inheritance;
  - (B) composition with no pinned type.

  The options for O1 itself were (b), the same API around a `SparkEndpointFactory`, and (c), a base class per app.
- ~~**O2. The one line.**~~ **Decided: (a), a required assembly line** (D6). Since S4 the testing package's build
  writes it, and this repository's suites name a switching provider of their own. The options were:
  - (b) today's rule, tidied: the package decides, and with several the variable picks;
  - (c) a line in the project's test base class.
- ~~**O3. The expiry stamper and the live change source.**~~ **Decided: (a), in, as `UseSpark` runs them** (D3). The
  option was (b), out, or out with an opt-in per class.
- ~~**O4. A template database on PostgreSQL.**~~ **Decided: (a), only if S3 measures more than about 1 s per case for an
  app's model on CI's PostgreSQL** (D5). The options were (b) always and (c) never.
- ~~**O5. The pull request's scope.**~~ **Decided: everything in one pull request** (D9), including every Spark.Tests
  class that tests no RavenDB feature. Claude had recommended leaving those to a separate issue.
- ~~**O6. CI.**~~ **Decided: (a), shard the database legs by measured weights within 20 jobs** (D11). The options were
  (b), one job per leg, and (c), only part of the neutral classes on SQL Server and PostgreSQL.
- **Asked in round 1 as well:**
  - **Data isolation** (Q2): a database per test case by default, and per class or collection by choice (D5). The
    options were per test only, and per class only.
  - **A relational test without a configured server** (Q4): the variable is required on CI, and the fallbacks stay
    locally (D10). The options were a connection string or nothing, and the fallbacks everywhere.

## 8. Out of scope

- The E2E project's hosting, beyond running on the driver's databases where it already shares a host.
- Moving HR and Fleet off RavenDB (#756 D10).
- A new database provider.

## 9. Spike results

### S1: a store with no host (2026-12-06): it works on all four stores

**D3's step is built, not just spiked.** `SparkStoreStartup.PrepareAsync(IServiceProvider, CancellationToken)` is public
in `libs/spark/MintPlayer.Spark/SparkStoreStartup.cs`. It runs, in this order:
1. the schema, and the store readiness the background services wait on;
2. the views;
3. document expiration;
4. live updates.

`UseSpark` calls it where the schema step was (`SparkMiddleware.cs`). `--spark-migrate` calls it with the schema always
applied, through an internal overload, because that command exists to apply the schema where the app runs with
`ApplyMigrations=false`.

**Order change in `UseSpark`:** expiration and live updates now run before the model-hash, security and menu checks
instead of after them. Neither reads anything those checks produce: expiration reads the model and the frozen index
catalog, live updates the queries and the options (`ExpirationStartup.cs`, `LiveStartup.cs`). Only the order of two error
messages can change, when the model is wrong in two ways at once.

**The test:** `tests/MintPlayer.Spark.Tests/Storage/HostFreeStoreTests.cs` (red first: `CS0103`, no
`SparkStoreStartup`). It builds a plain `ServiceCollection` and adds:
- `AddSpark`, with the test database's provider and a context;
- one stored type;
- a map-reduce `SparkView`.

Then it calls `PrepareAsync`, stores three documents, waits with `WaitForConsistencyAsync`, loads one and queries the
view. It passed on each store with `SPARK_TEST_DATABASE`. Wall time of the single-test run, process start included:

| Store | Run |
|---|---|
| RavenDB, embedded server | 21 s, mostly the server's start |
| InMemory | 0.6 s |
| SQL Server, LocalDB | 6 s |
| PostgreSQL, local server | 4 s |

These are not per-case costs; S3 measures those.

**What `AddSpark` asks of a host:**
- **`IHostEnvironment`: required.** `ModelSource` takes it for the content root, where `App_Data/Model` is
  (`ModelSource.cs:21`). The driver supplies one whose content root is the test output (D4), or a temporary folder for a
  model in code.
- **Logging: required.** Expiration's step takes an `ILoggerFactory`.
- **`IConfiguration`:** the test registered an empty one; whether `AddSpark(Action)` needs it was not isolated. The driver
  registers one anyway, so a class can give its options.
- **Data Protection: not needed.** Only `UseSpark`'s key-ring check reads it, and that stays in `UseSpark`.

**RavenDB's store factory stays unused.** The RavenDB test database removes the app's `IDocumentStore` and registers its
own (`RavenSparkTestDatabase.cs:67-68`). The relational test database registers a `ModelMigrator` that creates the
tables from the model (`RelationalSparkTestDatabase.cs:42`), and the schema step applies it.

**A view nested in a test class is armed by hand** before the step freezes the catalog (`IIndexCatalog.RegisterIndex`),
as `SparkEndpointFactory`'s `configureIndexCatalog` does. The driver's `Models`/view hook in M2 needs the same order.

**Fallout:** `SparkMigrationCommandsTests` built its provider without an `IHostEnvironment`. The command now reads the
model, so the provider gets one with an empty content root; a real app always has one
(`app.RunSparkCommandIfRequestedAsync(args)` runs after `Build()`).

### S2: the model source (2026-12-06): the Web SDK copies it; two apps mix silently

**How an app's model reaches its test output:**
- **The Web SDK, not Spark.** A `Microsoft.NET.Sdk.Web` project makes every `**\*.json` Content with
  `CopyToOutputDirectory="PreserveNewest"` (`Sdk.StaticWebAssets.StaticAssets.ProjectSystem.props:37`, SDK 11.0.100).
  Such content flows through a `ProjectReference` into the referencing project's output. That is why CodeCoverage.Tests,
  Mercator.Tests and the other app test projects hold `App_Data` in `bin`, though no csproj names it.
- **A library's `App_Data` does not travel that way.** Its layers are compiled into the dll as `[assembly: SparkLayer]`,
  and the library-layer targets remove them from Content (`MintPlayer.Spark.SourceGenerators.targets:53-57`, against
  `NETSDK1152` at publish). Only the application's own files reach a test output, which is what D4 wants: the libraries'
  layers compose from the dlls, the application's from the files.
- **A project made by `spark new`:** its test project references its app by `ProjectReference`
  (`SparkApp.Tests.csproj:46`), and the copy is the Web SDK's, so the packages change nothing. M7 confirms it on a
  generated project.

**Every app test project references one app.** A script listed the web projects each test project references.
`SeoTester.Tests` also references `SeoTester.Fetcher`, which has no `App_Data`. The E2E project references libraries
only, and hosts each app from its own folder.

**Two apps in one test project merge silently.** A scratch build: two web apps, each with
`App_Data/Model/Shared.json` and a file of its own, and a test project referencing both. It built with no warning. The
output held both apps' own files, and `Shared.json` came from the app referenced last. A test of the first app would get
a mixed model, and no error.

**Fix:** a build-time guard in the testing packages' targets (M3). When the content of two referenced projects lands in
`App_Data/Model`, the build fails, names both projects, and says to give each app its own test project. That is already
how every app here is tested, so D4 stands as decided. Rejected:
- a folder per app in the output, which the driver would have to find by assembly;
- embedding the app's own model in its dll as libraries do, which changes production to serve a case nobody has.

**Known gap, no consumer:** an app can move its folder with `<SparkAppDataDir>`, and the build stamps the value into the
app's assembly. `SparkAppData` reads it from the entry assembly, which in a test run is the test host, so a test would
look in `App_Data`. No app here moves it. M2 reads the value from `TContext`'s assembly if one does.

### S3: the cost per test case (2026-12-06): about 2 s on PostgreSQL, so D5's template is built

**How:** a probe class in CodeCoverage.Tests, run locally and not committed. It made six databases in a row for one
provider and timed each step:
- create (`ISparkTestDatabaseProvider.CreateDatabaseAsync`);
- ready: a plain service collection with `AddSpark`, `UseContext<CoverageSparkContext>` and the database, then D3's step,
  on CodeCoverage's real model from the test output (79 tables on PostgreSQL);
- drop.

On PostgreSQL it then kept the first database as a template and timed five `CREATE DATABASE … TEMPLATE` clones and their
drops. Case #0 pays the process's start-up and is left out below.

| Store | Create | Ready | Drop | A case |
|---|---|---|---|---|
| InMemory | 0 ms | 53–72 ms | 0 ms | about 0.06 s |
| RavenDB, embedded server | 40–90 ms | 300–346 ms | 32–36 ms | about 0.4 s |
| PostgreSQL, local server | 0 ms (made at first use) | 1,851–2,253 ms | 157–251 ms | about 2.1–2.5 s |
| PostgreSQL, the same with `synchronous_commit=off` per connection | 0 ms | 1,802–2,214 ms | 153–190 ms | about 2–2.4 s |
| PostgreSQL, a clone of a readied template | 722–1,185 ms | — | 127–209 ms | about 0.9–1.4 s, plus the step's view and expiry part |

First cases: RavenDB's server start 3.7 s; PostgreSQL 15 s on the first run of the day, 4.9 s on the next.

**CI's figure is inferred, not measured.** CI's PostgreSQL runs with `fsync=off`, `synchronous_commit=off` and
`full_page_writes=off` (`test.yml:103-105`). Run 47632503500 uploads no trx files, and its console log gives per project
totals only: CodeCoverage.Tests, 171 tests in 8 m 15 s on the PostgreSQL leg, with classes run in parallel. So no clean
per-case figure exists. The local run with asynchronous commits took as long as the default one, so the time is not
spent waiting on the disk, and CI's settings don't remove it. It is work per case: the database, the diff of 79 tables
and their DDL, the views. Nothing in CI's settings removes that work, so a case on CI is taken to cost well over 1 s.
M8's first CI run with the driver checks it, from the trx files M8 starts uploading for the weights.

**Decision, by D5's rule:** M2 builds the PostgreSQL template. A clone saves about 1 s of a 2 s case, roughly half. What
M2 has to solve:
- **The clone's migrator** must know its schema is already there. `RelationalSparkTestDatabase` keeps the applied
  model in memory, so a fresh instance over a clone would try to create every table again.
- **One template per model hash, per process.** `CREATE DATABASE … TEMPLATE` refuses while another session uses the
  template, and CI runs test assemblies side by side. Clones within a process are serialised, and the template is
  dropped at process end.
- **Only the schema is copied.** D3's step still runs on the clone for the views, expiry and live updates, which are
  cheap and partly in-process.

**SQL Server was not measured with this model.** CodeCoverage.Tests has no SQL Server package, and CI's SQL Server job
does not run it. D5's template was PostgreSQL's only, until CI's second run showed SQL Server's cost with Spark.Tests'
models: D14.

### S4: the one line (2026-12-06): the package writes it, and the variable left the product

**The design changed twice with the owner.**
- D6's first text kept the packages' build targets as candidates, so that `SPARK_TEST_DATABASE` could pick among a
  project's referenced providers on CI. The owner asked why the test project of a Spark app on SQL Server would need
  several providers side by side. It does not: running one assembly on several stores is this repository's need. So
  the variable left the product, and the repository names a provider of its own that switches.
- The first build (`ad8f94ad8`) then made the line a hand-written one in every project and deleted the targets. The
  owner preferred the targets, to keep downstream developers' custom lines to a minimum. So each provider package's
  build writes its single line again (D6 as it stands).

**Built:**
- `SparkTestDatabaseAttribute<TProvider>` (`where TProvider : ISparkTestDatabaseProvider, new()`, one per assembly)
  replaces the non-generic candidate attribute. `SparkTestDatabases.For` reads the line. Without it, the first test on a
  neutral driver throws, naming the packages and then the hand-written line.
- Each provider testing package has `Targets/spark-testing-<store>.targets`, packed as `build/<PackageId>.targets`. It
  compiles `Targets/SparkTestDatabase.<Store>.cs`, packed beside it, into the referencing project, unless
  `ImplicitSparkTestDatabase` is `false`. The package's own `Compile` items leave `Targets\**` out.
- `tests/Shared/SparkCiTestDatabaseProvider.cs` is linked into Spark.Tests and the seven app test projects
  (CodeCoverage, DemoApp, Mercator, MintPlayer, QnA, SeoTester, SparkId). Each names it in its own `SparkTestDatabase.cs`.
  It loads the provider `SPARK_TEST_DATABASE` names by its assembly-qualified name, so a project references only the
  testing packages of the stores it runs on. `tests/Shared/**/*` is already in nx.json's `sharedGlobals`, so a change to
  it reruns every project.
- Removed from the test projects:
  - the hand imports of the old targets, in ten projects;
  - the hand-written InMemory `AssemblyAttribute`, in eight.

  A `ProjectReference` applies no package build files, so the in-repo projects get no package line. Client.Tests and
  E2E.Tests use no neutral driver, so they have no line.
- The template references its store's package and writes no line. `SparkApp.Tests/SparkTestDatabase.cs` holds the
  InMemory line, and a source modifier drops it for every other store.

**Tests, red first:**
- `SparkTestDatabasesTests` (4) and `SparkCiTestDatabaseProviderTests` (8 cases) went red on `CS0234` (no `Shared`
  namespace yet), then 12 of 12 green.
- The missing-line message's test went red on the old text, then green.
- `TemplateContentTests`' store test went red twice: first on the missing file, then on the missing source modifier. It
  went green both times.

**Done-when, on an application's own project.** A scratch test project outside the repository (not committed) had one
`SparkTestDriver` test that asserts `Database.ProviderName`. It imported each package's targets by hand, which is what
NuGet does for a `PackageReference`:

| Packages | `ImplicitSparkTestDatabase` | Own line | Result |
|---|---|---|---|
| `.PostgreSql` | on | none | passed on PostgreSQL |
| `.RavenDB` (only the package switched) | on | none | passed on RavenDB |
| both | on | none | build failed: CS0579, duplicate `SparkTestDatabase<>` attribute |
| `.PostgreSql` | `false` | none | failed: "Test assembly OneLine.Tests names no database. Reference one provider testing package …" |
| `.PostgreSql` | `false` | InMemory | passed on InMemory |

`dotnet pack` of `MintPlayer.Spark.Testing.PostgreSql` (scratch version, not published) put
`build/MintPlayer.Spark.Testing.PostgreSql.targets` and `build/SparkTestDatabase.PostgreSql.cs` in the package, and
the package's own `Compile` items (`dotnet msbuild -getItem:Compile`) do not include the line file.

A scratch project's first build failed in `MintPlayer.AspNetCore.NodeServices`' transitive npm step, which a test project
switches off with `<EnableSpaBuilder>false</EnableSpaBuilder>`. The template's test project already does. Not caused by
S4.

**CI's legs still pick.** DemoApp.Tests' neutral class (`RouteTableSnapshotTests : SparkTestDriver`) ran with
`SPARK_TEST_DATABASE=PostgreSql` and `--filter SparkDatabase=Any`, as CI's PostgreSQL job runs it, and passed (1 of 1),
with the line in its own `SparkTestDatabase.cs`. Its database came through the switching provider.

### S5: seeding that returns once queryable (2026-12-06): targeted, and needed

**The neutral surface already had every piece:**
- the session's `BeforeStore` and `BeforeDelete`, raised inside `SaveChangesAsync` for every entity, whoever put it in the
  session;
- `GetCollectionName`;
- `ISparkStore.WaitForConsistencyAsync(session, collections, bound, …)`. On RavenDB it is a sliced wait on just the
  indexes over those collections (`SparkIndexWait`, `RavenSparkStore.cs:29`). Relational stores and InMemory return at
  once.

A request's own write already uses them this way (`DatabaseAccess.CommitAsync`, `DatabaseAccess.cs:1011-1046`). So no new
session API is needed.

**Built:** `SparkSeeding.SeedAsync(IServiceProvider, Func<ISparkSession, Task>, TimeSpan?, CancellationToken)` in
`MintPlayer.Spark.Testing`. It seeds in a session of its own, records the collections the save writes, and waits on those
alone. If an index is still behind after the bound (default 1 minute, as `WaitForIndexingAsync`), it throws a
`TimeoutException` naming the index. M2's `SeedAsync` on the driver calls it.

**The test:** `HostFreeStoreTests.A_view_reads_the_seed_right_after_SeedAsync` (red first: `CS0103`). It seeds three books
and reads a map-reduce view at once, with no wait of its own. Green on RavenDB, InMemory, SQL Server and PostgreSQL.

**The wait is needed, not vacuous.** With the wait switched off, the same test failed on RavenDB in three runs out of
three: the view returned no rows instead of two. The switch was removed again.

**Difference from today's whole-database wait** (`RavenSparkTestDatabase.WaitForConsistencyAsync`, which
`SparkEndpointFactory.SeedAsync` calls):
- An errored or disabled index is not waited on, as in a request. Its query then fails with RavenDB's own error, instead
  of the wait failing with the index errors (`RavenIndexDeploymentException`).
- An index over a collection the seed did not write is not waited on.

M2 moves `SparkEndpointFactory.SeedAsync` onto `SparkSeeding` too, so both seeds behave alike. The whole-database wait
stays, as `WaitForConsistencyAsync`, for a test that writes through the app and then queries.

### S6: the sort of Spark.Tests (2026-12-06)

The per-class tables are in [`store_neutral_test_driver_S6.md`](store_neutral_test_driver_S6.md), with how they were
made. 252 classes sit on a RavenDB driver, with 1,860 tests: `RavenSparkTestDriver` 169, `RavenSparkSharedTestDriver` 68
and `MessagingRavenTestDriver` 15. The plan's 260 counted `RavenSparkSharedDatabase`'s 7 users apart; they are the
shared driver's classes. A script sorted them by the RavenDB constructs they use, two read-only passes judged each
class, and three verdicts were checked by hand.

| | Classes | Tests |
|---|---|---|
| Move | 145 | 1,198 |
| Split | 25 | 283, about 220 of which move |
| Stay on RavenDB | 76 | 327 |
| Undecided | 6 | 52 |

**About three tests in four move**, some 1,420 of 1,860. This is an estimate: M4 re-reads each class as it moves it.

**What stays (D8):** the tests of index definitions and their field semantics (Corax, `FieldIndexing`, sort companions,
fan-out, multi-map), index deployment and staleness, the generated RQL, RavenDB's request budget of 30 per session,
revisions, subscriptions, the expiration record, time series, compare-exchange, the RavenDB data migrations, documents
in RavenDB's raw legacy shapes, the RavenDB file store, and the RavenDB bindings of the conformance suites.

**What it asks of the design:**
- **The shared host helpers move first.** `AccountTestHost`, the five `Mcp*Host`s and `StoredEtag` take a raw
  `IDocumentStore`, and about 40 classes use them. M4 starts there.
- **The driver's `Services` must hold `ISparkAtomicValues`.** The messaging lease tests and `UserStoreTests`' reservations
  need it. D2's `Services` is the whole provider, so it does.
- **Three gaps in the neutral surface, for M4 to close or to leave a test on RavenDB:**
  - reading a stored expiry (`MessageProcessorTests`, `McpPlanTests` read `@expires` through RavenDB's metadata);
  - a row's etag (`StoredEtag`, `QueryExecutorRowShapeTests` read change vectors);
  - a session decorator for the race and tracking helpers (`RefusedWriteEvictionTests`, `ConcurrentWriteRaceTests`,
    `Issue467UpdateDeletedRowTests`).
- **A fixture index becomes a `SparkView`** wherever a class only uses it to query. That needs the driver to deploy its
  views, which D3's step does.

**Undecided, with the lean:** `SparkIdConformanceTests` (split by file), `PagingPushdownParityTests`,
`ScopedContextPropertyTests` and `DistinctValueOrderingTests` (move), `SparkCronSchedulerTests` and
`LeaderHandoverSpikeTests` (move if the lease code uses only `ISparkAtomicValues`), `MessageSubscriptionWorkerE2ETests`
(stays), `SparkSearchTests` and `RowFilterPushdownTests` (split). M4 settles each by reading it.
