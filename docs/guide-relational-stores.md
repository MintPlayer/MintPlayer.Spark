# SQL Server and PostgreSQL

Spark runs on RavenDB, on **SQL Server** and on **PostgreSQL**. The store is one line in `Program.cs`; the model,
`security.json`, the menu, the translations, the actions and the feature packages stay the same. This guide covers
what changes with a SQL store: the schema and its migrations, views in place of indexes, ids, and testing.

`apps/SqlDemo` is the running example: a book catalogue on PostgreSQL, with Messaging, MailManager, History and
local accounts ([its README](../apps/SqlDemo/README.md)). The design and its decisions are in
[`relational_providers_PRD.md`](relational_providers_PRD.md).

## Choosing the store

```csharp
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.UsePostgreSql();          // MintPlayer.Spark.PostgreSql, PostgreSQL 17 or later
    // spark.UseSqlServer();        // MintPlayer.Spark.SqlServer, SQL Server 2022 or later
    spark.UseContext<AppContext>();
});
```

The connection string is `ConnectionStrings:Spark`. The options are:

| Option | What it does |
|---|---|
| `ConnectionString` | instead of `ConnectionStrings:Spark` |
| `MigrationsAssembly` | where the app's migrations live; the entry assembly by default |
| `ConfigureModel(b => …)` | adjusts the EF model Spark builds (an index, a column type); runs last, and the next migration follows it |
| `ConfigureContext(o => …)` | logging, interceptors on the EF context |
| `ChangeFeedPollInterval` | how often live updates and subscriptions poll for committed changes |

A feature that needs something the store doesn't offer is refused at compile time (SPARK060). Replication runs on every
store since #766: between two RavenDB modules through RavenDB ETL when the licence has it, and otherwise, a SQL module
included, over HTTP ([Cross-Module Replication](./guide-cross-module-sync.md)).

## A table per stored type

Every stored type gets a table: the types in the app model (`App_Data/Model/*.json`) and the ones feature packages
declare. A type's properties are columns. Value objects and collections are JSON columns (`nvarchar(max)` on SQL
Server, `jsonb` on PostgreSQL). Every table also has Spark's own columns: `Version` for optimistic concurrency (a stale
save is still a 409), the change stamp that live updates and subscriptions read, and `SparkExpiresAt`. A type with a
property named `Version` of its own keeps that property in the `Version` column, and Spark's token moves to
`SparkVersion`. A generated id is the collection and a Guid with dashes (`drawings/0f8f…-…`), as on RavenDB.

A class derived from another stored class shares its table. A base class that is not stored itself (an abstract
`Subject` with the properties that `Person` and `Song` have in common) has no table: each derived type's table has
its properties too, with their JSON columns, child tables and reference lists.

Values keep the meaning they have in a RavenDB document:
- **Text:** string comparisons ignore case (on PostgreSQL through the ICU collation `spark_ignore_case`, so the server
  needs ICU).
- **Enums:** an enum is stored, and sorts, by its name; a `[Flags]` enum stays an integer, so a bitwise filter runs
  in the database.
- **Lists:** a list loads in the order it was saved.
- **`DateTime`:** reads back as UTC (SPARK066). Prefer `DateTimeOffset` for an instant.
- **Computed members:** a get-only member such as `FullName => $"{FirstName} {LastName}"` is stored, as RavenDB writes
  it into the document. `MintPlayer.Spark.LibraryGenerators` gives it a private backing field; the column holds the
  getter's value from the row's last save, and a filter or sort on it runs in the database. The type must be
  `partial` (SPARK067). A getter that reads the clock or another entity is only as fresh as the last save (SPARK068).
  When a getter's formula changes, synchronize names it: rows saved before keep the old value until they are saved
  again, so recompute them with a data migration if they must change now. This holds on RavenDB too. A getter marked
  `[JsonIgnore]` is not stored on either store.

Feature packages keep their state in tables too: users and roles, messages, mail deliveries, revisions, migration
markers. The framework's own tables (atomic values, reservations, revisions, tombstones, data-protection keys) are in
the `spark` schema, under their own migration history.

