---
remarks: "Distributed by the MintPlayer.Spark.Testing NuGet package and copied into each consuming test project on build. In a consuming project this file is kept in sync with the package on every build — do NOT edit it there; edit the source in MintPlayer.Spark.Testing. Commit it to source control."
generated-by: "MintPlayer.Spark.Testing build target (CopySparkTestingAgentsGuide)"
---

# MintPlayer.Spark.Testing — agent guide

Self-contained reference for writing tests against the MintPlayer.Spark framework. Read the
**Hard rules** first — most of them are about tests that pass for the wrong reason, which is the
failure mode this document exists to prevent.

Spark is **not** Vidyano. If you have written tests for the originating framework, see
[What is different from Vidyano](#what-is-different-from-vidyano) before assuming anything.

---

## Hard rules (read first)

- **Pick the right driver.** `SparkTestDriver<TContext>` gives a **fresh database per test case**;
  `SparkSharedDatabase<TContext>` + `SparkSharedTestDriver<TContext>` give **one per test class**. The shared
  one is faster; the per-case one is what you need the moment a test asserts on an unscoped count, uses
  a fixed id, or does anything database-wide. [Details](#choosing-a-driver).
- **Every test is store-neutral unless it tests RavenDB itself.** The neutral drivers hold the store
  (`Store`, `OpenSession()`, `SeedAsync`, `WaitForConsistencyAsync`), readied with the app's context, model and
  views, with no `IDocumentStore` in sight: an integration test seeds and asserts and starts no host. An HTTP
  test passes `Database` to `SparkEndpointFactory` or `SparkAppRouteHost`. Only a test of RavenDB itself (an
  index definition, a migration's RQL, attachments, the request cap) derives from the pinned
  `RavenSparkTestDriver` (package `MintPlayer.Spark.Testing.RavenDB`). Seed and expect **lower-case ids**: every
  store keeps them so. The provider package the project references (`.RavenDB`, `.SqlServer`,
  `.PostgreSql`) adds its database line on build, `[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]`,
  so the project writes none. Only InMemory, or a provider of the project's own, is written by hand (with
  `<ImplicitSparkTestDatabase>false</ImplicitSparkTestDatabase>` beside a provider package). There is no default:
  without a line a neutral test fails, naming the fix.
  The neutral drivers carry the trait `SparkDatabase=Any` (`SparkTestTraits`), which CI's SQL legs filter
  on; a class on `SparkSharedDatabase` without a driver base must declare it, or no SQL leg runs it.
- **A 404 does not mean "not found".** Spark answers 404 for *denied* as well as *absent*, on
  purpose, so it is not an existence oracle. Asserting `NotFound` proves refusal-**or**-absence —
  never absence. [Details](#the-404-rule-audit-m-3).
- **The default test security grants everything.** `SparkEndpointFactory` writes a permissive
  `security.json` unless told otherwise, so an endpoint test proves *endpoint logic*, never
  *authorization*. Authorization needs `security: SparkTestSecurity.Empty` / `.Without(...)` /
  `.Granting(...)`.
- **Mutating requests need a minted antiforgery token**, and antiforgery runs **before**
  authorization — so an unminted `POST` answers **400** and proves nothing about the permission
  check you were testing. Call `MintAntiforgeryAsync()`, or drive the endpoint through `SparkClient`.
- **Seed with `SeedAsync`, not a raw session**, when the test then queries. It asks the *server* to
  hold the write until the covering indexes have caught up.
- **Never assert on elapsed time to prove something was fast.** Under a suite running hundreds of
  databases against one server, that measures the machine. Assert the property.
- **A polling timeout is a failure bound, not a success bound.** `AsyncWait.UntilAsync` returns the
  instant the condition holds, so a generous timeout costs a passing run nothing. Set it to many
  times the expected duration.
- **Give an Actions class a globally unique name.** Discovery matches on *simple name across every
  loaded assembly* and caches the answer process-wide. [Details](#actions-class-discovery).
- **Test naming: sentence style.** `A_refusal_is_byte_identical_to_a_genuine_not_found`. No
  "Should"/"Assert" words. (This is *not* the originating framework's `Subject_Action_Detail`.)

---

## Choosing a driver

Both ship. Neither replaces the other.

| | `SparkTestDriver<TContext>` | `SparkSharedDatabase<TContext>` + `SparkSharedTestDriver<TContext>` |
|---|---|---|
| Database | per test **case** | per test **class** |
| Isolation | total | class-local — tests see each other's documents |
| Cost | one create/delete per case (a PostgreSQL clone of the model's template, a SQL Server restore of its backup); a host cannot be reused | one per class |
| Use when | the test needs an empty or exclusive database | everything else |

The RavenDB-pinned twins (`RavenSparkTestDriver`, `RavenSparkSharedDatabase`) follow the same split.

Per-case (the conservative default):

```csharp
public class CarTests : SparkTestDriver<FleetContext>
{
    [Fact]
    public async Task Reads_back_what_it_wrote()
    {
        await SeedAsync(s => s.StoreAsync(new Car { Plate = "ABC" }, "cars/1"));

        using var session = OpenSession();
        (await session.LoadAsync<Car>("cars/1"))!.Plate.Should().Be("ABC");
    }
}
```

Per-class — note the fixture owns the database *and* anything expensive built on it:

```csharp
public sealed class CarHost : SparkSharedDatabase<FleetContext>
{
    public SparkEndpointFactory<FleetContext> Factory { get; private set; } = null!;

    public override async Task InitializeAsync()
    {
        await base.InitializeAsync();
        Factory = new SparkEndpointFactory<FleetContext>(Database, [FleetModels.Car(CarTypeId)]);
    }

    public override async Task DisposeAsync()
    {
        if (Factory is not null) await Factory.DisposeAsync();
        await base.DisposeAsync();
    }
}

public class CarQueryTests(CarHost host)
    : SparkSharedTestDriver<FleetContext>(host), IClassFixture<CarHost>
{
    [Fact]
    public async Task Lists_the_car_it_seeded()
    {
        // The class's cases share the database: each seeds ids of its own, in the type's collection.
        await SeedAsync(s => s.StoreAsync(new Car { Plate = "ABC" }, "cars/lists-the-car"));
    }
}
```

### ⚠️ `GetService<T>()` is the root provider — one scoped service, one session, forever

`GetService<T>()` resolves from the **root** provider. `IAsyncDocumentSession` is scoped, and so is
everything built over it — `IDatabaseAccess` among them. So a service resolved once in
`InitializeAsync` and reused across a test class runs **every save through a single Raven session**.

That matters because a Raven session has an identity map. The second save's `LoadAsync` returns the
instance the *first* save stored, not the document as it is on disk — so anything that changed it in
between (a background stamp, a migration, a second session in the test itself) is **invisible**, and
the assertion fails against code that is entirely correct.

This is exactly how it presents: a merge-preservation test failed reporting lost data, when the
mapper had faithfully preserved everything its stale `existing` held.

One save = one scope = one session, the way a real request works:

```csharp
private async Task<PersistentObject> SaveAsync(PersistentObject po)
{
    using var scope = _factory.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<IDatabaseAccess>();
    return await db.SavePersistentObjectAsync(po);
}
```

`GetService<T>()` stays fine for singletons (`IModelLoader`, `IDocumentStore`) and for a one-shot
resolve inside a single logical request. Reach for `CreateScope()` the moment a test performs two.

⚠️ Not to be confused with which *store* is in play: the factory removes Spark's own
`IDocumentStore` registration and substitutes the driver's, so `Store` and anything resolved from the
host are the same instance and the same database. `SparkTestDriverSmokeTests.The_host_uses_the_drivers_store`
pins that.

### What a shared database forbids

These are the ways a class silently breaks when moved. All of them are reasons to **stay on
`RavenSparkTestDriver`** — that is what it is for, not a workaround:

- **Unscoped counts.** `Query<T>().CountAsync()`, `SingleAsync()` over a collection,
  `Should().BeEmpty()`, `TotalRecords.Should().Be(3)`. Assert on the ids you seeded.
- **Reused fixed ids.** Two tests both writing `people/1` now collide. Use `Id(...)`.
  ⚠️ It does not help types that derive their own id (`IHasNaturalId`) — there the *business key*
  must differ per test.
- **Anything database-wide.** `StopIndexingOperation`, subscription enumeration, compare-exchange
  on a fixed key, index-error or entry-count assertions, `Store.Maintenance.Server`.
- **A test whose subject is an empty database.**

⚠️ **`Store.OnBeforeQuery` handlers are never removed** if you subscribe inline. Harmless while
the store dies with the case; on a shared store they accumulate and capture *other* tests' RQL.
Use `RqlRecorder.Attach(Store)` — disposable, concurrent-safe, and attaches before the session is
constructed (Raven copies handlers into a session at construction, so a later subscription
silently never fires).

---

## Booting a Spark host

`SparkEndpointFactory<TContext>` runs the real middleware pipeline over `TestServer`. Everything
happens in the constructor — there is no separate `StartAsync`.

```csharp
new SparkEndpointFactory<MyContext>(
    testStore: Store,
    models: [MyModels.Person(PersonTypeId)],
    configureServices: services => { … },   // runs LAST, after AddSpark
    configureSpark:    spark    => { … },   // runs INSIDE AddSpark — the only place modules reach
    environment: "Testing",
    configureIndexCatalog: catalog => { … },
    security: SparkTestSecurity.Permissive,
    deployAllIndexes: false);               // the default; see "What the host deploys"
```

It writes the model files, `modelHashes.json` and `security.json` into a private temp content root,
then asserts the host actually loaded the security file — without that check a silently ignored
file would make every authorization test vacuously green.

**Every route is literal and every call is a POST.** The type, the id and every parameter travel in the
body; build it with `Wire`, which puts them where the endpoint reads them:

```csharp
await client.PostJsonAsync("/spark/po/create", Wire.Typed(PersonTypeId, new
{
    persistentObject = new
    {
        name = "Person",
        objectTypeId = PersonTypeId,
        attributes = new[] { new { name = "FirstName", value = (object)"Alice" } },
    },
}));
```

Two traps in that one call:

- Posting a bare `new { FirstName = "Alice" }` deserializes to a request with no persistent object.
- ⚠️ The `objectTypeId` `Wire.Typed` adds is **top-level** — the request parameter the server
  authorizes against. The one inside `persistentObject` is part of the submitted document and is
  overwritten with the resolved type. They are one word apart and mean different things; use `Wire`
  rather than hand-placing the field, or a test can end up asserting against the wrong one.

Other bodies: `Wire.Query(queryId, …)` for `/spark/queries/{get,execute}`, `Wire.Action(typeId, name, …)`
for `/spark/actions/execute`.

### Indexes are a two-step obligation

Deploy to RavenDB **and** register in the catalog. Nothing enforces both:

```csharp
await new Cars_Overview().ExecuteAsync(Store);          // 1. deploy
_factory = new SparkEndpointFactory<MyContext>(Store, [model],
    configureIndexCatalog: catalog =>                    // 2. register
    {
        catalog.RegisterIndex(typeof(Cars_Overview));
        catalog.RegisterProjection(typeof(VCar), typeof(Cars_Overview));
    });
```

Arming is explicit and per fixture because fixture indexes are usually nested test classes, and an
assembly scan that picked them up wholesale would fail every host.

### What the host deploys

`UseSpark()` deploys indexes on boot. By default the factory narrows that deployment (through
`SparkModuleRegistry.IndexDeploymentFilter`) to:

- every **top-level** index type, in any assembly — a consumer's real application indexes keep
  deploying with no action on their part;
- every index from a **module or framework** assembly (anything other than `TContext`'s assembly and
  the entry assembly);
- the **nested** fixture indexes the fixture **armed** through `configureIndexCatalog`.

An unarmed index nested in a test class of `TContext`'s assembly is **not deployed**. Querying it fails
loudly with RavenDB's `IndexDoesNotExistException`; arm it, or deploy it yourself as in step 1 above.
Only deployment is narrowed: the catalog and the model hash still see every index, exactly as before.

- **Why:** each host boots against a fresh database, and deploying the whole test assembly's ~37
  fixture indexes into every one of them was 32% of `MintPlayer.Spark.Tests`' thread time. Measured
  2026-10-01: the project went from 515 s to 167–199 s run alone (four runs) (PRD `docs/contributions_PRD.md` §5d,
  item 10).
- **Opt out** with `deployAllIndexes: true`, which deploys everything as every host did before. A
  fixture can also replace or clear the filter from `configureSpark`, which runs after the factory
  sets it.

---

## Authorization in tests

`SparkTestSecurity` writes a real `security.json`, so the default exercises the same evaluation
path production does.

| | |
|---|---|
| `Permissive` | everything not denied, to both well-known groups — **the default**. Wildcards are refused since #460, so this is a baseline the factory layers over the real evaluator, not a `*/*` grant |
| `Empty` | nothing granted to anyone |
| `.Granting("Read/Car", …)` | resources are `{action}/{target}` |
| `.Denying(…)` | denials beat grants |
| `.Without("Secret")` | permissive except those targets |
| `.FromFile(path)` / `.FromJson(json)` | verbatim |

Well-known groups are `anonymous` and `authenticated`. **`Everyone` was removed and the validator
refuses a file that declares it.** `anonymous` is *not* a floor under `authenticated` — a right
both should have is two grants.

Prefer this over swapping the service. `SparkTestAccessControl` (`AllowAll`/`DenyAll`/`Granting`/
`Matching`, plus an `Asked` list that keeps repeats) exists for the two questions a grant list
cannot answer — *what did the code ask for*, and *decide by predicate*. Install with
`services.UseSparkTestAccessControl(...)`, which removes the existing registration rather than
appending. There is deliberately **no `IPermissionService` double**: it is four lines of string
concatenation, and faking it removes the one piece of logic that keeps a resource-string assertion
honest.

### The 404 rule (audit M-3)

An authenticated caller must not be able to tell "does not exist" from "exists but you may not read
it", or Spark becomes an existence oracle. Three consequences for assertions:

1. **404 proves refusal-or-absence, never absence.**
2. **Assert equality between the two shapes**, not against a literal — send the same request twice,
   once against a real id and once against an absent one, and compare.
3. **Bodies too**, with caller-supplied identifiers normalized out. Some endpoints echo the
   requested id, which is byte-identical *for one request* (what M-3 needs) yet differs between two.

**Access endpoints** (`/spark/po/*`, `/spark/actions/execute`, `/spark/lookupref/*`) answer 404 —
or **401** when the application has a way to sign in, because then authenticating would help.
**Catalogue endpoints** (`/spark/types`, `/spark/queries`, `/spark/aliases`,
`/spark/program-units`, `/spark/actions/list`, `/spark/permissions/{type}`) answer **200 with
everything filtered out**, because the client shell loads them on boot for every visitor. So
asserting 200 alone would also be true of a leak — name what must *not* appear in the body.

⚠️ The permissive default means most factory-booted tests would still pass if a permission check
were deleted outright. A deny-all mirror suite — every endpoint against `SparkTestSecurity.Empty` —
is the only thing that turns that into a red build. Add a row when you add an endpoint.

---

## Seeding and indexing

`SeedAsync` writes and returns only once RavenDB has indexed, via server-side
`WaitForIndexesAfterSaveChanges` with `throwOnTimeout: true`. It beats saving then polling because
it is targeted to the indexes that write touched, has no sampling window, and cannot be forgotten
by the next query someone adds.

Use `WaitForIndexingAsync` instead when **no single session owns the write**: JSON/Smuggler
imports, a background worker, or the code under test.

⚠️ **On a database with no indexes, "every index is non-stale" is vacuously true** and the wait
returns instantly. That is why `expectedIndexes` exists, and why `WaitForIndexesAsync` on a driver
carries the fixture's own deployed index names. Auto-indexes are the inherent exception — they do
not exist until a query creates them, and RavenDB blocks on that first creation itself.

`SeedFromJsonAsync` imports RavenDB query-result-shaped JSON
(`{ "Results": [ { "@metadata": { "@id": … }, … } ] }`) and copies **all** metadata through — which
is how a fixture controls or omits `@Raven-Clr-Type` deliberately.

String values are stored **verbatim, dates included**: write a `DateTimeOffset` as the client stores
it, `"2027-03-01T09:00:00.0000000-05:00"`, and it keeps its offset. Before 2026-10 the importer let
Newtonsoft parse dates, which moved them to the machine's local clock and dropped the offset.

- Omitting `Raven-Clr-Type` does not leave it absent: the importer stores a `Dictionary`, so its type
  name is stamped instead. Typed loads and queries still work, but `LoadAsync<object>` returns a
  dictionary.
- For a nested test type, use the CLR name with `+`:
  `"Ns.OuterTests+Inner, MintPlayer.Spark.Tests"`.

---

## Traps

### Actions-class discovery

`{EntityName}Actions` is found by **simple name across every loaded assembly**, and the result —
including "not found" — is cached **process-wide**. Two fixtures each nesting a `NoteActions` race:
first found wins, the cast fails for the loser, and it silently falls back to
`DefaultPersistentObjectActions<T>` with the row rule gone, for the rest of the process.

So: **give it a globally unique name** (`RowRuleLedgerActions`, `GuardedDocActions`), *or* stub
`IActionsResolver` and bypass discovery entirely.

### `LoadAsync<object>` and `@Raven-Clr-Type`

Usually looks fine — Raven reads the CLR-type metadata and returns a real entity. It degrades to a
`JObject` only when that metadata is absent or unresolvable: raw put, bulk insert, Smuggler import,
ETL, or a type since renamed or moved. **A session-seeded fixture is immune and cannot reproduce
it** — the client re-derives the metadata from the entity it stores. To test it, patch server-side
or use a JSON fixture that omits the key.

### Absent field vs `== false`

Adding a field and querying its default silently excludes every pre-existing document — a missing
property does not match `== false`. Use `!= true`. **Model-built test data always writes the field,
so it cannot reproduce this**; write the document without the property.

### Subscriptions cannot evaluate `now()`

A subscription is change-vector-driven: a document is tested against the query when it is
*written*, and time passing is not a write. Gate on a boolean a sweeper sets. RavenDB ≤7.2.1
answered a silent false; ≥7.2.2 rejects the query. ⚠️ A subscription that matches nothing looks
exactly like a queue with nothing in it.

### Query aliases are unique

An alias identifies exactly one query — a collision throws at load, not at use. An omitted alias is
*derived* from the name (`GetStocks` → `stocks`), so it can collide with one somebody declared.

### Static state in fixtures

The idiom for "the signed-in principal" is a `public static` on the fixture's nested Actions class.
**Every fixture must own its statics** — test classes run concurrently, so a shared one leaks.

### A generated view in a test project is a twin nobody deploys

An xUnit v3 test project is an executable, and `GenerateIndexGenerator` runs in every executable. So the test project
gets its own copy of each generated view, in `<test root namespace>.Indexes`, and no store deploys it. Inside the test
namespace, a bare `Indexes.Repositories_Overview_View` resolves to that copy, and the query fails on every store. Name
the app's view in full: `global::CodeCoverage.Indexes.Repositories_Overview_View` (#777, run 47720698315).

---

## Licensing

RavenDB 7.x needs a licence even embedded. Loaded from `RAVENDB_LICENSE` (JSON content), else
`raven-license.log` at the repository root. Missing both, a fixture fails at initialisation naming
both sources.

Override `RequireLicense => false` for a suite that must survive without one — the motivating case
is fork pull requests, which get no organization secrets. That gates **this fixture's** failure, not
the server's tolerance: an *invalid* licence still fails at startup regardless, because a supplied
licence is always validated.

⚠️ **Never print a licence value**, and never commit one. Both sources hold secrets.

---

## What is different from Vidyano

For readers coming from the originating framework:

| | Spark | the originating framework / Vidyano |
|---|---|---|
| Runner | xUnit | NUnit |
| Parallelism | **classes run in parallel** (capped) | sequential; `[NonParallelizable]` |
| Database | per case, or per class | one, shared by the whole run |
| Shared seed data | none | `Data/Seed/**`, never reset |
| Clock | no global clock to reset | `SetDateTime` in every `[SetUp]` |
| Host | `TestServer` per fixture | one process-wide Kestrel host |
| DI | per fixture, via constructor hooks | fixed for the whole run |
| Project naming | free | load-bearing (`{project}.UnitTests` → `{project}.Startup`) |
| E2E | Playwright | `.visc` scripts |
| Test naming | sentence style | `Subject_Action_Detail` |
| Mocks | NSubstitute, plus hand-rolled doubles | none |

The consequence that matters most: **because xUnit runs classes concurrently, a single
process-wide database would be entered by several at once.** That is why Spark's shared driver
shares a *server* and keeps the database as the isolation boundary.

---

## Conventions

- **Naming:** sentence style — `POST_without_antiforgery_token_is_rejected_with_400`.
- **Assertions:** `MintPlayer.Assertions`. Imported globally via a csproj `<Using>`; no `using`
  needed. It replaced FluentAssertions, whose v8 went to a paid licence. Mostly source-compatible,
  but four differences bite: absence on a nullable *value* type is `NotHaveValue()`/`HaveValue()`,
  not `BeNull()`/`NotBeNull()`; `BeEquivalentTo` takes an `IEnumerable`, has no `params` overload,
  and its 3rd positional is the options lambda, so a reason must be passed as `because:`;
  `AndWhichConstraint` exposes `.Which`, not `.Subject`; and `Throw<T>()` returns
  `ExceptionAssertions<T>` directly while `WithMessage()` returns an `AndConstraint`, so chaining
  off the former uses `.Which` and off the latter `.And`. `WithMessage` globs are
  case-**sensitive** here.
- **Snapshots:** `Verify` is wired automatically by a module initializer, writing to
  `VerifyResults/{Class}/{Method}.verified.*`. It is a minority technique here; explicit
  assertions are the norm.
- **Fixture models:** a static factory per entity, parameterized by the type id the test declares —
  `GuardedDocModel.For(DocTypeId)`.
- **Fixture data:** `<Content Include="Data\**\*.json" CopyToOutputDirectory="PreserveNewest" />`.
  ⚠️ `xunit.runner.json` must be a `Content` item too — xUnit reads it from the output directory,
  not the project root.
