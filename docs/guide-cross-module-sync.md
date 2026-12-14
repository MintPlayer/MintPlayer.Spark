# Cross-Module Replication

A Spark module can keep a copy of another module's data: the **Fleet** module owns Cars, and the **HR** module keeps a copy
of them to show and edit beside its own data. The owner feeds every change to the copy, and an edit of the copy goes back
to the owner. It works on every store (#766): between two RavenDB modules through RavenDB ETL when the licence has it,
and otherwise over HTTP, a SQL module included.

The design, its decisions (D1–D19) and the measurements behind them are in
[replication_any_store_PRD.md](./replication_any_store_PRD.md). Securing the calls between modules is
[guide-replication-mtls.md](./guide-replication-mtls.md).

## The parts

| Part | What it does |
|---|---|
| **The registry** | A small store every module shares. Each module registers there at startup: its name, URL, certificate thumbprint, and the copies it keeps. The owner reads its consumers there; nobody configures a peer. |
| **The feed** (owner → consumer) | Through RavenDB ETL when both modules run on RavenDB and the owner's licence has ETL, otherwise as JSON deltas over HTTP. The owner chooses per consumer, and switches when one stops working (below). |
| **The write-back** (consumer → owner) | An edit of the copy is saved locally at once and sent to the owner afterwards. The user never waits for the owner. |
| **Reconciliation** | The owner compares digests of its rows with the copy's, and re-sends what differs: at first sight of an HTTP consumer, after a restart, every hour, and on demand. It sends a row as it is at that moment, so an edit made during the comparison is never undone. |

Both directions travel through [Messaging](../libs/messaging/MintPlayer.Spark.Messaging/README.md), in the module's own store: a change is enqueued in the
same commit as the write that made it, so a crash never loses one, and changes to one row that wait together are merged
into one. Every module that uses Replication therefore adds Messaging too, and starting without it fails with a message
that says so.

## Step 1: The registry and the module's identity

```json
// appsettings.json of the HR module
"Spark": {
  "Replication": {
    "ModuleName": "HR",
    "ModuleUrl": "https://hr.example.com",
    "ClientCertificate": { "Thumbprint": "…", "CertificateFile": "…", "CertificatePassword": "…" },
    "Registry": { "Urls": [ "http://raven:8080" ], "Database": "SparkModules" }
  }
}
```

```csharp
// Program.cs of every module
builder.Services.AddSpark(spark =>
{
    // …
    spark.AddMessaging();
    spark.AddReplication(opt =>
    {
        opt.AssembliesToScan = [typeof(HR.Replicated.Car).Assembly];
        opt.UseRegistry(registry => registry.UseRavenDb(raven => builder.Configuration.GetSection("Spark:Replication:Registry").Bind(raven)));
    });
});
```

- `AddReplication` binds `Spark:Replication`; the callback sets what configuration can't express.
- **The registry is any store**: `registry.UseRavenDb(…)`, `registry.UseSqlServer(…)` or `registry.UsePostgreSql(…)`. Only its
  compare-and-swap values are used, so a SQL registry needs Spark's framework tables and nothing else. Every module points
  at the same one; a module's own store can be of another type. `apps/SqlDemo` and `apps/Readings` are a pair on PostgreSQL
  with the registry on PostgreSQL too:
  `registry.UsePostgreSql(pg => pg.ConnectionString = builder.Configuration.GetConnectionString("SparkModules"))`.
- `UseInMemoryRegistry()` shares a registry between the modules of one process: for tests only.
- `AssembliesToScan` is where the module's `[Replicated]` copies are. Without it, the entry assembly is scanned.

| Option | Default | Meaning |
|---|---|---|
| `AllowEtl` | `true` | Whether this module, as owner, may feed a RavenDB consumer through ETL. |
| `FeedCheckInterval` | 30 s | How often the owner re-reads the registry, checks its ETL tasks and decides each consumer's mode. |
| `ReconcileInterval` | 1 h | How often the owner reconciles each consumer. |
| `EtlUnhealthyBeforeSwitch` | 2 min | How long an ETL task must fail before the owner falls back to HTTP for that consumer. |
| `EtlHealthyBeforeSwitch` | 10 min | How long ETL must be possible again before the owner switches back to it. |
| `HttpTimeout` | 30 s | The timeout of a call to another module. |

## Step 2: Declare the copy

In the consumer module, the copy is a class marked `[Replicated]`. The class **is** the projection: each member holds the
source property of the same name, or the one `[ReplicatedFrom]` names. The copy holds nothing else; data of the consumer's
own goes in a companion type that references the copy.

```csharp
// HR.Library/Replicated/Car.cs
[Replicated(SourceModule = "Fleet", SourceCollection = "Cars")]
public partial class Car
{
    public Id<Car> Id { get; set; }
    public string LicensePlate { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;

    [ReplicatedFrom("Year")]
    public int BuildYear { get; set; }
}
```

- The copy lives in the **source collection**: the owner writes into the collection of that name. Name the class after the
  source type, or leave `SourceCollection` out.
- Add the copy to the consumer's model like any entity (`--spark-synchronize-model`). Its users see and edit it as their own.
- **Values must survive the trip.** A copy on another store type must hold every value the owner can produce: a `DateTime`
  reads back as UTC from SQL, a decimal keeps its scale only if the column has it, a string fits the column's length. Guid
  ids (`cars/<32 hex>`) are the same on every store; a RavenDB owner with integer ids produces ids with a node tag, which a
  SQL copy can't hold. Reconciliation reports a row it has to repair twice in a row as a **fidelity error** on the pair.
- The owner checks that every source property a copy names exists, and records the error on the pair if one doesn't: it
  then feeds that copy nothing until it is fixed.

## Step 3: Let the consumer copy and write back

The owner decides, in its own `security.json`, what a module may copy and change. A module signs in as the group
`Module:{name}`:

```json
"groups": { "b0000001-0000-0000-0000-000000000001": "Module:HR" },
"rights": [
  { "key": "…", "resource": "Replicate/Cars", "groupId": "b0000001-0000-0000-0000-000000000001", "isDenied": false },
  { "key": "…", "resource": "ReadEditNew/Car", "groupId": "b0000001-0000-0000-0000-000000000001", "isDenied": false }
]
```

- **`Replicate/{collection}`** lets the module keep a copy of that collection. Without it the owner feeds the module
  nothing of it, and records why on the pair.
- **`Edit`, `New`, `Delete`** on the entity let the module write back. A write-back the module may not make is refused.

## How a write-back travels

1. The user edits the copy. The consumer saves it at once and, in the same commit, enqueues the change: the attributes the
   user changed, each with the value it replaced (its **base**).
2. The consumer sends it to the owner's `POST /spark/sync/apply`, signed with its certificate.
3. The owner applies it through its own save pipeline, as the editing user (its interceptors stamp them), and drops every
   attribute whose value equals its base: the user didn't change it, and the owner may have since.
4. The owner feeds the result back like any change of its own.

While a write-back is on its way, the copy keeps the user's value: an incoming change of the owner leaves the attributes
with an unacknowledged write-back alone, so neither an echo of an older write nor reconciliation reverts the edit. Two
modules editing the same attribute end on the edit that reached the owner last.

**A write-back can be refused**: the owner's rules reject it, the module lacks the right, or the row no longer exists. The
owner then sends its own row back at once, and the consumer:

- reverts the copy to it;
- records the refusal, which shows on the row as a warning until a later write-back of it is accepted;
- calls every registered `ISparkReplicationEvents.OnWriteBackRefusedAsync`, for example to tell the user who made the edit.

Any other failure is retried until it goes through: nothing is dropped.

## How the owner feeds a consumer

| | ETL | HTTP |
|---|---|---|
| When | Both modules on RavenDB, the owner's licence has ETL, `AllowEtl` | Every other pair |
| What travels | RavenDB replaces the copy's whole document | The attributes the write changed (a full row at first sight) |
| A pending write-back | May be reverted briefly by an owner edit of the same row, until the write-back lands (D19) | Never reverted (above) |

The owner keeps one ETL task per consumer (`spark-etl-{consumer}`) with one script per copy, and removes the tasks of
consumers that are gone. When a task fails for `EtlUnhealthyBeforeSwitch`, or keeps needing repairs, the owner falls back to
HTTP for that consumer and reconciles; it switches back once ETL has been possible for `EtlHealthyBeforeSwitch`. The pair's
state, mode and errors are in the registry (`spark-replication/pairs/{owner}/{consumer}`).

Reconciliation runs on demand through `ISparkReplicationControl.ReconcileNowAsync()`.

## Endpoints

All three authenticate the calling module by its certificate ([mTLS guide](./guide-replication-mtls.md)).

| Endpoint | On | For |
|---|---|---|
| `POST /spark/sync/apply` | the owner | write-backs |
| `POST /spark/replication/apply` | the consumer | the owner's changes over HTTP |
| `POST /spark/replication/digest` | the consumer | reconciliation's digests |
