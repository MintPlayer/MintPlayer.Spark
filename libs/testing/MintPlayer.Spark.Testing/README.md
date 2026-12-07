# MintPlayer.Spark.Testing

Test-utilities library for writing automated tests against Spark apps. It provides a provider-neutral test driver, an in-memory Spark host factory, antiforgery-aware HTTP helpers and Verify snapshot defaults. The database comes from a provider package (#536 D35):

| Package | Database | Server |
|---|---|---|
| `MintPlayer.Spark.Testing` | InMemory | none (references no database client) |
| `MintPlayer.Spark.Testing.RavenDB` | RavenDB | embedded (`RavenDB.TestDriver`), needs a licence; also the RavenDB-specific drivers, JSON fixtures and index helpers below |
| `MintPlayer.Spark.Testing.SqlServer` | SQL Server | `SPARK_TEST_SQLSERVER` (a connection string without a database), else LocalDB on Windows, else a Testcontainers container |
| `MintPlayer.Spark.Testing.PostgreSql` | PostgreSQL | `SPARK_TEST_POSTGRESQL`, else an embedded server (MysticMind.PostgresEmbed), the named instance `spark-tests`, which keeps running and which later runs attach to |

The provider package a test project references names its database: its build adds this line to the test assembly, so the project writes none of its own, and switching databases is switching the package.

```csharp
[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]
```

Write the line yourself in two cases:
- **InMemory** (`InMemorySparkTestDatabaseProvider`, in this package, no server): no package adds it.
- **A provider of your own**, such as one that picks among several stores for CI's legs (Spark's own suites pick by `SPARK_TEST_DATABASE`). Set `<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>`, so the package adds no line beside yours.

Two provider packages in one project fail the build with CS0579, a duplicate attribute. There is no default: without a line, a test on a neutral driver fails, naming the fix. A `ProjectReference` to a provider project applies no package build files, so it adds no line.

> This is a **test-utilities** library, not a test project — it references xUnit for the `IAsyncLifetime` type but contains no `[Fact]`s (`IsTestProject=false`). Add it to your own xUnit test project as a `<PackageReference>`.

## What's in the box

