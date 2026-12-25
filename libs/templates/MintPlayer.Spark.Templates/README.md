# MintPlayer.Spark.Templates

`dotnet new` templates for [MintPlayer.Spark](https://github.com/MintPlayer/MintPlayer.Spark).

```
dotnet new install MintPlayer.Spark.Templates
dotnet new spark-app -n MyApp
cd MyApp
dotnet run --project MyApp
```

`dotnet run` is the whole command: the first build runs `npm install` in `MyApp/ClientApp`, and in Development the
host starts the Angular dev server itself and proxies it. Node.js must be installed (not with `--no-client`).

`dnx create-spark-app` does the same with questions instead of switches: it refuses combinations the template cannot
build, checks RavenDB and the OIDC authority, and runs `npm install` and the first model synchronization
([the tools](https://github.com/MintPlayer/MintPlayer.Spark/blob/master/libs/cli/README.md)).

**On SQL Server or PostgreSQL, synchronize once before the first start.** The schema is a migration, which
`--spark-synchronize-model` writes into `MyApp/Migrations/<Provider>`. The app applies it at startup, creating the
database first. `spark new` runs it for you. After `dotnet new`, run it yourself:

```
dotnet run --project MyApp --no-launch-profile -- --spark-synchronize-model
dotnet run --project MyApp
```

Without that step, the first start writes the model, then stops: it names the tables no migration covers. The
connection string is `ConnectionStrings:Spark` in `appsettings.json`: LocalDB for SQL Server, `localhost:5432` for
PostgreSQL ([SQL Server and PostgreSQL](https://github.com/MintPlayer/MintPlayer.Spark/blob/master/docs/guide-relational-stores.md)).

## `spark-app`

A Spark host, an entity library and an Angular client, plus a test project. The template pins every Spark package in
`Directory.Packages.props`, at the versions released with it.

`MyApp.Tests` runs on the store you chose. Its tests derive from `SparkTestDriver`, which gives each test its own
database. `SparkEndpointFactory` boots the app in process. The project references the testing package for its store,
and that package provides the server:

| Store | Server |
|---|---|
| RavenDB | An embedded server, which needs a RavenDB licence. Set `RAVENDB_LICENSE` to the licence JSON or to its file's path, or put `raven-license.log` next to the solution (it is in `.gitignore`). |
| SQL Server | `SPARK_TEST_SQLSERVER` (a connection string without a database), else LocalDB on Windows, else a Testcontainers container. |
| PostgreSQL | `SPARK_TEST_POSTGRESQL`, else an embedded PostgreSQL that starts once and is reused. |
| In memory | None. |

The solution file follows your tools. `dotnet new` writes `MyApp.slnx`. Visual Studio, Rider and C# Dev Kit create
the solution themselves, in the format their own settings choose (`.sln` or `.slnx`).

| Option | Values | Default | Notes |
|---|---|---|---|
| `--store` | `RavenDB`, `SqlServer`, `PostgreSql`, `InMemory` | `RavenDB` | The OpenSearch engine needs RavenDB. |
| `--auth` | `none`, `authorization`, `oidc` | `none` | Accounts and security.json groups; `oidc` adds an external provider. |
| `--oidc-authority` | URL | | Required with `--auth oidc`. |
| `--no-client` | | off | The API host only. |
| `--migrations` | | on | Includes a sample seed migration. |
| one switch per feature | | off | `dotnet new spark-app -h` lists them, each with the store it needs. |

A RavenDB-only option has no effect with another store. A feature switches on the features it needs.

## Versions

The pack releases together with the Spark packages: each release of a package the template pins also releases the
template, which then pins the new version. `spark` and `create-spark-app` release with it at the same version, and
install the template at their own version.

The pack's major follows .NET, like every Spark NuGet package (`11.x` targets `net11.0`). The Angular client inside
it follows `@mintplayer/ng-spark`, so moving the client to a new Angular major is a **minor** release of the
template. Its release notes say so.

## Item templates

Run each one in the project directory it belongs to. It writes one file into that project's conventional folder, in
the namespace `<RootNamespace>.<Folder>` (`--namespace` overrides the root).

| Template | Run it in | Writes |
|---|---|---|
| `dotnet new spark-entity -n Invoice` | `MyApp.Library` | `Entities/Invoice.cs` |
| `dotnet new spark-lookup -n InvoiceStatus` | `MyApp.Library` | `LookupReferences/InvoiceStatus.cs` |
| `dotnet new spark-actions -n Invoice` | `MyApp` | `Actions/InvoiceActions.cs` |
| `dotnet new spark-custom-action -n Approve --entity Invoice` | `MyApp` | `CustomActions/ApproveAction.cs` |
| `dotnet new spark-index -n Invoice` | `MyApp` | `Indexes/Invoices_Overview.cs`: a `SparkView`, on every store |

An item edits no JSON file. The doc comment of the file it writes lists what else is needed (the context property,
the `actions.json` entry, the `security.json` right, `--spark-synchronize-model`), with your names filled in.

## Testing the template

The template is tested locally, not in CI. Run this from the repository root before you merge a change to the
template, `features.json`, or a library the template references:

```
node tools/template-matrix.mjs
```

It packs every package the template pins from the current commit into a local feed, then generates every variant
(minimal on each store, defaults, OIDC, all features on, and each feature alone). Each variant is restored from that
feed only and built, then run with `--spark-synchronize-model`, `--spark-synchronize-security` and `--spark-verify`. On SQL Server and PostgreSQL
it is built again after synchronize, which compiles the migration synchronize wrote. The defaults variant and the
PostgreSQL one also get every item template. Each distinct Angular client is built once, against one shared `node_modules`. It takes about 11 minutes,
and needs no RavenDB server.

| Option | Effect |
|---|---|
| `--only Defaults,AllOn` | Only these variants (names are printed in the summary). |
| `--no-client` | Skip the Angular builds. |
| `--ng-spark <tgz>` | Build the clients against an `npm pack` of the local `@mintplayer/ng-spark` instead of the released one. |
| `--parallel <n>` | Variants built at once (default 4). |
| `--out <dir>` | Where the variants and logs go (default: `spark-template-matrix` in the temp folder). |

A failing step names its log in `<out>/logs/`.
