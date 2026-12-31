# MintPlayer.Spark

[![Coverage](https://coverage.mintplayer.com/badge/github/MintPlayer/MintPlayer.Spark.svg)](https://coverage.mintplayer.com/github/r/MintPlayer/MintPlayer.Spark)

A low-code web application framework for .NET that eliminates boilerplate code. Inspired by [Vidyano](https://www.vidyano.com/), Spark uses a PersistentObject pattern to replace traditional DTOs, repositories, and controllers with a single generic middleware.

## Key Features

- **Zero DTOs** - Uses `PersistentObject` as a universal data container
- **Zero Boilerplate** - Generic middleware handles all CRUD operations
- **Configuration Over Code** - Entity definitions stored as JSON files, auto-generated from C# classes
- **Dynamic UI** - Angular frontend automatically renders forms and lists based on entity metadata
- **Your choice of database** - RavenDB (indexes), SQL Server or PostgreSQL (tables, EF migrations, SQL views), or in memory, behind one storage abstraction

## Technology Stack

| Component | Technology |
|-----------|------------|
| Backend | .NET 11.0 |
| Frontend | Angular 22 |
| Database | RavenDB 6.2+, SQL Server, PostgreSQL, or in memory ([relational stores](docs/guide-relational-stores.md)) |
| UI Library | @mintplayer/ng-bootstrap |

### RavenDB licences

Spark runs on any RavenDB licence, but some features depend on the edition. **ETL** (used for
cross-module replication, as in the Fleet demo) needs a paid licence in production.

| Edition | Price | Production use | ETL |
|---|---|---|---|
| Developer | Free, renewed every 6 months | No (development and testing only) | Not applicable (no production use) |
| Community | Free, renewed yearly | Yes | None |
| Professional | Paid (quote from sales) | Yes | RavenDB ETL and SQL ETL; OLAP, Elasticsearch, Kafka and RabbitMQ need the P30+ tier |
| Enterprise | Paid | Yes | All ETL types (OLAP, Elasticsearch, Kafka, queues, …) |

Community also caps licence-gated limits that Developer does not (3 cores, 3 subscriptions, a
36-hour minimum for document expiration and refresh), so code that passes against a Developer
licence can still be refused in a Community production. Open-source projects could historically
request a free licence from RavenDB; the current pricing page no longer lists that programme, so
ask RavenDB directly. Details: [RavenDB pricing](https://ravendb.net/buy).

## Create an app

```sh
dnx create-spark-app        # asks for the name, store, sign-in, client and features, then generates the app
```

`create-spark-app` installs the `MintPlayer.Spark.Templates` pack and runs its `spark-app` template. It also runs
`npm install` and the first model synchronization, so the first `dotnet run` starts a working app. Without the tool:

```sh
dotnet new install MintPlayer.Spark.Templates
dotnet new spark-app -n MyApp      # dotnet new spark-app -h lists a switch per feature
```

Inside an app, `spark add entity|actions|custom-action|lookup|index <name>` (`dotnet tool install -g
MintPlayer.Spark.Cli`) writes the file and makes the edits it needs: the context property, the `actions.json` entry,
the `security.json` right, and the model synchronization. Details: [the tools](libs/cli/README.md) and
[the templates](libs/templates/MintPlayer.Spark.Templates/README.md).

## Quick Start (AllFeatures)

The fastest way to get started is with `MintPlayer.Spark.AllFeatures`. Reference this single package and three source-generated methods handle all the wiring:

```csharp
builder.Services.AddSparkFull(builder.Configuration);

var app = builder.Build();

// Spark's commands: --spark-synchronize-model regenerates App_Data/Model, --spark-help lists the rest.
// Building the host opens no database, so the model commands also run in CI.
if (await app.RunSparkCommandIfRequestedAsync(args))
    return;

app.UseRouting();
app.UseSparkFull();
app.MapSparkFull();
```

The source generator discovers your `SparkContext`, `SparkUser`, Actions, Recipients and Custom Actions at compile time — no generic type parameters needed.

Configure individual features via `SparkFullOptions`:

```csharp
builder.Services.AddSparkFull(builder.Configuration, options =>
{
    options.Replication = opt =>
    {
        opt.ModuleName = "Fleet";
        opt.ModuleUrl = "https://localhost:5003";
    };
});
```

See the [AllFeatures documentation](docs/prd/PRD-AllFeatures.md) for details.

### Granular Setup

If you only need a subset of features, use the individual packages directly:

```csharp
builder.Services.AddSpark(builder.Configuration, spark =>
{
    spark.UseContext<MySparkContext>();
    spark.AddActions();
    spark.AddMessaging();
    spark.AddRecipients();
});

app.UseRouting();
app.UseSpark();
app.MapSpark();
```

`app.UseRouting()` must come **before** `app.UseSpark()`: Spark adds middleware that reads endpoint
metadata (`[Authorize]`, `[EnableRateLimiting]`, `[DisableRateLimiting]`), and before routing has run no
endpoint is selected, so that metadata is silently ignored. A build-time analyzer (**SPARK004**) reports
the wrong order, so it surfaces when you compile rather than as behaviour that never happens.

### Define Your Context

```csharp
public class MySparkContext : SparkContext
{
    public IQueryable<Person> People => Session.Query<Person>();
}
```

```bash
# Generate model files
dotnet run --spark-synchronize-model
```

## Project Structure

```
MintPlayer.Spark/
├── libs/
│   ├── spark/
│   │   ├── MintPlayer.Spark/                     # Core framework library (CRUD)
│   │   ├── MintPlayer.Spark.Abstractions/        # Shared interfaces and models, the storage abstraction (ISparkStore)
│   │   ├── MintPlayer.Spark.RavenDB/             # The RavenDB store (UseRavenDb)
│   │   ├── MintPlayer.Spark.SqlServer/           # The SQL Server store (UseSqlServer)
│   │   ├── MintPlayer.Spark.PostgreSql/          # The PostgreSQL store (UsePostgreSql)
│   │   ├── MintPlayer.Spark.Relational/          # What the two SQL stores share (EF Core)
│   │   ├── MintPlayer.Spark.Relational.Design/   # Schema migrations written by --spark-synchronize-model
│   │   └── MintPlayer.Spark.InMemory/            # The in-memory store (UseInMemory)
│   ├── authorization/
│   │   └── MintPlayer.Spark.Authorization/       # Optional auth + group-based access control
│   ├── messaging/
│   │   ├── MintPlayer.Spark.Messaging/           # Durable message bus on any store
│   │   └── MintPlayer.Spark.Messaging.Abstractions/  # Messaging interfaces (IMessageBus, IRecipient<T>)
│   ├── replication/
│   │   ├── MintPlayer.Spark.Replication/         # Cross-module ETL replication
│   │   └── MintPlayer.Spark.Replication.Abstractions/  # Replication interfaces and models
│   ├── subscription_worker/
│   │   ├── MintPlayer.Spark.SubscriptionWorker/  # Background workers over the store's durable subscriptions
│   │   └── MintPlayer.Spark.SubscriptionWorker.Abstractions/
│   ├── cron/
│   │   └── MintPlayer.Spark.Cron/                # Cron-scheduled background jobs (multi-node safe)
│   ├── controllers/
│   │   └── MintPlayer.Spark.Controllers/         # Mount your own MVC controllers inside Spark's pipeline
│   ├── webhooks/
│   │   ├── MintPlayer.Spark.Webhooks.GitHub/     # GitHub webhook integration
│   │   └── MintPlayer.Spark.Webhooks.GitHub.DevTunnel/  # Dev-only: smee.io tunnel + WebSocket client
│   ├── client/
│   │   ├── MintPlayer.Spark.Client/              # Typed HTTP client SDK
│   │   └── MintPlayer.Spark.Client.Authorization/
│   ├── all_features/
│   │   ├── MintPlayer.Spark.AllFeatures/         # All-in-one package (references all + source generator)
│   │   └── MintPlayer.Spark.AllFeatures.SourceGenerators/  # Generates AddSparkFull/UseSparkFull/MapSparkFull
│   ├── source_generators/
│   │   └── MintPlayer.Spark.SourceGenerators/    # Compile-time DI code generation
│   ├── testing/
│   │   ├── MintPlayer.Spark.Testing/             # Provider-neutral test harness: drivers, in-memory host factory
│   │   ├── MintPlayer.Spark.Testing.RavenDB/     # Embedded RavenDB test databases
│   │   ├── MintPlayer.Spark.Testing.SqlServer/   # SQL Server test databases
│   │   └── MintPlayer.Spark.Testing.PostgreSql/  # PostgreSQL test databases
│   ├── socket_extensions/
│   │   └── MintPlayer.Dotnet.SocketExtensions/   # WebSocket read/write helpers
│   ├── circuits/                                 # Simulates electronic circuits: solver, SPICE reader, part models (NuGet and npm)
│   └── node_packages/                            # Angular libraries (@mintplayer/ng-spark, auth entries under ng-spark/auth)
├── tests/                                        # Test projects (unit, source-generator, client, E2E)
├── apps/                                         # Applications: the demos, and CodeCoverage, Mintbeats and others
│   ├── Mintbeats/                                # A music studio in the browser (docs/mintbeats_PRD.md), at mintbeats.mintplayer.com
│   ├── CodeCoverage/                             # The coverage server behind coverage.mintplayer.com (a product, not a demo)
│   ├── DemoApp/                                  # The minimal Spark app: core only, no Authorization, no identity provider
│   ├── Fleet/                                    # Fleet management demo (auth, messaging, replication)
│   ├── HR/                                       # HR demo (auth, messaging, replication)
│   ├── QnA/                                      # Q&A demo (#460: moderation, soft delete, history, mail, account pages)
│   ├── Readings/                                 # Replication on PostgreSQL: a copy of SqlDemo's authors
│   ├── SparkId/                                  # The demo identity provider (HR, Fleet and QnA sign in here)
│   └── SqlDemo/                                  # Spark on PostgreSQL: EF migrations and a SQL view
└── docs/                                         # Documentation (guides, prd/, code-coverage/, codecov/)
```

## Documentation

### Developer Guides

| Guide | Description |
|-------|-------------|
| [Templates](libs/templates/MintPlayer.Spark.Templates/README.md) | `dotnet new spark-app` and its options, the item templates, which versions a template pins, testing the template |
| [spark and create-spark-app](libs/cli/README.md) | `dnx create-spark-app`, `spark new`, and `spark add` for entities, actions, custom actions, lookups and indexes |
| [Getting Started](libs/spark/MintPlayer.Spark/README.md) | PersistentObject pattern, SparkContext, entity definitions, model synchronization |
| [SQL Server & PostgreSQL](docs/guide-relational-stores.md) | Spark on a relational database: `UseSqlServer`/`UsePostgreSql`, a table per stored type, `Id<T>` keys and references, schema changes as EF migrations written by model synchronize, `SparkView`s as SQL views, which capabilities each store offers, and testing on each database |
| [Reference Attributes](docs/guide-reference-attributes.md) | Entity-to-entity links, lookup references, reference selection modals |
| [AsDetail Attributes](docs/guide-asdetail-attributes.md) | Embedded objects, array/collection AsDetail, inline and modal editing |
| [Queries & Sorting](docs/guide-queries-and-sorting.md) | Index-based queries, projections, column sorting, query definitions |
| [Dates & Sort Companions](docs/guide-dates-and-sorting.md) | What you write for a `DateTimeOffset`, why `*Sort` companions are only for `[Search]` strings, and the sorting beliefs that measurement refuted |
| [Full-Text Search](docs/guide-search.md) | What a search term matches, why `[Search]` is not the gate, the breadcrumb narrowing, and why fuzzy search is not offered |
| [Site Search](docs/guide-site-search.md) | One box across every searchable type: the model's `search` block, the generated `Spark_Search` index, hits re-read as the visitor, unambiguous labels, the OpenSearch engine and browser description, and writing a provider |
| [The model hash](docs/model-hash.md) | Why a deployed app refuses to start on a stale model, verifying in CI, merge conflicts, the override, and which library layer moved |
| [JSON schemas](docs/guide-json-schemas.md) | Validation, completion and hover descriptions for the six `App_Data` files, the managed `$schema`, `_` comments, and regenerating them in this repository |
| [Library layers](docs/guide-library-layers.md) | What a referenced library ships in `App_Data` (model, actions, rights, translations, program units) and how your files override it: merge rules, keyed rights and `bindings`, the `libraries` opt-out, `--spark-describe`, the gates |
| [Attribute Grouping](docs/guide-attribute-grouping.md) | Two-level Tabs and Groups layout for entity forms and detail pages |
| [Custom Attribute Renderers](docs/guide-custom-attribute-renderers.md) | Replace default attribute display/editing with custom Angular components |
| [Custom Actions](docs/guide-custom-actions.md) | Custom business operations on persistent objects with UI integration |
| [Concurrent Edits & the 409 Merge](docs/guide-concurrency.md) | The change-vector check on every save, the bare 409, ng-spark's three-way merge (per row by `[ValueKey]`, a dialog for true conflicts only, keep all mine / take all theirs), `conflictDialog.showChangedBy`, no auto-save, why contribution rows are theirs-wins, and what the edit page does with a live push |
| [Live Updates](docs/guide-live-updates.md) | `"live": true` on a type or query: pages and grids that follow the database over one `/spark/live` WebSocket, every push through the same read path and row security, `Spark:Live` configuration, `ISparkLiveNotifier`, app streams (`LiveQueryArgs`), an application's own channels (`ISparkLiveChannel`), the protocol, and `SparkLiveService` |
| [TriggersRefresh & OnRefreshAsync](docs/guide-triggers-refresh.md) | Forms that reshape themselves: toggling required/read-only/visible, rewriting rules, replacing dropdown options as the user types — and why the hook must be idempotent |
| [PO/Query Aliases](docs/guide-aliases.md) | Friendly URLs for entities and queries (`/po/car` instead of `/po/{guid}`) |
| [Program Units & spark-shell](docs/guide-program-units.md) | The server-driven menu (`programUnits.json`, rights-filtered per caller), JSON-only composed virtual PO pages, and the shipped `spark-shell` with its slots |
| [Theming (light / dark / Auto)](docs/guide-theming.md) | The pre-boot script and `<head>` order per app, Auto following the OS live vs a sticky Light/Dark choice, the `bs-theme-mode` cookie and `cookieDomain`, and recolouring through `--spark-shell-*` and `--bs-*` custom properties (not Sass `$*-dark`) |
| [TranslatedString & i18n](docs/guide-translated-strings.md) | Multi-language support for labels, descriptions, and validation messages |
| [Attribute Descriptions](docs/guide-attribute-descriptions.md) | Help text per attribute, rendered as an [i] tooltip; seeded from `[Description]` or `///` summaries on synchronize |
| [Identity & external login](libs/authorization/MintPlayer.Spark.Authorization/README.md) | The optional identity package: ASP.NET Identity on the application's store, OAuth providers, JWT bearer, and the Angular half |
| [Identity provider](libs/identity_provider/MintPlayer.Spark.IdentityProvider/README.md) | Making a Spark app an OpenID Connect provider: the library layer and its two groups, endpoints, options, keys, consent, sessions, and resource servers (`AddSparkResourceServer`, `RequireScope`) |
| [Registering applications (developers)](docs/guide-identity-provider-developers.md) | For developers using a Spark identity provider: becoming a developer, teams and invitations, Development and Live, secrets shown once, scopes and API resources, client authentication, dynamic registration |
| [MCP server (planned)](docs/guide-mcp.md) | Letting AI agents (Claude Code, Codex, Gemini) use your app as the signed-in user: three sign-in setups, `agentPermissions` per app, type and grant, generic and own tools, propose → apply for changes, fencing untrusted text. End users: [Connect an AI agent](docs/guide-mcp-agents.md) |
| [Authorization](docs/guide-authorization.md) | `security.json`: rights, combined actions (no wildcards), the four precedence tiers, and what `Query` without `Read` does to a grid |
| [Row Security](docs/guide-row-security.md) | One access rules class per application: who reaches which rows, hidden attributes, the rules of libraries, and how to verify them |
| [Authentication Schemes & Well-Known Groups](docs/guide-authentication-schemes.md) | Every scheme in the repo, the `anonymous`/`authenticated` groups, what an unauthenticated caller gets, and what happens when authentication fails |
| [Passkeys (WebAuthn)](docs/guide-passkeys.md) | Turning them on, why they are gated separately from `SparkLocalCredentials`, why sign-in takes no username, pinning the relying-party id — and why the ceremony challenge must never reach the client |
| [Controllers](docs/guide-controllers.md) | Mounting your own MVC controllers inside Spark's pipeline, CSRF on endpoints you wrote, `[SparkAuthorize]`, and reusing a row rule outside `/spark` |
| [Manager & Retry Actions](docs/guide-manager-retry-actions.md) | IManager interface, confirmation dialogs, chained retry actions |
| [CORS](docs/guide-cors.md) | Which endpoints a page on another origin may read: Spark's own answer cross-origin by default, a library's and your own do not, and how each opts in or out — plus why the wildcard makes the dangerous configuration unreachable |
| [Rate Limiting](docs/guide-rate-limiting.md) | Opting into the fixed-window limiter, metering your own path prefixes, where the middleware sits, and why a second `UseRateLimiter()` halves your budget |
| [Durable Message Bus](libs/messaging/MintPlayer.Spark.Messaging/README.md) | Messaging on any store with per-handler retry isolation, checkpoint support, and queue isolation |
| [Outgoing mail (MailManager)](docs/guide-outgoing-mail.md) | Transports and why none is silent, Development fail-closed and Mailpit, DNS and the relay container, templates, bulk pacing, bounces and suppression ([package README](libs/mail/MintPlayer.Spark.MailManager/README.md)) |
| [Settings](docs/guide-settings.md) | Admin-changeable feature switches and limits: `SparkSetting<T>` declared in code, stored value over configuration over default, the `settings:administrators` slot, seeding, save validation and the 30 s cache ([package README](libs/settings/MintPlayer.Spark.Settings/README.md)) |
| [Notifications & Web Push](docs/guide-notifications.md) | One `ISparkNotifier` call reaches a user in-app (live over `/spark/live`), by mail and by Web Push, through their channels per organization; the hand-rolled RFC 8291/8292 library, VAPID keys, the push-service allow-list, and the Angular bell and opt-in ([package README](libs/notifications/MintPlayer.Spark.Notifications/README.md), [Web Push README](libs/webpush/MintPlayer.Spark.WebPush/README.md)) |
| [Dashboards](docs/guide-dashboards.md) | Administrator dashboards as live virtual pages: `IDashboardProvider`, the `dashboards:administrators` slot, built-in database statistics and host metrics, history (single-valued RavenDB time series, or sample rows on the other stores), and ng-spark's tile layout with the meter, stat and table renderers ([package README](libs/dashboards/MintPlayer.Spark.Dashboards/README.md)) |
| [Boards](docs/guide-boards.md) | Pages of tiles that each signed-in user arranges: default boards in `App_Data/boards.json`, the `query`, `count`, `persistentObject` and `programUnit` kinds, filtering by rights on every read and save, per-user layouts per column count, and "Pin to dashboard" ([package README](libs/boards/MintPlayer.Spark.Boards/README.md)) |
| [Server-side rendering](docs/guide-ssr.md) | Pages rendered on the server with their data and hydrated in the browser: `AddPrerendering`/`UseSparkPrerendering`, the in-process supplier (same endpoints, same authorization, byte-equal responses), boards on their paths, the development watch build, and the model's `seo` mapping plus `withSeo` for titles, robots, canonical, Open Graph and JSON-LD |
| [Object URLs and languages](docs/guide-object-urls.md) | Every object's canonical `href` and the server's 301 to it, slugs (`"slug": false` per type), a type at its own URL (`"route"` + `sparkObjectRoute`), natural-key URLs through `ISparkEntityRedirect`, and the language in the URL: `?lang`, `withLanguageUrls()`, hreflang tags, sitemap alternates and the link-based language picker |
| [HTML minification](docs/guide-minification.md) | `spark.AddMinification()` minifies the server-rendered page (WebMarkupMin), not the template: the options, why it needs SSR, where it sits between compression and the renderer, and the hydration warning on comment removal ([package README](libs/minification/MintPlayer.Spark.Minification/README.md)) |
| [Quotas](docs/guide-quotas.md) | Per-user limits on custom actions: `[SparkQuota]`, sliding windows whose limits are settings, 429 with `Retry-After`, `ISparkQuotas` for uses decided in code |
| [Share links](docs/guide-share-links.md) | A revocable, anonymous, read-only link to one object: `ISparkShareable`, the declared attributes and child queries a link shows, `ShareLink`/`RevokeShareLink`, the global switch and gates, and ng-spark's shared page |
| [Score renderers](docs/guide-score-renderers.md) | Gauge, threshold bar, trend and delta attribute renderers in ng-spark, configured by options; what CodeCoverage's coverage bar, sparkline and delta are built on |
| [Organizations](docs/guide-organizations.md) | Users in organizations with Owner/Admin/Member/Viewer roles, a personal organization per user, invitations and join requests by mail, and `IOrganizationOwned`: rows reached only by members with the role the action needs; cascade delete and export hooks ([package README](libs/organizations/MintPlayer.Spark.Organizations/README.md)) |
| [Soft Delete](libs/soft_delete/MintPlayer.Spark.SoftDelete/README.md) | `ISoftDeletable`: a delete becomes a mark, deleted rows hidden on every path, restore and purge, the recycle bin |
| [History](libs/history/MintPlayer.Spark.History/README.md) | Revisions from the model on any store, audit stamping, revision reads and revert through the save pipeline, RavenDB's licence limits |
| [Audit fields](docs/guide-auditing.md) | `IAuditCreated` / `IAuditModified` / `IAuditable`, `ISoftDeletable`, `IModeratable`: declare the interface and the members are generated; who stamps them, and which writes are not stamped |
| [Stored logs](docs/guide-logging.md) | `spark.AddLogs()`: what any `ILogger` logs inside a log scope is saved as a `Log` document on any store, readable only by whoever may read its related record; nothing is granted by default ([package README](libs/logging/MintPlayer.Spark.Logging/README.md)) |
| [Moderation](docs/guide-moderation.md) | Votes, reputation, earned privileges as groups, vote-fraud defences, flags, lock/suspend ([package README](libs/moderation/MintPlayer.Spark.Moderation/README.md)) |
| [Contributions](docs/guide-contributions.md) | Per-user versions of a property with latest-wins: `[Contribution]` / `[ContributionSlot]`, the current-document design, withdraw and revert, rights without a `Contribute` verb, moderation, the ng-spark pieces ([package README](libs/contributions/MintPlayer.Spark.Contributions/README.md)) |
| [Cross-Module Synchronization](docs/guide-cross-module-sync.md) | Entity replication between modules with write-back support |
| [Cross-Module mTLS](docs/guide-replication-mtls.md) | Issuing and pinning the client certificates that authenticate one module to another |
| [Subscription Workers](libs/subscription_worker/MintPlayer.Spark.SubscriptionWorker/README.md) | Background processing over the store's durable subscriptions, with retry handling |
| [Cron Jobs](libs/cron/MintPlayer.Spark.Cron/README.md) | Cron-scheduled background jobs, UTC schedules, schedule overrides, multi-node locking through the store's atomic values |
| [Apps & outbound webhooks](docs/guide-apps-webhooks.md) | Signed Standard Webhooks to your users and organizations: `[WebhookEvent]` and the public catalog, publishing in the write's session (keyed for code that runs twice), entity events, owner kinds, retries, ordering and the delivery log; Apps that users install, with installation tokens and granted permissions ([package README](libs/webhooks/MintPlayer.Spark.Apps/README.md)) |
| [Receiving webhooks](docs/guide-webhook-receivers.md) | Typed events from a Spark site's catalog (`spark webhooks generate`), the Spark, ASP.NET Core, .NET and Node receivers, secrets and rotation, answering and deduplicating, and an App's installation token |
| [GitHub Webhooks](libs/webhooks/MintPlayer.Spark.Webhooks.GitHub/README.md) | React to GitHub events via typed messages, with smee.io and WebSocket dev tunneling |
| [GitHub Webhooks — Dev Tunnel](libs/webhooks/MintPlayer.Spark.Webhooks.GitHub.DevTunnel/README.md) | Dev-only: receive real webhook deliveries on localhost via smee.io or WebSocket forwarding from production |
| [Docker Deployment](docs/guide-docker-deployment.md) | Deploy with Docker Compose, RavenDB configuration, Traefik reverse proxy, and the forwarded-headers trust list Spark configures |
| [Data Protection](docs/guide-data-protection.md) | Where the key ring lives (`Spark:DataProtection`), why an unpersisted one refuses to start outside Development, and why an unmounted key folder signs everyone out on redeploy |
| [Testing Harness](libs/testing/MintPlayer.Spark.Testing/README.md) | Test databases on every store (embedded RavenDB, SQL Server, PostgreSQL, in memory), in-memory Spark host factory, antiforgery-aware HTTP client, JSON fixtures, Verify defaults |
| [Testing without a browser — `SparkClient`](libs/client/MintPlayer.Spark.Client/README.md) | Drive a real Spark backend from C# over the same protocol the Angular frontend uses: CRUD, queries, actions, auth. What it covers, what it cannot do yet, and why it will never replace browser tests |
| [`@mintplayer/ng-spark`](libs/node_packages/ng-spark/README.md) | The Angular front end: `provideSpark()`, `sparkRoutes()` and every secondary entry point — panels, soft delete, history, moderation, renderers, client operations, `withSparkTimezone` |
| [`@mintplayer/ng-spark/auth`](libs/node_packages/ng-spark/auth/README.md) | The Angular half of Authorization: `withAuth()`, `sparkAuthRoutes(...)` with `withLocalLogin` / `withRegistration` / `withExternalLogin` / `withPasskeys` / `withAccount()`, the guards and entry points |
| [Designing a PCB in Mercator](docs/guide-mercator-pcb.md) | For users of [Mercator](https://mercator.mintplayer.com), the CAD app in this repository: one project from start to end with videos, from the schematic over three boards and a cable to two enclosures and the files for the maker |
| [Writing music in Mintbeats](docs/guide-mintbeats.md) | For users of Mintbeats, the music studio in this repository: writing notes with the keyboard, mouse or a piano, importing and exporting, writing with others, and sharing a song |

### Reference

- **[HTTP API Specification](docs/Spark-API-Specification.md)** - Every HTTP endpoint (routes, payloads, auth, retry protocol) exposed by the framework. Every path is literal and every call is a `POST`; the type, id and parameters travel in the body
- **[Spark Client API](libs/client/MintPlayer.Spark.Client/README.md)** - The typed .NET client for that protocol, and what it can and cannot test
- **[Spark Library API](libs/spark/MintPlayer.Spark/README.md)** - Detailed API reference and usage guide
- **[Messaging API](libs/messaging/MintPlayer.Spark.Messaging/README.md)** - Message bus API reference
- **[Cron Jobs](libs/cron/MintPlayer.Spark.Cron/README.md)** - Cron-scheduled background jobs: `ISparkCronJob`, schedule overrides, multi-node locking through the store's atomic values
- **Circuit simulation** - Three packages without a dependency on Spark, for .NET and as `@mintplayer/circuit-*` on npm: the [solver](libs/circuits/solver/MintPlayer.Circuits/README.md), the [SPICE reader](libs/circuits/spice/MintPlayer.Circuits.Spice/README.md) and the [models of parts](libs/circuits/models/MintPlayer.Circuits.Models/README.md)
- **[Product Requirements Document](docs/prd/PRD.md)** - Full specification and architecture
- **[Compiler diagnostics](docs/diagnostics.md)** - Every `SPARK*` diagnostic, what raises it, and its code fix
- **[Release notes 11.0.0-preview.91](docs/release-notes-preview-91.md)** - The #460 release: breaking changes, new packages, the operator checklist
- **[Leftovers](docs/leftovers.md)** - What shipped work knowingly did not close: unverified paths, and deferrals with the evidence behind them

## Contributing

### Prerequisites

- [.NET 11.0 SDK](https://dotnet.microsoft.com/download)
- [Node.js 20+](https://nodejs.org/)
- [RavenDB 6.2+](https://ravendb.net/) (local instance or Docker) for the demos; `apps/SqlDemo` and `apps/Readings` need PostgreSQL instead
- IDE: Visual Studio 2025 / VS Code / JetBrains Rider

### Building the Project

The repo is an **Nx 22 workspace** spanning all .NET and Angular projects. Task graph and caching work across both stacks. CI shares build outputs across runs through a self-hosted Nx remote cache — see [Nx remote cache](docs/guide-nx-remote-cache.md) for configuration, token gating, and the cache-poisoning consideration that's relevant if write access to this repo ever expands beyond a single maintainer.

```bash
# Clone the repository
git clone https://github.com/MintPlayer/MintPlayer.Spark.git
cd MintPlayer.Spark

# Install JS dependencies (once; npm workspaces for all ClientApps and libraries)
npm install

# Build everything the Nx graph knows about (.NET + Angular, cached)
npx nx run-many -t build

# Or just what's changed since the last green main
npx nx affected -t build
```

Individual projects:

```bash
# Build a specific .csproj
npx nx build Fleet

# Build an Angular library (ng-packagr)
npx nx build @mintplayer/ng-spark

# Visualize the graph
npx nx graph
```

### Running the Demo Application

F5 from Visual Studio or plain `dotnet run` still works — each demo's `Program.cs` uses `MintPlayer.AspNetCore.SpaServices.UseAngularCliServer`, which spawns `npm run start` in `ClientApp/`. That script now delegates to `nx run <app>:serve`, so Nx orchestrates the dev-server behind the scenes:

```bash
# Start RavenDB (using Docker)
docker run -d -p 8080:8080 -e RAVEN_Security_UnsecuredAccessAllowed=PublicNetwork ravendb/ravendb

# Run the demo application
cd apps/DemoApp/DemoApp
dotnet run
```

The application will be available at `https://localhost:5007` (`--launch-profile https`).

The other demos run the same way, each from its own project directory:

| Demo | Directory | Host | Shows |
| --- | --- | --- | --- |
| DemoApp | `apps/DemoApp/DemoApp` | `https://localhost:5007` | the minimal Spark app: core only, no Authorization, no identity provider |
| Fleet | `apps/Fleet/Fleet` | `https://localhost:5003` | authentication, messaging, replication (with HR), a resource server for SparkId's machine tokens |
| HR | `apps/HR/HR` | `https://localhost:5005` | authentication, replication (with Fleet) |
| QnA | `apps/QnA/QnA` | `https://localhost:5009` | the #460 packages: Moderation, SoftDelete, History, MailManager, the account pages — see [apps/QnA/README.md](apps/QnA/README.md) |
| SparkId | `apps/SparkId/SparkId` | `https://localhost:5011` | the identity provider: HR, Fleet and QnA sign in here ("Spark Identity" on their sign-in pages) |
| Mintbeats | `apps/Mintbeats/Mintbeats` | `https://localhost:5023` | a music studio: songs shared by role, a link to play, an instrument bank folder ([docs/mintbeats_PRD.md](docs/mintbeats_PRD.md)) |

**Docker image (DemoApp).** DemoApp is the only demo with a Dockerfile. Build it from the repository root, since it needs the whole workspace as context:

```bash
docker build -f apps/DemoApp/DemoApp/Dockerfile -t demoapp .
```

The image listens on 8080 as the non-root `app` user. Outside Development, Spark refuses to start unless the Data Protection key ring is persisted, so mount a volume at `/var/lib/demoapp/dataprotection-keys` and pass `-e Spark__DataProtection__KeysPath=/var/lib/demoapp/dataprotection-keys` (or pass `-e Spark__DataProtection__Storage=Store` instead). Point it at a database with `-e Spark__RavenDb__Urls__0=http://<host>:8080`.

> **RavenDB note:** the demos connect to `http://localhost:8080` (`appsettings.json` → `Spark:RavenDb:Urls`). If you point them at a **standalone/local RavenDB** instead of the Docker container above, make sure its `PublicServerUrl` is `http://localhost:8080` — *not* `http://host.docker.internal:8080`. RavenDB advertises `PublicServerUrl` through its cluster topology and the client routes **all** subsequent requests there (caching it under `apps/**/bin/**/*.raven-cluster-topology`); a `host.docker.internal` value the host can't reach makes every request fail with `ServiceUnavailable`. `host.docker.internal` is only correct when a *container* must reach a host-installed database.

#### Running multiple modules together (SlnLaunch)

The cross-module demos (HR + Fleet, which replicate data to each other) are launched together with the [`MintPlayer.SlnLaunch`](https://www.nuget.org/packages/MintPlayer.SlnLaunch) dotnet tool, driven by the `MintPlayer.Spark.slnLaunch` profile in the repo root:

```bash
dnx MintPlayer.SlnLaunch        # runs the "HR + Fleet" profile
```

Use **10.0.1+**, which builds the projects sequentially before launching them in parallel (earlier versions could fail intermittently because the concurrent `dotnet run` builds raced on the MSBuild server pipe / shared output DLLs). The ASP.NET hosts come up on:

| Module | Host (Spark API + app) |
| --- | --- |
| Fleet | `https://localhost:5003` |
| HR | `https://localhost:5005` |

> The `/spark/*` endpoints live on the **host** port above. Each host also spawns its own Angular dev server on a separate random port (printed as `➜ Local: http://localhost:<port>/`); hitting that dev-server port directly serves `index.html` for every path, so a request like `/spark/program-units` looks like a 404. Always use the host port for API/middleware requests.

**Library HMR:** edit any file under `libs/node_packages/ng-spark/**` (auth entries included) while a demo is running — changes reflect in the browser without a restart, with component state preserved. Libraries are consumed as **source** during dev (tsconfig path aliases resolve directly to `.ts` files). The ng-packagr `build` target on each library produces the publishable dist for `npm publish`; dev never consumes dist.

### Model Synchronization

When you modify entity classes, regenerate the JSON model files:

```bash
cd apps/DemoApp
dotnet run --spark-synchronize-model
```

This updates files in `App_Data/Model/` based on your SparkContext properties, and writes
`App_Data/modelHashes.json` — a fingerprint of the entity classes those files were generated from.

> **A deployed application refuses to start when that fingerprint does not match.** Change an entity
> and forget to re-run synchronization, and the app fails at startup rather than serving a model that
> no longer describes its classes — which otherwise surfaces as missing columns and values silently
> dropped on save. In Development it warns instead, since drift there is normal while you are editing.
>
> Commit `App_Data/modelHashes.json` along with `App_Data/Model/`. See **[docs/model-hash.md](docs/model-hash.md)**
> for what the hash covers, how to verify it in CI with `--spark-verify-model`, how to resolve a merge
> conflict on it, and the emergency `SPARK_MODEL_HASH_OVERRIDE` escape hatch.

#### Upgrading an existing application

`modelHashes.json` did not exist before `10.0.0-preview.51`, and the startup check fails closed on a
missing one — so an application upgrading from an earlier preview will **not start in production**
until it has been generated. The API changes below are compile errors and cannot be deployed by
accident; this one is not, so do it first.

1. `dotnet run --spark-synchronize-model`
2. Commit the new `App_Data/modelHashes.json` **and** the regenerated `App_Data/Model/*.json` — model
   attributes are now written in name order, which reorders existing files once.
3. Move model synchronization from the middleware to the builder phase, before `builder.Build()`:

   ```csharp
   // before
   app.UseSpark(o => o.SynchronizeModelsIfRequested<MyContext>(args));

   // after: one line after Build() runs every Spark command; needs no database, so it also runs in CI
   var app = builder.Build();
   if (await app.RunSparkCommandIfRequestedAsync(args))
       return;
   ```

4. `app.UseSparkFull(args)` becomes `app.UseSparkFull()`.

#### Excluding a property with `[IgnoreProperty]`

Every public read/write property becomes a model attribute. To keep one out of the model, mark it
`[IgnoreProperty]`:

```csharp
public class Person
{
    public string? Id { get; set; }
    public string FirstName { get; set; } = string.Empty;

    [IgnoreProperty]                       // stored by RavenDB, invisible to Spark
    public string InternalToken { get; set; } = string.Empty;
}
```

The property stays an ordinary CLR property and is still persisted. Spark excludes it from the
generated model JSON, from the `PersistentObject` in both directions, from `[Reference]` includes,
from replication (both the payload and the list of fields the owner module may write), and from the
generated `AttributeNames` constants. It applies on embedded/value-object types too.

A computed get-only property is already excluded and needs no attribute — as is a property named
`Id`, which is the document id.

Two things to know:

- **Ignoring an existing property discards its model settings.** The next synchronize removes the
  attribute block from the committed model file, along with its id, translated label, rules,
  renderer and group. Re-adding the property later regenerates it with a new id.
- **Ignoring the last property that referenced an embedded type leaves that type's model file
  behind.** Only projection files are cleaned up automatically; delete an orphaned
  `App_Data/Model/{Type}.json` by hand.

- **The exclusion is only as fresh as the synchronized model.** Inbound writes (including
  cross-module replication) are refused because the attribute is absent from
  `App_Data/Model/`, not by a runtime attribute check. If you add `[IgnoreProperty]` to a
  property that was already in the model and don't re-run synchronize, the old attribute is
  still there and still writable. Re-synchronize and commit the result.
- **It does not filter your ETL script.** `[Replicated(EtlScript = "…")]` is developer-authored
  JavaScript that Spark copies verbatim to RavenDB — nothing derives it from your properties. If
  a field must not leave the source module, leave it out of the script yourself.

Note that `[JsonIgnore]` does **not** do this — model synchronization does not read serialization
attributes.

⚠️ A build-time analyzer for this was planned as **SPARK003** and never shipped — the id is retired
and no such check exists, so a `[Breadcrumb]` template naming an ignored property surfaces only when
you next synchronize. See [docs/diagnostics.md](docs/diagnostics.md) for the diagnostics that do
exist.

### Contribution Workflow

1. **Fork** the repository
2. **Create a feature branch** from `master`
   ```bash
   git checkout -b feature/your-feature-name
   ```
3. **Make your changes** following the coding standards below
4. **Test** your changes with the demo application
5. **Commit** with clear, descriptive messages
6. **Push** to your fork
7. **Open a Pull Request** against `master`

### CI checks

A pull request must pass these before merging.

[`pull-request.yml`](.github/workflows/pull-request.yml), job `pull-request`:
- **Build affected projects** — `nx affected --target=build`, .NET and Angular.
- **Type-check the npm packages' specs** — `tsc --noEmit` on ng-spark's `tsconfig.spec.json` (auth entries included) (vitest does not type-check, and ng-packagr skips specs).
- **Verify the Spark apps** — `--spark-verify` for every app: the model, the security baseline (`securityPosture.txt`), the access rules and every other startup check.
- **Verify a changed package was version-bumped** — every touched `libs/` package must carry a new version.
- **Run tests** — `nx run-many --target=test`: all .NET test projects (including E2E) and vitest.
- **Verify coverage report paths**, then upload coverage to coverage.mintplayer.com.

`pull-request.yml`, job `coverage-upload action`: builds, verifies and smoke-tests the bundled upload action.

[`code-coverage-image-check.yml`](.github/workflows/code-coverage-image-check.yml): builds the production CodeCoverage Docker image (no push) when a change could affect it, so a broken Dockerfile fails the PR instead of the production deploy.

[`demo-images-check.yml`](.github/workflows/demo-images-check.yml): builds the DemoApp Docker image (no push) when a change touches DemoApp or its library closure, so the demo Dockerfile cannot silently rot. Its path filter mirrors the Dockerfile's csproj COPY list; update both together.

### Publishing a new package

Packages release by themselves after a merge, from `dotnet-build-master.yml`, without a stored key: npm and nuget.org trust that workflow
(*trusted publishing*). Both refuse a package name they don't know yet, so a maintainer sets up a **new** package by hand, **before its pull
request is merged**. Leave the version in the repository at `0.0.0-PLACEHOLDER`; the release job replaces it.

**npm** (each package):

1. Build the package, copy its `dist` folder to a place outside the repository, and set `"version": "0.0.1"` in the copy's `package.json`.
2. Publish the copy. npm offers a trusted publisher only for a package that exists.
   ```bash
   npm login --registry https://registry.npmjs.org
   npm publish <the copied folder> --access public --registry https://registry.npmjs.org
   ```
   npm first shows a version `0.0.0-stage`. That is its own stub while it processes the upload; `0.0.1` follows within minutes.
3. Open `https://www.npmjs.com/package/<name>/access`, choose **GitHub Actions** under *Trusted Publisher*, and fill in:

   | Field | Value |
   |---|---|
   | Organization or user | `MintPlayer` |
   | Repository | `MintPlayer.Spark` |
   | Workflow filename | `dotnet-build-master.yml` |
   | Environment name | *(empty)* |
   | Allow npm publish | checked |
   | Allow npm dist-tag | not checked |

4. Choose **Set up connection** and confirm with your security key. Do one package at a time: with two confirmations open at once, neither was saved.
5. Reload the page. It must show the repository and *Pending validation*. **The first release from CI has to follow within two days**, or the
   configuration expires, so do this shortly before the merge.

**nuget.org** (only for a package id that no pattern covers yet): add a pattern to the policy *MintPlayer.Spark publish-release* at
<https://www.nuget.org/account/trustedpublishing>. **Its Edit form does not show the present patterns:** enter all of them again
with the new one, and compare after a reload. The list, and the rest of the policy, are in [NuGet trusted publishing](docs/nuget_trusted_publishing.md).

The new package also goes into `dotnet-build-master.yml`: an npm package in the build's `--projects` and in the `packages` artifact.

### Coding Standards

- Follow [C# coding conventions](https://docs.microsoft.com/en-us/dotnet/csharp/fundamentals/coding-style/coding-conventions)
- Use nullable reference types (`<Nullable>enable</Nullable>`)
- Use `[Register]` and `[Inject]` attributes from MintPlayer.SourceGenerators for DI
- Add XML documentation comments to public APIs
- Keep methods focused and testable

### Project Guidelines

- **MintPlayer.Spark** - Core library, no application-specific code
- **MintPlayer.Spark.Abstractions** - Interfaces and models shared across projects
- **apps/DemoApp** - The minimal Spark app (core only); new features land in the other demos
- **apps/DemoApp.Library** - Example of shared entity definitions

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