| Type | Purpose |
|------|---------|
| `SparkTestDriver<TContext>` | xUnit base class: a fresh database per test case on the chosen provider, readied with the app's context, model and views, with no host. `Store`, `OpenSession()`, `SeedAsync`, `SeedFromJsonAsync` and `WaitForConsistencyAsync`; `Database` for a host on the same database. The non-generic `SparkTestDriver` has no context of its own. |
| `SparkSharedDatabase<TContext>` + `SparkSharedTestDriver<TContext>` | The same, one database per test class: the fixture and the base class that borrows it. |
| `RavenSparkTestDriver<TContext>` (`.RavenDB`) | The driver pinned to RavenDB, for a test of RavenDB itself: `Store` is the `IDocumentStore`, `SparkStore` Spark's store, plus index deployment and waits. It does not carry the `SparkDatabase=Any` trait. |
| `SparkEndpointFactory<TContext>` | Boots a minimal in-memory Spark HTTP host (ASP.NET Core `TestServer`) on a supplied `ISparkTestDatabase`, for endpoint/integration tests. |
| ~~`SparkTestClient`~~ | **Removed.** It was a CSRF shim that knew nothing about envelopes, retry or `PersistentObject`, and could not re-prime its token after a login. Use `SparkClient` from `MintPlayer.Spark.Client` — it does the same cookie/token work, and everything else besides. |
| `SparkJsonFixtures` | Seeds a host's store, whichever it is, from RavenDB query-result-format JSON fixture files: each entry becomes the stored type of its `@collection`. `factory.SeedFromJsonAsync(paths)` on a `SparkEndpointFactory`. A field the type does not declare is dropped. |
| `JsonFixtureImporter` (`.RavenDB`) | Seeds a RavenDB `IDocumentStore` from the same files, untyped: it keeps every field and every metadata entry. |
| `RavenIndexHelper` | Deploys indexes and waits for them to be registered and non-stale (usable from any store-holding fixture). |
| `AsyncWait` | Bounded polling for work with no completion signal; always throws on expiry. |
| `RavenIndexDeploymentException` | An index faulted or was never deployed — distinct from a timeout. |
| `VerifyDefaults` | Centralizes [Verify](https://github.com/VerifyTests/Verify) snapshot path configuration (auto-initialized via a module initializer). |

## Setup

### 1. Reference the project

```xml
<ItemGroup>
  <PackageReference Include="MintPlayer.Spark.Testing.RavenDB" />
</ItemGroup>
```

### Provider-neutral tests — `SparkTestDriver`

A class on the neutral driver contains no provider code, so it runs unchanged on every database its project references. An integration test seeds and asserts, and starts no host:

```csharp
public class CarTests : SparkTestDriver<FleetContext>
{
    [Fact]
    public async Task A_car_is_found_by_plate()
    {
        await SeedAsync(session => session.StoreAsync(new Car { Plate = "1-ABC-123" }));

        using var session = OpenSession();
        var cars = await session.ToListAsync(session.Query<Car>().Where(c => c.Plate == "1-ABC-123"));
        cars.Should().ContainSingle();
    }
}
```

The store is readied as `UseSpark` readies it (`SparkStoreStartup.PrepareAsync`), from the app's `App_Data` in the test output (a test project that references the app gets it) and the context's views. `SeedAsync` returns once the seed is queryable. The hooks shape it per class:
- `Models`: a model given in code instead of the app's files;
- `Views`: a view nested in the test class, deployed for this class only;
- `ConfigureSpark` and `ConfigureServices`: what `Program` adds that the test needs, such as `spark.AddFiles(...)` or a library's stored types.

An HTTP test boots a host on the same database: `SparkEndpointFactory<TContext>` for a Spark host, `SparkAppRouteHost` for the app's own `Program`:

```csharp
await using var host = new SparkEndpointFactory<FleetContext>(Database, [FleetModels.Car(CarTypeId)]);
using var client = new SparkClient(host.CreateClient(), ownsClient: true);
(await client.ExecuteQueryAsync(CarsQueryId)).Items.Should().ContainSingle();
```

On SQL Server and PostgreSQL the database's schema comes from the model, as the app's migrations would make it; a later container on the same database applies only its differences. On PostgreSQL a model's first database becomes a template, and later cases clone it.

### One CI leg per database: the `SparkDatabase=Any` trait

`SparkTestDriver` and `SparkSharedTestDriver` carry the xUnit trait `SparkDatabase=Any` (`SparkTestTraits`), and xUnit hands it down to every class on them. A project that runs its RavenDB tests once and its neutral tests on every database selects them by it, with a database line whose provider picks the leg's store from the environment (Spark's own suites do this with `SPARK_TEST_DATABASE`):

```bash
SPARK_TEST_DATABASE=PostgreSql dotnet test --filter SparkDatabase=Any
```

A class that takes `SparkSharedDatabase` as a fixture without the driver base declares the trait itself, with `[Trait(SparkTestTraits.Database, SparkTestTraits.Any)]`. Spark's own suite has a test that fails when a neutral class lacks it (`ProviderNeutralTraitTests`).

### 2. Provide a RavenDB license

RavenDB 7.x requires a license even for the embedded TestDriver. `RavenSparkTestDriver` loads one from, in order:

1. The `RAVENDB_LICENSE` environment variable (JSON content — CI-friendly).
2. A `raven-license.log` file at the repository root (local development).

