# Readings — replication between two apps on PostgreSQL

The replication demo (#756, `docs/apps_store_agnostic_PRD.md` D11): a programme of author readings on **PostgreSQL**,
with a copy of the **SQL demo's** authors (`apps/SqlDemo`). SqlDemo owns the authors; Readings keeps a copy, references
it from its readings, and may change an author's country, which SqlDemo takes. It may not delete an author: SqlDemo
refuses, and the copy comes back with SqlDemo's reason on its page. Both apps, and the registry where they meet, are
PostgreSQL databases: replication needs no RavenDB. Its E2E suite (`tests/MintPlayer.Spark.E2E.Tests/SqlDemo/ReadingsReplicationTests.cs`)
runs the pair end to end.

```
apps/Readings/
├── Readings.Library/   Reading (owned), Replicated/Author (the copy of SqlDemo's authors)
└── Readings/           the host: Program.cs, ReadingsContext, Migrations/PostgreSql, App_Data, ClientApp (Angular)
```

## Running it

Readings needs SqlDemo running beside it, on the same PostgreSQL server. Set up PostgreSQL as
[SqlDemo's README](../SqlDemo/README.md) says ("Running it": the pgpass file or `PGPASSWORD`), then start both:

```bash
cd apps/SqlDemo/SqlDemo && dotnet run --launch-profile https     # https://localhost:5017
cd apps/Readings/Readings && dotnet run --launch-profile https    # https://localhost:5019
```

In Visual Studio, the launch profile "SqlDemo + Readings" (`MintPlayer.Spark.slnLaunch`) starts both.

| Database | Holds | Created |
|---|---|---|
| `SparkSqlDemo` | SqlDemo's books and authors | by SqlDemo, at its first start |
| `SparkReadings` | the readings, the copy of the authors | by Readings, at its first start |
| `SparkModules` | the replication registry: which modules exist, which copies each keeps | by the first app to start |

An author you create in SqlDemo appears under Authors in Readings within seconds. A fresh database has no
administrator: register in each app, confirm the address through the link in its `mail-pickup/` folder, and add
`{ "ClaimType": "group", "ClaimValue": "Administrators" }` to the `Claims` column of the account's `SparkUsers` row.

## How the two apps are wired

| Where | What |
|---|---|
| `Readings.Library/Replicated/Author.cs` | `[Replicated(SourceModule = "SqlDemo", SourceCollection = "Authors")]`: the copy, and which properties it keeps |
| `Program.cs` of both | `spark.AddReplication(...)` with `registry.UsePostgreSql(...)`, from `ConnectionStrings:SparkModules` |
| `appsettings.json` of both | `Spark:Replication`: the module's name and URL |
| SqlDemo's `App_Data/security.json` | the group `Module:Readings`: `Replicate/Authors` and `ReadEdit/Author`, no `New`, no `Delete` |
| Readings' `App_Data/security.json` | its administrators may edit and delete a copy, and SqlDemo decides |

In Development a registered module is trusted without a client certificate (`ClientCertificate:Mode` `Auto`). In
production each module presents a certificate whose thumbprint the registry pinned: see
[the cross-module sync guide](../../docs/guide-cross-module-sync.md).

## Changing the model

As in SqlDemo: change the entity, run `dotnet run -- --spark-synchronize-model` in `apps/Readings/Readings`, and commit
the model JSON with the migration it writes into `Migrations/PostgreSql`.
