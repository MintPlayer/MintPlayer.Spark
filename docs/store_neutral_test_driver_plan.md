# A store-neutral test driver: plan

Issue [#777](https://github.com/MintPlayer/MintPlayer.Spark/issues/777). Branch `feat/777-store-neutral-test-driver`. The
findings, design and open questions are in [`store_neutral_test_driver_PRD.md`](store_neutral_test_driver_PRD.md).

## 1. Status (2026-12-06)

**Investigated; nothing built yet.** The PRD records:
- the old driver and where its parts went (§2.1);
- how a store becomes ready (§2.2);
- how a test project picks its database (§2.3);
- who uses which base (§2.4);
- the cost per test case (§2.5).

Open: O1–O6 (PRD §7). The grilling's first question, O1, was asked on 2026-12-06 and awaits the owner.

**Resume here:**
- **Branch:** `feat/777-store-neutral-test-driver`, from master `25e6b73ae`, which holds #756 (PR #773). Rebase it when
  master moves on; never merge master into it.
- **Next:** the owner's answers to O1–O6, then spikes S1–S5, then M1.
- **Running one class locally** (no sweeps: CI is the sweep):
  - `SPARK_TEST_DATABASE` set to `RavenDB`, `InMemory`, `SqlServer` or `PostgreSql`;
  - `RAVENDB_LICENSE='C:\Repos\MintPlayer.Spark\.secrets\raven-license.log'`;
  - `SPARK_TEST_SQLSERVER='Server=(localdb)\MSSQLLocalDB;Integrated Security=true;TrustServerCertificate=true'`;
  - `SPARK_TEST_POSTGRESQL='Host=localhost;Port=5432;Username=postgres'`.

## 2. Spikes

Each spike ends with an entry in PRD §9, with evidence: numbers, file:line, a red→green test.

| # | Question | Done when | Status |
|---|---|---|---|
| **S1** | **A store with no host.** Does `AddSpark` with a provider and `UseContext<T>`, plus D3's step (made public in the spike), give a working `ISparkStore` from a plain `ServiceCollection` on all four stores? Which host services does it ask for (`IHostEnvironment`, `IConfiguration`, Data Protection, logging)? Does RavenDB's store factory stay unused when the test database replaces the `IDocumentStore`? | A conformance test stores a document, queries a view and reads it back on all four stores, with no host. The list of what `AddSpark` needs without one. | open |
| **S2** | **The model source** (D4). How does a referenced app's `App_Data` reach its test project's output: the Web SDK's content items, or something else? Does it also reach a project made by `spark new`, which consumes the packages? What happens when a test project references two Spark apps? | Each app's test output holds its own model, and so does a project made from the template. The behaviour with two apps is known, with a fix if they collide. | open |
| **S3** | **The cost per test case** (D5, O4). Time creating, readying and dropping a database with CodeCoverage's model: on PostgreSQL, locally and from a CI run's log, and on SQL Server, locally. Compare a PostgreSQL clone of a migrated template. | Numbers for each step. O4 is decided by its rule: a template if a case costs more than about 1 s. | open |
| **S4** | **The one line** (D6, O2). Build O2's chosen form on DemoApp.Tests. | Switching DemoApp.Tests from RavenDB to PostgreSQL is one line and a package. CI's variable still picks another referenced provider. A project with a package but no line fails with a message that names the fix. | open, waits for O2 |
| **S5** | **Seeding that returns once queryable.** On RavenDB the old `SeedAsync` asked the server to hold the save until the indexes it touched caught up (`WaitForIndexesAfterSaveChanges`), with no poll over the whole database. Can `ISparkSession` offer that per save, or does the neutral `SeedAsync` call `WaitForConsistencyAsync` afterwards? Relational stores and InMemory are consistent at commit. | A test queries a view right after `SeedAsync` and passes on all four stores, with no wait of its own. The RavenDB wait is targeted or measured. | open |

**Gates:**
- S1 gates M1 and M2.
- S2 and S5 gate M2.
- S3 gates M2's rule for a database per case, and M8.
- S4 gates M3.

## 3. Grilling rounds

### Round 1: the owner (2026-12-06, started)

- **Q1 = O1, the driver's shape.** Asked with options A (a generic driver with no host), B (around `SparkEndpointFactory`)
  and C (a base class per app); Claude recommends A. Before answering, the owner split #777 out of #773. Open.

## 4. Milestones

Every milestone keeps every store's tests green at each commit. "Tests" means the classes the change touches, run once
at the end of the milestone.

- **M0. Owner decisions:** O1–O6 (PRD §7).
- **M1. The framework:** D3's public `SparkStoreStartup.PrepareAsync`. `UseSpark` and `SparkMigrateCommand` call it. A
  test shows that a store readied by it holds the same schema and views as one readied by `UseSpark`, on all four
  stores.
- **M2. The driver:** `SparkTestDriver<TContext>` and `SparkSharedDatabase<TContext>` (D2, D4, D5). A conformance class
  runs on all four stores:
  - seed, then query a view;
  - JSON fixtures;
  - a case that never reads the store creates no database;
  - dispose drops the database.
- **M3. The one line** (D6, O2), with its handling in `Directory.Build.targets` and the template's csproj.
- **M4. The framework's tests:**
  - Spark.Tests' 26 `SparkTestDriver` classes move onto the driver;
  - `SparkEndpointFactory` and `SparkAppRouteHost` run on the driver's database;
  - under O5 (b), also the `RavenSparkTestDriver` classes that test no RavenDB feature.
- **M5. The small apps:**
  - DemoApp, QnA and SparkId keep their route snapshots, on the driver's database;
  - MintPlayer and Mercator drop the app boot per test;
  - SeoTester's shared host moves onto the shared twin.
- **M6. CodeCoverage**, following apps plan M10a–f and its lists of classes that stay and split:
  - the harnesses on `ISparkStore`;
  - the five web-host fixtures on a shared neutral database;
  - the classes, folder by folder;
  - `CoverageAppTest`, `AddCoverageSession` and `AddCoverageStorage` deleted.
- **M7. The template:** `PersonTests` seeds and asserts, and `spark new` works for each `--Store`.
- **M8. CI:** class weights into `tools/test-shard-weights.json`, and the PostgreSQL job laid out within 20 jobs (O6).
- **M9. Docs and close-out:**
  - `libs/testing`'s READMEs and `AGENTS.md`;
  - `guide-relational-stores.md` and `guide-authorization.md`;
  - CLAUDE.md;
  - the issue closes with the pull request.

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