## Ids and references

A stored type's key is `Id<T>`, a uuid by default:

```csharp
public partial class Author
{
    public Id<Author> Id { get; set; }
}

[IdKind(SparkIdKind.Integer)]   // or Natural: a key the code chooses
public partial class Invoice { public Id<Invoice> Id { get; set; } }
```

A Natural id starts with its own collection, `pageresults/sites/…/pages/…` and never `sites/…/pages/…`: the table keys the
id by the text after its collection's prefix, and refuses an id without it ("… is not an id of collection PageResults").
RavenDB keeps the collection in a document's metadata and takes any id, so a RavenDB app's hierarchical ids may need the
collection in front, and a data migration that moves the documents it wrote (SeoTester's
`M_202612061800_NaturalIdsUnderTheirCollection`, #756 M9). Test ids follow the same rules: a Guid-keyed collection's id
holds a Guid (`AuditRuns/{Guid.NewGuid()}`, not `AuditRuns/run-1`).

Declare a reference as a typed id, `Id<Author>?`. The column then gets a real foreign key, and a view can join on it.
A `[Reference]` `string` is stored in the same column, but a view refuses to join on it: "the id is a String and
Author's key a Id`1". A RavenDB app's string references need a typed id before their joins can move to SQL.

## Schema changes are migrations

The schema is an EF Core migration, written by the command you already run after a model change:

```bash
dotnet run --no-launch-profile -- --spark-synchronize-model
```

The first migration is called `SparkModel`. Name each later one: `--spark-synchronize-model --name <Name>`.

It updates `App_Data/Model/*.json` and, when the schema changed, writes the next migration into
`Migrations/<Provider>` (`PostgreSql` or `SqlServer`) in the host project. Review the migration and commit it with the
model. There is no `dotnet ef` and no design-time factory. The migration writer is
`MintPlayer.Spark.Relational.Design`, a development dependency, so it never ships in a publish.

Synchronize refuses two migrations that would lose data, and writes nothing:

- **a table the last snapshot already has, created again:** EF compared against no previous model;
- **a column dropped and a column added for the same attribute id:** a renamed attribute. If it really is a new
  attribute, give it a new id in the model.

### Applying them

At startup, before it serves a request, the app applies the framework schema, then its own migrations, then the data
migrations (`ISparkMigration`). It creates the database first if it doesn't exist. Several instances may start at
once: one applies the migrations and the others wait for it.

If the model has changes that no migration covers, the app refuses to start and names the tables and columns. Run
synchronize on a development machine and commit the migration it writes.

For a deployment that migrates separately, set `Spark:Database:ApplyMigrations` to `false`. The app then runs with a
login without DDL rights, and refuses to start while a migration is pending. Apply them with one of these commands:

```bash
dotnet App.dll --spark-migrate                       # schema and data migrations, then exits
dotnet App.dll --spark-migration-script schema.sql   # an idempotent script for a DBA
               [--from <migration>] [--to <migration>]
```

`--spark-help` lists every command.

## Views are the indexes

A RavenDB static index becomes an SQL view. It is declared once, in C#, and works on every store: RavenDB deploys it
as an index, and on SQL synchronize writes it into the migration as a `CREATE VIEW`.

```csharp
[DefaultIndex]   // the Book list's source: Book.json's queryType and indexName come from it
public sealed class Books_WithAuthor : SparkView<VBook>
{
    public override Expression<Func<ISparkViewSource, IQueryable<VBook>>> Map => s =>
        from book in s.Set<Book>()
        select new VBook
        {
            Id = s.IdOf(book),
            Title = book.Title,
            Author = book.Author,
            AuthorName = s.Load<Author>(book.Author)!.Name,   // a left join: no author reads as null
            Year = book.Year,
        };
}
```

- `s.Set<T>()` is the source table, `s.IdOf(x)` its key, and `s.Load<T>(id)` the one join form.
- A row may hold its source's whole reference list (`Repositories = token.RepositoryIds`) beside `Id = s.IdOf(token)`.
  An SQL view has no list column, so the list is read from its join table after the query, as an entity's is. A query
  cannot filter, sort or project on it, and says so: query the entity for that.
- A view is computed when it is read, so it is never stale: a saved row is in the list at once.
- On RavenDB a view is a static index of its name, and it builds like one. Startup waits, for at most five minutes, until
  a view new to the database has caught up. Startup is the deployment inside `UseSpark`, before the app serves requests
  or starts its jobs. So no request, cron job or message recipient reads part of its rows. A view whose definition
  changed is replaced side-by-side, and the old one serves until then.
- Query a view, never a plain collection, wherever RavenDB would need an index. On RavenDB a query without one
  creates an auto index, which Spark forbids.

Reduce, multi-map and fan-out views (`SelectMany`) are SQL views too, with `GROUP BY`, `UNION ALL` and a lateral join.

## What each store offers

| | RavenDB | SQL Server | PostgreSQL |
|---|---|---|---|
| Live updates, subscriptions, Messaging | changes API, subscriptions | the change stamp, polled; deletes as tombstones | the same |
| Revisions (History) | revisions | a revisions table | a revisions table |
| Expiry | `@expires` | `SparkExpiresAt`, swept in process | the same |
| Search | `Search()` | `LIKE`, escaped | `LIKE`, escaped |
| Attachments | yes | off: Files uses its blob stores | off |
| Replication | ETL, or HTTP without it | HTTP (needs Messaging) | the same |

## Testing

A test project's database is the testing package it references: the package's build adds
`[assembly: SparkTestDatabase<PostgreSqlSparkTestDatabaseProvider>]` (or the SQL Server or RavenDB provider), so
switching stores is switching that package. Only InMemory, which has no package, is a line you write
(`[assembly: SparkTestDatabase<InMemorySparkTestDatabaseProvider>]`). The SQL servers come from `MintPlayer.Spark.Testing.SqlServer` and `MintPlayer.Spark.Testing.PostgreSql`:

| Store | The server, in order |
|---|---|
| SQL Server | `SPARK_TEST_SQLSERVER` (a connection string without a database); LocalDB on Windows; a Testcontainers container |
| PostgreSQL | `SPARK_TEST_POSTGRESQL`; an embedded PostgreSQL 18 (instance `spark-tests`, no Docker needed), started once and reused |

Each test database is created on the server and dropped afterwards. Its schema is built once per model and test
process: PostgreSQL clones a template database (`CREATE DATABASE … TEMPLATE`), and SQL Server restores a backup of one.
A test process holds a lock for as long as it lives, and its databases carry its name (`spark_t_<owner>_…`). So when a
run is stopped, the next run's first use of the server drops what it left. In this repository, a provider-neutral test
class carries the trait `SparkDatabase=Any`, and CI runs those classes again on SQL Server 2025 and PostgreSQL 18.

An integration test boots nothing: `SparkTestDriver<TContext>` readies the app's store on the test's database, from the
app's `App_Data` in the test output and its context, as `UseSpark` would (#777). The test seeds through `SeedAsync` and
reads back through `OpenSession()`. Whatever `Program` adds that the test needs, such as Files' store or a library's
stored types, the class adds in `ConfigureSpark` or `ConfigureServices`: a relational store creates a table only for a
type the driver's own container declares. Mercator's `MercatorTest` is an example.

An E2E host runs a PostgreSQL app the same way: `SparkAppDescriptor.Store = SparkAppStore.PostgreSql` gives the app
an empty database, and the app applies its own migrations at startup (`SqlDemoTestHost`).

A test that boots the app's own `Program` can run it on the store the test picks, while `Program` keeps its line:
`using (SparkStoreOverride.Use(database.UseProvider)) { … }` registers the chosen store before the app's configuration,
and the app's own `spark.UseRavenDb()` registers nothing. `SparkJsonFixtures.ImportAsync` seeds RavenDB's
query-result JSON files into any store.

A `WebApplicationFactory` runs `Program` when it is first used, so that first use goes inside the scope, and the
factory's `ConfigureTestServices` calls `database.ConfigureServices(services)`. SeoTester's fixture does both
(`SeoTesterWebAppFactory.Boot`), and keeps the app's background services, which `SparkAppRouteHost` removes.

## Porting a RavenDB app

A store-agnostic app names its store in one line of `Program.cs`, has no `Raven.*` type anywhere else, declares its
indexes as `SparkView`s, and runs its tests on the neutral harness. Its production data can stay on RavenDB: porting
changes the code, not the documents.

**SPARK069 marks what is left.** In an application (an `Exe` that declares a `SparkContext`, not a test project), every
use of RavenDB's API is an error, except in a store registration line and in a type that implements `ISparkMigration`.
While a port is under way, suppress it per file in the app's `.editorconfig`, and delete each section as its file is
ported:

```ini
[Services/ReportService.cs]
dotnet_diagnostic.SPARK069.severity = none
```

| RavenDB | Neutral |
|---|---|
| `IAsyncDocumentSession`, `IDocumentStore` | `ISparkSession` (scoped; inject it, never pass it), `ISparkStore` |
| `IRavenQueryable<T>` | `IQueryable<T>` from `session.Query<T>()` |
| `ToListAsync`, `CountAsync`, `FirstOrDefaultAsync`, `AnyAsync`, `SingleAsync` | `session.ToListAsync(query)`, `session.CountAsync(query)`, `session.FirstOrDefaultAsync(query)`, … |
| `Customize(x => x.WaitForNonStaleResults())` | `session.Query<T>(timeout)`, or `store.WaitForConsistencyAsync(session, collections, bound)` |
| `Customize(x => x.NoTracking())` | `session.Evict(entity)` for each result the save must not write back |
| `x.In(a, b)` | `list.Contains(x)`, with the list in a local |
| `Advanced.Patch`, `Increment`, `PatchCommandData` | `session.PatchSet`, `PatchIncrement`, `PatchAppend`, `Patch(id, change)` |
| `PatchByQueryOperation`, `DeleteByQueryOperation` | `session.UpdateWhereAsync<T>(predicate, set => …)`, `session.DeleteWhereAsync<T>(predicate)` |
| `StreamAsync(startsWith:)`, `LoadStartingWithAsync` | `session.StreamStartingWithAsync<T>(prefix)` (`object` sweeps every collection) |
| query `.Include()` | `session.LoadAsync(ids, includePaths)` |
| `.Statistics(out var stats)` | a separate `CountAsync` |
| change vectors, `ConcurrencyException` | `StoreAsync(entity, expectedVersion, id)`, `GetVersion`, `SparkStoreConcurrencyException` |
| `@expires` metadata | `SetExpiry`, or `IExpiring` on the type |
| `BulkInsert` | `StoreAsync` and `SaveChangesAsync`, in batches |
| `GetStatisticsOperation`, `GetCollectionStatisticsOperation` | `ISparkStoreStatistics.GetAsync()`; a type's collection is `store.GetCollectionName(type)` |
| an `AbstractIndexCreationTask` | a `SparkView<TRow>` (below) |
| attachments | Files' store (below) |
| ETL and SyncActions | Replication, on every store ([guide](./guide-cross-module-sync.md)) |

**A native index becomes a view of the same name.** The class `Likes_Count` deployed as the index `Likes/Count`, and
the view `Likes_Count` deploys as `Likes_Count`. RavenDB keeps both names in one folder, so at startup the deployment
deletes the old index, then creates the view, in the same deploy (#716). Delete the native class in the commit that
adds the view, and keep its name: a view under another name leaves the old index indexing for nothing. The view is a
new index, so it builds from scratch. Startup waits for it before the app serves (above, "Views are the indexes"), and
at a few thousand documents that is under a second. A map that RavenDB alone can express, such as a full-text field,
an analyzer or .NET code like `Regex`, cannot be a view: compute that value in .NET and store it.

- **A `[DefaultIndex]` view names its type** when the entity also has `[GenerateIndex]`: `[DefaultIndex(typeof(Profession))]`.
  The generator reads a claim from the marker, and a view's collection is in its `Map` body, which it cannot read. A bare
  marker leaves the generated index marked too, and synchronize reports two claims for the type.
- **A `[GenerateIndex]` entity's queries name its view twin**: `session.Query<VCar, Cars_Overview_View>()` in place of
  `Query<VCar, Cars_Overview>()`. On another store the twin is the view. On RavenDB the native index of the same name
  shadows it, so the twin is never deployed, and the query reads the native index (`Cars/Overview`) with its search
  companions and analyzers. The twin claims the entity's default as the native index does, so the model, and its
  hash, are the same when the app's tests run on another store.
- **A grid over the entities reads them through the view**: `session.Query<Build, Builds_Overview_View>()` returns
  `Build`s, tracked, when the view has a row per build. On RavenDB the view's index answers, so the query makes no
  auto-index; on SQL it is the table, and in memory the collection. A filter on such a query names members the view
  copies under their own names. A view that yields anything else refuses the entity type.
- **A row read through a view is the view's row, never the document.** Its `Id` is lower case on every store, as a
  loaded entity's is. To edit the entities behind some rows, load them: `session.LoadDocumentsAsync<T>(rows.Select(r => r.Id))`.
- **A reference that a view follows with `s.Load<T>(…)` is an `Id<T>`.** On SQL a view loads by the key's own type, and
  a `string` reference is refused at startup. RavenDB stores an `Id<T>` as the same string, so no document changes.
- **A list of `[ValueObject]`s is a child table on SQL**, which a SQL view's row cannot carry. A `[GenerateIndex]` twin
  leaves such a list out (RavenDB's index keeps it, unsearchable), and a row member its view leaves out reads as its
  default. Read the list from the entity.
- **A search needs no full-text field on a view.** The query executor searches a view's string fields with a wildcard
  (`*word*`) on every store, so a concatenated label such as `Description + " (" + Regime + ")"` stays searchable by
  either word. Drop `[Search]` and `FieldIndexing.Search` from the row.
- **.NET code in a map becomes a stored getter.** MintPlayer's `Songs_ByYouTubeId` ran a `Regex` over each URL. Now
  `Song.MediaRefs => [.. Media.Select(…MediaUrl.TryParse…)]` is stored with every save, marked `[IgnoreProperty]` so it
  stays out of the model, and the view fans out over it. Rows saved before the getter existed have no value, so a data
  migration loads and saves them once (`M_202612051200_SongMediaRefs`).
- **A document type that is no persistent object** (a cache, a per-user record, a queue's state) is a root of the
  context marked `[IgnoreProperty]`, or a store with a schema has no table for it:
  `[IgnoreProperty] public IQueryable<UserLike> UserLikes => Session.Query<UserLike>();`. As on an entity's property,
  `[IgnoreProperty]` keeps it out of the model: no model file, no UI. `UseContext` declares its type stored, so the
  context lists every collection the app keeps. What the document holds nested needs nothing: a nested class is a JSON
  column of its table, and a list of `[ValueObject]`s a child table. RavenDB and InMemory need nothing, so nothing fails
  until the app runs on SQL. A library, which has no context, declares its own documents with `AddSparkStoredType<T>()`.

**Attachments become objects in Files' store.** Write them with `ISparkEntityFiles` in the save that stores the
entity, read them from `IFileStore` at `EntityKey(entityId, fileId)`, list them at `EntityPrefix(entityId)` (each with
its `Length`), and delete them with `ISparkEntityFiles.DeleteAsync`, which runs after the commit
([Files](../libs/files/MintPlayer.Spark.Files/README.md)). Off RavenDB the bytes move into place only when the save
commits, through `ISparkSession.AfterSaveChanges`, which app code can use too for work that must follow a commit. On RavenDB
these are still attachments on the entity's document, so existing ones are read as they are, provided the name is a
valid file id: ASCII letters, digits, `_`, `.` and `-`, at most 128, with no `/`. Rename one that is not, in a RavenDB
data migration, with a server-side copy and delete. RavenDB shares the bytes, so nothing is copied.

- **`AddFiles()` is the whole registration**, also for an app that only keeps files of its own, as SeoTester keeps its
  report PDFs. Its upload endpoints answer 404 while the model has no file attribute, and such an app needs no malware
  scanner. On another store it needs a file store: SeoTester takes `files.UseFileSystem(root)` when
  `SeoTester:Files:Root` is set, and RavenDB's attachments otherwise.
- **An app's own data stays on its documents when Files keeps uploads elsewhere.** `services.GetDocumentFileStore()`
  is RavenDB's attachments on RavenDB, whatever store `AddFiles` chose, and that store on SQL. CodeCoverage keeps its
  reports there, while its users' avatar uploads go to S3: the reports never move.

**RavenDB-only work goes in a migration.** Rewriting stored documents, an operation RavenDB alone has: a migration
takes `IDocumentStore?` and skips itself on another store, as the libraries' migrations do:

```csharp
[Inject] private readonly IDocumentStore? raven;
[Inject] private readonly ISparkStore store;

public async Task UpAsync(CancellationToken cancellationToken)
{
    if (raven is null || store.ProviderName != SparkStoreProviders.RavenDb)
        return;
    // RavenDB's API here
}
```

**Values on a SQL store.** Read the tests' failures for these first:
- PostgreSQL reads a `DateTimeOffset` back at offset 0, the same instant (`timestamptz` keeps no offset). Compare
  instants, or keep the offset in a property of its own.
- A `DateTime` reads back as UTC, a `decimal` keeps the column's scale, and a string must fit its column.
- A `[Reference]` `string` becomes `Id<T>?` before a view can join on it ("Ids and references", above). On RavenDB the
  document keeps a plain string, but in canonical form: lower case, from the next save on. A test that compares a stored
  or returned reference with a mixed-case id compares the lower-case one, and a check that an id is *not* shown compares
  without regard to case (`NotContainEquivalentOf`).

**The tests move onto the driver** ("Testing", above). A class derives from `SparkTestDriver<TContext>`, or a base of
the app's own, seeds through `SeedAsync` and asserts through `OpenSession()`. CI then runs it on every store, and that
is where a RavenDB habit shows: the class passes on RavenDB and fails on PostgreSQL. What CodeCoverage's 122 classes
failed on, by cause (#777, `docs/store_neutral_test_driver_PRD.md` D12):
- **An id outside its collection.** A document whose id nested under another's (`Commits/github/1/{sha}/builds/7-1`)
  carries its own collection in front now (`Builds/Commits/github/1/{sha}/builds/7-1`), and a RavenDB data migration
  moves the stored ones with their references and attachments (`M_202612062100_OwnedIdsUnderTheirCollection`). A sweep
  by the old prefix then reads each collection under its own.
- **A test that queries the native index by name.** Query the view twin, as the app does.
- **A reference to nothing.** A reference is a foreign key: seed what it refers to, and store null, never `""`, for
  "no one".
- **Mixed-case fixture ids.** Seed and expect lower-case ids.
- **What `Program` adds.** The driver readies only what the class declares: add in `ConfigureSpark` or
  `ConfigureServices` what `Program` adds that the test reads, such as messaging's stored types or Files.
- **A load of `object`.** `LoadStartingWithAsync<object>` needs a stored type on SQL; load the collection's own type.

A class that tests RavenDB itself (an index definition, a data migration's RQL, attachments, the request cap) moves to
the pinned `RavenSparkTestDriver<TContext>`. A single RavenDB-only case in a neutral class skips elsewhere:
`[SkippableFact]` with `Skip.IfNot(Store.ProviderName == SparkStoreProviders.RavenDb, "…")`.