If neither is present, tests fail at initialization with a clear message. See [ravendb.net/buy](https://ravendb.net/buy) for community/developer licenses.

## Usage

### Tests of RavenDB itself — `RavenSparkTestDriver`

A test that tests RavenDB itself (an index definition, a data migration's RQL, attachments, the session's request cap) derives from the pinned `RavenSparkTestDriver` instead: `Store` is the embedded `IDocumentStore`, whatever the project's database line says. Everything else goes on the neutral driver. Override `IndexAssemblies` to auto-deploy and wait on indexes before the test body runs.

> **Each test case gets its own database.** xUnit constructs a new instance of the test class for every `[Fact]` and every `[Theory]` row, so `InitializeAsync` — and the `CreateDatabaseOperation` behind it — runs per test, not per class. All of those databases live on one shared embedded server, so a large suite should cap test parallelism in `xunit.runner.json`; running unconstrained can make the server unresponsive under CI load.

```csharp
public class PersonQueryTests : RavenSparkTestDriver
{
    // Indexes in this assembly are deployed and awaited during InitializeAsync.
    protected override IEnumerable<Assembly> IndexAssemblies => [typeof(People_ByName).Assembly];

    [Fact]
    public async Task Finds_people_by_name()
    {
        await SeedFromJsonAsync("Data/Seed/people.json"); // resolves against the test output dir

        using var session = Store.OpenAsyncSession();
        var matches = await session.Query<Person, People_ByName>()
            .Where(p => p.Name == "Ada")
            .ToListAsync();

        matches.Should().ContainSingle();
    }
}
```

Copy fixtures to the output directory so the relative path resolves:

```xml
<ItemGroup>
  <Content Include="Data\**\*"><CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory></Content>
</ItemGroup>
```

### Seeding that is queryable — `SeedAsync`

**This is the default way to write documents a test will then query.** It saves with
`WaitForIndexesAfterSaveChanges(throwOnTimeout: true)`, so the *server* holds the write until the
indexes covering it are current — no explicit index wait needed afterwards:

```csharp
var car = new Car { Plate = "ABC-123" };
await SeedAsync(session => session.StoreAsync(car));

// query immediately; no WaitForIndexing
using var session = Store.OpenAsyncSession();
var hits = await session.Query<Car, Cars_ByPlate>().Where(c => c.Plate == "ABC-123").ToListAsync();
```

Why this beats saving and then polling every index:

- **Targeted** — only the indexes this write touched, not the whole database.
- **No sampling window** — a global poll can catch a momentarily-clean snapshot and return while
  another writer's document is still unindexed. The write here does not complete until its indexes
  are current, so there is no gap to lose.
- **Impossible to forget** — the guarantee is attached to the write, not to a call someone has to
  remember to add next to each new query.

Declare the entity outside the lambda if you need its generated id afterwards. Reach for
`WaitForIndexesAsync` instead when no single session owns the write — Smuggler/JSON imports, or
documents written by a background worker or by the code under test.

### Waiting for anything else — `AsyncWait`

For asynchronous work with no completion signal (a worker attaching, a file-watcher invalidating a
cache, a cron job firing). Everything here **throws** on expiry, naming what was awaited and for how
long — a wait that quietly gives up turns into a confusing assertion failure somewhere downstream.

```csharp
await AsyncWait.UntilAsync(
    () => recorder.Count(nameof(EverySecondJob)) > 0,
    "the every-second job to fire at least once",
    TimeSpan.FromSeconds(8));

var message = await AsyncWait.ForAsync(
    () => session.LoadAsync<SparkMessage>(id),
    m => m.Status == EMessageStatus.Processed,
    $"message '{id}' to be processed",
    describeLast: m => $"Status={m?.Status}");
```

Prefer a real signal where one exists: `SeedAsync` for writes, `WaitForIndexesAsync` for indexing.
Never substitute a fixed `Task.Delay` — it makes a test that passes prove only "not yet".

### Waiting for indexes — `WaitForIndexesAsync`

"Settled" means **deployed and up to date**, not just up to date:

```csharp
await WaitForIndexesAsync();   // on RavenSparkTestDriver — carries this fixture's declared index names
```

The second half alone is a trap. *"Every index is non-stale"* is universally quantified, so on a
database with no indexes — where every fixture starts, since each test gets its own — it is
vacuously true and returns instantly, having guaranteed nothing. `RavenSparkTestDriver` remembers the
indexes it deployed (from `IndexAssemblies` or `DeployIndexesAsync`) and passes them along, so a
wait cannot pass because the index it was waiting for was never registered.

On a plain store, name them yourself:

```csharp
await store.WaitForIndexingAsync(expectedIndexes: RavenIndexHelper.DeclaredIndexNames(myAssembly));
```

**Auto-indexes are the exception, and it is inherent.** They are held to the same *staleness* bar as
declared indexes — a stale auto-index is exactly what returns the wrong rows — but they cannot take
part in the *deployment* check, because they do not exist until a query creates them. RavenDB blocks
on that first creation itself, which is what makes plain seed-then-query safe.

Failures are typed, because the causes are unrelated:

| Exception | Meaning | What to do |
|---|---|---|
| `RavenIndexDeploymentException` | An index faulted, or was never registered. Carries `FaultedIndexes` / `MissingIndexes` and the index errors. | Fix the index — waiting will never help. |
| `TimeoutException` | Indexes are healthy but did not catch up in time. | Retry, raise the limit, or look at load. |

### Endpoint/integration tests — `SparkEndpointFactory<TContext>`

Boots a real Spark middleware pipeline over `TestServer`, against a test database you supply: `Database` on a `SparkTestDriver`, or `Store.AsSparkTestDatabase()` on a `RavenSparkTestDriver`. It writes the supplied model definitions into a per-test temp content root, so `ModelLoader` sees exactly the entity types your fixture declares.

```csharp
public class CarEndpointTests : RavenSparkTestDriver
{
    // The route takes the entity type's ID, not its name — so the fixture declares the id and
    // builds its model from it.
    private static readonly Guid CarTypeId = Guid.Parse("11111111-2222-3333-4444-555555555555");

    [Fact]
    public async Task Create_then_get_round_trips()
    {
        await using var factory = new SparkEndpointFactory<FleetContext>(
            database: Store.AsSparkTestDatabase(),
            models: [FleetModels.Car(CarTypeId)],
            configureServices: services =>
            {
                // Optional: register custom Actions, swap IAccessControl for authz tests, etc.
            });

        // Antiforgery-aware client: warms up to mint the XSRF token, then attaches it to writes.
        using var client = new SparkClient(factory.CreateClient(), ownsClient: true);

        // Note the envelope. The endpoint reads a PersistentObjectRequest, so the entity goes
        // under `persistentObject` with its attributes as name/value pairs — posting a bare
        // `new { Brand = "Tesla" }` deserializes to a request with no persistent object and fails.
        //
        // Wire.Typed adds the top-level `objectTypeId`: every Spark route is literal, so the type is
        // a body field rather than a path segment. It is NOT the same field as the `objectTypeId`
        // inside `persistentObject` — the server authorizes against the first and overwrites the
        // second.
        var create = await client.PostJsonAsync("/spark/po/create", Wire.Typed(CarTypeId, new
        {
            persistentObject = new
            {
                name = "Car",
                objectTypeId = CarTypeId,
                attributes = new[]
                {
                    new { name = "Brand", value = (object)"Tesla" },
                },
            },
        }));
        create.EnsureSuccessStatusCode();

        var read = await client.PostJsonAsync("/spark/po/load", Wire.Typed(CarTypeId, id: "cars/1-A"));
        read.EnsureSuccessStatusCode();
    }
}
```

> By default the factory writes a permissive `App_Data/security.json` — a `*/*` grant to both
> well-known roles — so endpoint logic can be tested under an "everyone-can" baseline. It is a real
> file rather than a switch, so the default exercises the same evaluation path production does, and
> after `Start()` the factory asserts the host loaded it.
>
> A test that IS about authorization passes `security:` — `SparkTestSecurity.Empty`,
> `.Permissive.Without("Secret")`, `.Granting(…)`, `.FromFile(…)`. For the two things a grant list
> cannot express — recording what was asked, and deciding by predicate — swap the service instead
> with `services.UseSparkTestAccessControl(SparkTestAccessControl.DenyAll())`.

> **Indexes the host deploys.** By default a factory host deploys every top-level index, every
> index from a module or framework assembly, and the nested fixture indexes you arm through
> `configureIndexCatalog`. An unarmed index nested in a test class is skipped: deploying the whole
> test assembly's fixture indexes into every per-test database was a third of the Spark test suite's
> time. A skipped index that a test queries fails with `IndexDoesNotExistException`; arm it, or pass
> `deployAllIndexes: true` to deploy everything as before. The index catalog and model hash are
> unaffected either way.

`TestServer`'s `HttpClient` does not manage cookies automatically, which is why mutating requests need the antiforgery cookie + token threaded through explicitly. `SparkClient` (from `MintPlayer.Spark.Client`) does this for you; if you need the raw values, call `factory.MintAntiforgeryAsync()`.

### Snapshot tests — `VerifyDefaults`

The module initializer configures Verify automatically, so snapshots land under `VerifyResults/{TestClass}/{TestMethod}.verified.*`. No per-test setup needed; just `await Verify(result)`.

## Related

- [the originating framework RavenDB test helper](https://github.com/MintPlayer) — complementary JSON-seeding + Verify infrastructure standardized across MintPlayer repos.
- [HTTP API Specification](../../../docs/Spark-API-Specification.md) — the endpoints the `SparkEndpointFactory` host exposes.
