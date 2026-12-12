# Spark Apps & outbound webhooks — PRD and plan (#691)

Status: **M0 done (2026-11-18)**: spike verdicts are in §5, and the decisions they changed are D10, D12, D14–D20.
The owner answered every open question on 2026-11-18 (D21–D24).

## 0. RESUME HERE (kept current for context compaction)

**Owner mandate (2026-11-18):** "run all the spikes, and implement all milestones. Include the necessary tests. You can use the
codecoverage MCP."

The work goes on branch `feat/691-apps-webhooks`, in ONE PR (D13). Commit and push per milestone. Rules that apply:
- No local test sweeps. Run only the single test class being written (red, then green). CI is the gate.
- After all checks have run, ask the codecoverage MCP about patch coverage.

| Milestone | State | Commit | Notes |
|---|---|---|---|
| M0 spikes S1–S8 | ✅ | 615aebb98, 8c1ca6005 | S9 runs inside M3 |
| M1 receiver core + AspNetCore + Ed25519 | ✅ | (see git log) | 17 tests in `tests/MintPlayer.Webhooks.Tests`. v1 interop both ways with the official `StandardWebhooks.Webhook` (API: `new Webhook(secret)`, `.Sign(id, DateTimeOffset, payload)` → `"v1,…"`, `.Verify(payload, WebHeaderCollection)`, which throws). The v2a spec vector is reproduced byte for byte |
| M2 Apps skeleton + catalog | ✅ | (see git log) | `libs/apps/MintPlayer.Spark.Apps`. Catalog snapshot test with 2 events (`WebhookDeliveryTests`) |
| M3 direct webhooks + delivery engine (+S9 ordering) | ✅ | (see git log) | 21 tests in `tests/MintPlayer.Spark.Tests/Apps/` (`AppsTestHost`, `WebhookDeliveryTests`, `WebhookOrdering*Tests`), all green locally. As built: D14a, D25–D28. Not yet registered in any app, so CsrfSurfaceTests and the route snapshot don't move until M9 |
| M4 Apps registration | ✅ | (see git log) | 6 tests in `Apps/SparkAppTests.cs`, green locally. Webhook classes re-run green (21). As built: D29 |
| M5 installations + tokens | ✅ | (see git log) | 4 tests in `Apps/AppInstallationTests.cs`, green locally. As built: D30 (one grant per installation; D16's second seam dropped). The IdP gained `IOidcClientCredentialsContributor`, `GenerateAccessToken(extraClaims:)` and `OidcMachineClients.CreateGrantAsync/WithdrawGrantAsync` |
| M6 entity lifecycle events | ✅ | (see git log) | 2 tests in `Apps/EntityWebhookEventTests.cs`. As built: D31 (thin, durable after-commit, deterministic webhook-id) |
| M7 Angular `@mintplayer/ng-spark/apps` | ✅ | (see git log) | 22 vitest specs in `libs/node_packages/ng-spark/apps/**` (service, route feature, webhooks + deliveries, App form, install + installations), green. `ngc` clean. As built: D32 (SparkId hosts the pages, `withSparkApps()`, `x-spark-permissions`, the `apps` translation layer). SparkId's route snapshot, `modelHashes.json` and `securityPosture.txt` regenerated |
| M8 receivers: codegen CLI, Spark receiver, npm | ✅ | (see git log) | 4 tests in `Apps/WebhookReceiverRoundTripTests.cs` + 14 vitest specs in `libs/node_packages/webhooks-receiver`, green. As built: D33. CI: the npm package joins the "Angular suites" job; `dotnet-build-master.yml` builds and publishes it |
| M9 CodeCoverage dogfood | ✅ | (see git log) | `CoverageWebhooksTests` (6), `IngestionJobsTests` + `RegistrationInventoryTests` (35 together), keyed publish in `WebhookDeliveryTests`. As built: D34. Setting `CodeCoverage:Webhooks:Enabled`, off |
| M10 docs, goldens, snapshots, PR | ✅ | (see git log) | `docs/guide-apps-webhooks.md`, `docs/guide-webhook-receivers.md`, README guide rows, Apps + ng-spark READMEs. Goldens (`SparkTranslationLayersTests`, `SparkLayersGoldenTests`) and route snapshots (Spark, SparkId, CodeCoverage) + CodeCoverage `CsrfSurfaceTests` green unchanged. Generator review: D35 |

**Repo conventions** (found 2026-11-18, so they don't need to be found again):
- Solution file: `MintPlayer.Spark.slnx`. Add each new project under its `/libs/<folder>/` or `/tests/` folder.
- Package csproj: model it on `libs/notifications/MintPlayer.Spark.Notifications/*.csproj`.
  - Inline `PackageReference` versions; there is no central package management.
  - `<Version>0.0.0-PLACEHOLDER</Version>`, `IsPackable`, a README packed into the package, and `<SparkLibraryAlias>` for Spark libraries.
- Test projects: model them on `tests/MintPlayer.Spark.Gs1.Tests`.
  - Packages: xunit 2.9.3, MintPlayer.Assertions 11.0.0 (`.Should()`, with a `because`), coverlet.collector 10.1.0, Microsoft.NET.Test.Sdk 18.12.0.
  - Each test project has a `project.json` for Nx.
- A new `*.Tests` project lands in CI's "Other suites" automatically.
- Server tests go in `tests/MintPlayer.Spark.Tests/Apps/` on `OrganizationsTestHost`, which provides:
  - `ExtraSpark` and `ExtraLibrarySlots`;
  - `SeedUserAsync` and `SeedOrganizationAsync`;
  - `SendAsync(url, body, userId)`, which signs a user in through the `X-Og-User` header;
  - fake outbound HTTP through `services.AddHttpClient(name).ConfigurePrimaryHttpMessageHandler(...)`, as `NotificationTests`
    does with `FakePushService`.
- **No RavenDB indexes in a library.** The owner's rule: indexes live in the application. Read data by id or id prefix instead: a
  per-owner registry document lists the owner's endpoints and installations, loaded in a batch. Anything that truly needs an index
  becomes a port that the application implements.
- **Endpoints are written with the MintPlayer.AspNetCore.Endpoints generator:**
  - `IEndpointGroup` plus `[MemberOf<Group>]`;
  - `IGetEndpoint` / `IPostEndpoint<TBody>`;
  - `[Inject]` readonly fields in a `partial` class;
  - `[assembly: EndpointsMethodName("MapSparkAppsEndpoints")]`.

  Examples: `libs/notifications/.../Endpoints/NotificationEndpoints.cs` and `libs/spark/MintPlayer.Spark/Endpoints/Actions/ListCustomActions.cs`.
- **Final task (owner, 2026-11-18):** before the PR is finished, re-check every new file for code that the owner's source generators
  (Endpoints, `[Inject]`, `MintPlayer.SourceGenerators`) could replace, and reduce it.
Issue: [#691](https://github.com/MintPlayer/MintPlayer.Spark/issues/691), "Let website developers provide an Apps feature which lets
their website send webhooks to downstream users".
Written 2026-11-18 at master `fc95abe38`, after a three-agent investigation and three rounds of grilling with the owner.

## 1. Goal

A developer of a Spark site should be able to offer **its** users what GitHub offers its users:

- **Webhooks.** A user or organization registers an HTTPS endpoint and picks event types. The site delivers signed events, retries
  failures, keeps a delivery log and supports redelivery.
- **Apps.** A user registers an App: a webhook URL, requested permissions, subscribed events and a key pair. The App is installed on a
  user account or an organization. Each installation receives the events its permissions cover. With a short-lived installation token,
  the App calls the site's API back.
- **Receivers.** The downstream consumer gets typed SDKs, Octokit.Webhooks-style, for .NET, TypeScript/Node and Spark-to-Spark.

Design target: **as little code as possible for the site developer** (one builder call, one attribute per event, one publish call) and
**everything overridable** (seams for authorization, payload shaping, retry policy, transport and the signer).

### What the site developer writes (target shape, to be validated by S1/S3)

```csharp
spark.AddIdentityProvider(...)
     .AddApps(apps => apps
         .AddEventsFromAssemblyContaining<Program>()                    // [WebhookEvent] records
         .AddEntityEvents<Report>(EntityEvents.Created | EntityEvents.Deleted,
                                  permission: "reports:read"));          // opt-in lifecycle events

[WebhookEvent("report.completed", Permission = "reports:read")]
public sealed record ReportCompleted(string ReportId, string Repository, decimal LineRate);

// inside a handler/action, in the scope's session, the one the business write saves (outbox: atomic; #536 D50)
await webhooks.PublishAsync(new ReportCompleted(...), WebhookOwner.Organization(orgId));
```

### What the downstream consumer writes (.NET)

```csharp
builder.Services.AddWebhookReceiver<CoverageWebhooks>(o => o.Secrets = [config["Coverage:WebhookSecret"]]);
app.MapWebhookReceiver<CoverageWebhooks>("/webhooks/coverage");

// CoverageWebhooksProcessor is generated from the site's catalog (`spark webhooks generate`)
public sealed class CoverageWebhooks : CoverageWebhooksProcessor
{
    protected override Task OnReportCompletedAsync(ReportCompleted e, WebhookContext ctx, CancellationToken ct) => ...;
}
```

## 2. Investigation: what Spark already has

| Need | Existing block | Verdict |
|---|---|---|
| Durable delivery, retry, backoff, dead-letter | `libs/messaging`: `IMessageBus.BroadcastAsync(msg, BroadcastOptions)` (dedup key, delay, MaxAttempts, queue), `IMessageOutbox` (atomic in the scope's session), `IRecipient<T>`, `RetryAfterException`, `NonRetryableException`, per-queue `SparkQueueOptions` (backoff, MaxAttempts, MaxConcurrency, rate limit). Defaults: 5 attempts, 5s/30s/2m/10m/1h | **The delivery engine.** Message retention (7 days) is too short for a delivery log, so the log is its own entity |
| SSRF-safe outbound POST | `libs/spark/MintPlayer.Spark.SafeHttp` (`AddSafeHttpClient`, `SparkBuilderSafeHttpExtensions.cs`). It allows global unicast addresses only, pins the checked IP (no DNS rebinding), re-checks each redirect, allows ports 80/443, caps size and time, throws `SafeHttpBlockedException`. Its README names "a webhook target" as a use case | **Use as-is.** Redirects must be refused rather than followed (S6) |
| App identity, app JWT, tokens | `libs/identity_provider`: `Models/OidcApplication.cs` (hashed secrets, JWKS, `private_key_jwt` in `Services/OidcClientAuthenticator.cs`), `Endpoints/Token.cs` (`client_credentials`, token exchange), `Endpoints/Register.cs` (RFC 7591). Scopes are `<resource>.<scope>`. Resource server: `AddSparkResourceServer`, `[RequireScope]` | **An App is an `OidcApplication`.** Gap: `Models/OidcGrant.cs` has `Subject` and `GrantedScopes` but no organization, so an installation needs an org-scoped grant (S2) |
| Installation target | `libs/organizations`: `Organization`, `OrganizationMembership`, `OrganizationRole` (Viewer/Member/Admin/Owner), `IOrganizationOwned.cs`, `OrganizationRowPolicy` | An `AppInstallation : IOrganizationOwned` gets row security for free when the package is present |
| Permissions | security.json rights `{verb}/{Type}` with library slots bound by the app; `[assembly: SparkReservedActions]`; `IGroupMembershipProvider.cs` | App permissions map to resource-server scopes. A group-membership provider can make existing security.json rights apply to installation tokens (S2) |
| Receiving + signature check | `libs/webhooks/MintPlayer.Spark.Webhooks.GitHub`: `Services/SignatureService.cs` (constant-time HMAC, fails closed on an empty secret, but internal and GitHub's `sha256=` format), `Services/SparkWebhookEventProcessor.cs` (verify → `BroadcastOnceAsync` on the delivery id → `IRecipient<T>`) | Tied to Octokit, so not reusable as an assembly. **Its pattern is the template** for the Spark-to-Spark receiver |
| Event / subscriber model | `libs/notifications` (`ISparkNotifier`) is a direct "notify these users" call, not an event bus | **Built new.** Copy the outbox delivery pattern of `Messaging/WebPushDelivery.cs` |
| Feature package shape | `libs/notifications`: a single project, `<SparkLibraryAlias>`, `App_Data/{Model,security.json,programUnits.json,translations.json}`, an idempotent `AddNotifications(this ISparkBuilder)` with `[SparkRequiresStore]`, and the Angular entry point `libs/node_packages/ng-spark/notifications`. AllFeatures references core packages only | Same layout. Stays opt-in, outside AllFeatures |

External prior art (researched 2026-11-18):

- **Standard Webhooks** ([spec](https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md)).
  - Headers: `webhook-id` (stable across retries), `webhook-timestamp` (per attempt) and `webhook-signature` (a space-separated list).
  - `v1` is HMAC-SHA256 over `id.timestamp.body` with a `whsec_` secret of 24–64 bytes.
  - The current asymmetric scheme is **`v2a`** (ed25519 over `endpoint_id.msg_id.timestamp.payload`, `whsk_`/`whpk_` keys). **`v1a` is deprecated.**
  - Secret rotation sends both signatures. Only 2xx counts as success; 3xx is a failure; 410 disables the endpoint; honour
    `retry-after` on 429/502/504; time out after 15–30 s.
  - NuGet `StandardWebhooks` exists (exact package id to be checked).
- **GitHub Apps**:
  - The manifest flow returns `id`, `pem` and `webhook_secret`, and must finish within 1 h.
  - The installation token lives 1 h, can be narrowed by permissions/repos, and never exceeds the app's own permissions.
  - Delivery headers: `X-GitHub-Event`, `X-GitHub-Delivery` (kept on redelivery) and `X-GitHub-Hook-ID`.
  - Response timeout 10 s, payload cap 25 MB. The delivery log and manual redelivery cover 3 days, with no automatic redelivery.
- **Svix**:
  - Retries: immediately, then 5s, 5m, 30m, 2h, 5h, 10h, 10h, with a 30 s timeout.
  - An endpoint is auto-disabled after 5 days of nothing but failures.
  - Emits `message.attempt.exhausted` and an endpoint-disabled event.
- **Stripe**: retries for 3 days; ordering is not guaranteed, so receivers dedupe on the event id. A rolled secret stays valid for up to 7 days. Stripe now recommends thin events.
- **Shopify**: 5 s timeout and 8 retries in 4 h. A subscription is deleted after 8 consecutive failures.
- **Octokit.Webhooks.AspNetCore**: a `WebhookEventProcessor` with virtual `ProcessXxxWebhookAsync` methods, plus
  `MapGitHubWebhooks(path, secret)`. That shape is the template for our receivers.

## 3. Decisions

Unless marked otherwise, each decision is the owner's answer in the grilling of 2026-11-18. The evidence column gives the reason.

| # | Decision | Evidence / reason |
|---|---|---|
| D1 | **The first release is the full Apps platform:** apps, installations, permission-gated events and app credentials to call the API. It is built in layers, so direct webhooks work without Apps | Owner. Layering keeps the webhook-only use case cheap |
| D2 | **Wire format is Standard Webhooks.** `v1` HMAC is always on; `v2a` ed25519 is optional per site (S4). There is no GitHub-style format | Owner. It gives replay protection, and receivers in every language can use existing libraries. `v1a` is deprecated (spec) |
| D3 | **Three receivers:** plain .NET, TypeScript/Node, and Spark-to-Spark (durable through Messaging) | Owner |
| D4 | **CodeCoverage dogfoods it** (production, coverage.mintplayer.com), behind a setting that is off by default until M9 | Owner |
| D5 | **An App is an `OidcApplication`.** The App signs a `private_key_jwt` and exchanges it for a short-lived installation token, which needs a new org-scoped grant. Sites that offer Apps must run the IdentityProvider package; direct webhooks do not need it | Owner. `OidcClientAuthenticator.cs` already accepts `private_key_jwt`, and `Token.cs` already does `client_credentials` and token exchange. IdP PRD D1: "client_credentials is *the* machine credential" |
| D6 | **Events are declared two ways.** Explicit `[WebhookEvent]` records are raised through `IWebhookPublisher` (atomic outbox in the session). Opt-in entity lifecycle events cover PersistentObject create/update/delete. A build step produces the event catalog and JSON Schemas | Owner |
| D7 | **Payloads are full typed snapshots, filtered by permission.** An event goes only to installations whose granted permissions cover it | Owner. Receivers rarely need to call back. Thin events stay possible as a per-event shaping hook (§4.4) |
| D8 | **Receivers are typed by codegen from the catalog.** The site serves OpenAPI 3.1 `webhooks` plus JSON Schema, and `spark webhooks generate` (MintPlayer.Spark.Cli) emits typed processors. The generic core does verification and dispatch | Owner |
| D9 | **Owners are users and organizations, and direct hooks exist.** Apps install on a user account, or on an organization when Organizations is registered. Owners can also register plain webhook endpoints without an App | Owner. Organizations stays an optional dependency |
| D10 | **Versioning follows the platform the package depends on.** An npm package without an Angular dependency (`@mintplayer/webhooks-receiver`) uses its own semver from `1.0.0`. A NuGet package that targets only `netstandard` uses its own semver; a `netX.0` target (including a multi-target with one) follows the .NET major. This is a general rule, now in CLAUDE.md §Versioning, not an exception | Owner, 2026-11-18 (corrected the earlier "exception" wording). S7: the engine already does both (`MajorAnchor.cs:25-49`, `ProjectGraph.cs:143`), so no engine change is needed |
| D11 | **Apps have a public/private flag.** A private App installs only on its owner's account and orgs; a public App installs through its install URL. There is no app directory UI in v1 | Owner |
| D12 | **Package names:** server `MintPlayer.Spark.Apps`; receivers `MintPlayer.Webhooks.Receiver` (plain .NET, no Spark dependency), `MintPlayer.Spark.Webhooks.Receiver` (Spark durable adapter) and `@mintplayer/webhooks-receiver` (npm). The orphaned `libs/webhooks/MintPlayer.Spark.Webhooks` folder (bin/obj only, nothing tracked) is deleted. **Added after M0:** `MintPlayer.Webhooks.Receiver` targets **`netstandard2.0` only**, so it has its own semver and runs on net8/net10/net11/.NET Framework. A separate `MintPlayer.Webhooks.Receiver.AspNetCore` (`net11.0`, 11.x) carries `MapWebhookReceiver`. A consumer on an older .NET calls the core's `WebhookReceiver.HandleAsync(headers, body)` from its own endpoint | Owner for the names. The split follows from D10: a multi-target would anchor to 11 (S7), and ASP.NET Core types have no `netstandard` build |
| D13 | **Everything lands in one pull request**, including the CodeCoverage dogfood, the CLAUDE.md exception and the docs | Global rule 8 |
| D14 | **Delivery runs on Messaging, one message per (event, destination)**, on queue `spark-apps-webhooks`. Settings: `Backoff = [5s, 5m, 30m, 2h, 5h, 10h, 10h]` (the first attempt is immediate, so there is no leading 0), `MaxAttempts = 8`, `HandlerTimeout = 20s`, `MaxConcurrency = 16` (configurable), `ScrubPayloadOnTerminal = true` (the payload lives on `WebhookDelivery`). A **per-destination breaker** in the deliver handler: while a destination has failed within its current backoff window, further deliveries to it park with `RetryAfterException(until)` and make no HTTP call. Parks are not attempts | S3: the delay is `Backoff[AttemptCount-1]` (`MessageProcessor.cs:469-474`). `MaxConcurrency` defaults to 1, and one lane holds one message (`MessageQueueRouter.cs:117-132`), so a single dead endpoint at 15 s per attempt would stall the queue. There is no per-key lane, which is why the breaker exists. Retries poll every 30 s (`MessageRetrySweeper`), so a retry can be up to 30 s late, which is acceptable. A dead letter follows 5 parks per attempt (`MessageProcessor.cs:318-345`) |
| D15 | **Signing secrets are encrypted at rest with ASP.NET Data Protection**, following Spark's existing `sdp1:` pattern, with purpose `Spark.Apps.WebhookSecret`. App client secrets and keys stay with the IdP, hashed or public-key | S5: Spark core already sets up Data Protection (`libs/spark/MintPlayer.Spark/Services/SparkDataProtection.cs`; keys in RavenDB `DataProtectionKeys/` or a mounted folder, required outside Development). Precedents: `UserStore.Secrets.cs`, `OidcKeyRing.cs`, `SparkMailer.cs`. Multiple instances work over the shared store; keys rotate every 90 days and old keys still decrypt |
| D16 | **The installation token is a `client_credentials` request with an `installation_id` parameter**, behind a new seam in the IdentityProvider: `IOidcClientCredentialsContributor` (implemented by Apps). The contributor requires `private_key_jwt`, loads the installation (active, belongs to this client), returns the scopes (requested ∩ app scopes ∩ granted permissions), the extra claims (`installation_id`, `org_id`/owner) and a 60 min lifetime, and becomes the token's `AuthorizationId`. ~~A second seam, `IOidcAuthorizationValidator`, lets `PermitsAsync` refuse a suspended or uninstalled installation.~~ (superseded by D30: a per-installation `OidcGrant`.) Resource servers that must cut a token off before it expires use introspection | S2: `Token.cs:111-120` is a hard-coded grant switch with no hook. Token exchange needs a subject token, and an installation is not one. Scopes are checked at `Token.cs:741-780`; the intersection goes before `LoadScopesAsync` (`:763`). `OidcTokenGenerator.cs:119-127` gets an extra-claims parameter. Introspection consults the grant (`OidcGrants.PermitsAsync`); local JWT validation cannot refuse early. A seam rather than an IdP→Apps reference keeps the packages decoupled |
| D17 | **`InstallationGroupMembershipProvider`** maps an installation token's scopes and owner to security.json groups, so existing rights apply to Apps | S2: `IGroupMembershipProvider` is called once per request and cached (`SparkGroupMembership.cs:50-81`). Precedent: `AgentStoreGroupMembership.cs:27` |
| D18 | **Owners are pluggable:** `IWebhookOwnerProvider` resolves an owner (kind + key), whether the current user may manage it, and its display name. Built in: the user, and the Spark `Organization` (when registered). CodeCoverage registers one for its forge `Account` (`OwnerKey`), with an optional repository filter | S8: CodeCoverage does not use Spark Organizations. Its owners are `Account`/`Repository` (`CodeCoverage.Library/Entities/`), and management is `ISparkVisibility.CanManageOwnerAsync`/`CanManageRepositoryAsync` (`SparkVisibility.cs:81-121`). This generalises D9 without changing it for plain sites |
| D19 | **Catalog schemas come from `JsonSchemaExporter` at runtime, not a source generator.** It runs over the same `JsonSerializerOptions` that serialise the payloads, so schema and wire cannot drift. The webhook wire options use `NumberHandling = Strict` (not the Web defaults). A `TransformSchemaNode` adds a `title` (the CLR type name, so codegen can name nested classes) and the description. `[WebhookEvent]` types are found by an assembly scan in `AddEventsFromAssemblyContaining<T>()` | S1, measured on .NET 11.0.0 (`dotnet run` probe): records, nested records, `DateTimeOffset` (`date-time`), string enums, nullable and lists all export. With Web defaults, `decimal` and `int` export as `["string","number"]` because of `AllowReadingFromString`, hence Strict. Nested types are inlined without a name, hence `title` |
| D21 | **`v2a` (ed25519) ships in v1 through NSec**, in an opt-in package `MintPlayer.Webhooks.Ed25519` (`net9.0;net10.0;net11.0`, so 11.x under D10). It holds the `v2a` signer, used by the server, and the `v2a` verifier, used by receivers. The `netstandard2.0` receiver core and `MintPlayer.Spark.Apps` do not reference it: a site turns `v2a` on with `apps.AddSigner(new Ed25519WebhookSigner(WebhookSigningKey.Parse(config[…])), publicKey)` (one site key pair; the public key is published in the catalog as `x-spark-signing-keys`; the private key comes from configuration or secrets). **As built (M3)**, this replaces the planned `UseEd25519Signatures()`, so Apps keeps no reference to NSec | Owner chose NSec (O6, 2026-11-18). `NSec.Cryptography` 26.4.0 (MIT) targets `net9.0` only and depends on the native `libsodium` package (nuspec, 2026-11-18), so it cannot sit in the `netstandard2.0` core. An opt-in package keeps the native dependency away from sites that don't use `v2a` |
| D22 | **Ordering is the site developer's choice:** `apps.Delivery.Ordering = Unordered` (default) or `PerDestination`, which orders deliveries per App installation and per direct endpoint. The payload cap is 256 KB; above it the event is sent thin (ids plus a fetch URL) | Owner (O1/O3, 2026-11-18): "Unordered, 256 KB cap", plus an opt-in for ordered deliveries per installation. Mechanism: §4.3 step 3a and S9 |
| D23 | **The delivery log stores the full payload** for 30 days (used by redelivery), with a 2 KB response excerpt. **No App manifest flow in v1** | Owner (O4/O5, 2026-11-18) |
| D24 | **The `netstandard2.0` generator packages stay on 11.x.** They are not re-seeded at 1.0.0 | Owner (O7, 2026-11-18). No tag pushes |
| D14a | **As built (M3), the breaker counts as a failed attempt; it does not park.** When `ConsecutiveFailures >= BreakerThreshold` (3) and the last failure is within `BreakerWindow` (1 min), the handler logs "breaker open" and treats the attempt as failed without an HTTP call. That attempt does not add to the endpoint's streak, so the breaker closes on its own. This supersedes the "park with `RetryAfterException(until)`" text in D14 | A park re-enters the handler at once, and that handler sees the same open breaker: 5 parks then cost one attempt anyway (`MessageProcessor.cs:318-345`), with five useless wake-ups. Test `An_open_breaker_sends_nothing` (no request, delivery Failed after the attempts). Found while testing: in ordered mode the breaker also gives up the events waiting behind a dead head (`WebhookOrderingTests` raises the threshold for that reason) |
| D25 | **`MintPlayer.Spark.Apps` references `MintPlayer.Spark.Organizations` but resolves `ISparkOrganizations` at run time.** Without `AddOrganizations()`, only users own webhooks. Organization admins and owners manage an organization's webhooks; members and viewers cannot | Keeps D9 ("Organizations stays optional") without a second package. Tests: `Organization_admins_manage_its_webhooks_and_members_do_not` |
| D26 | **Webhook management is plain endpoints under `/spark/apps` (Endpoints generator), not PersistentObjects.** So the package has no `App_Data` model, no library slot and no translations golden. Ids from requests are shape-checked (`^ep_[0-9a-f]{24}$`, delivery ids likewise) before any load. Someone else's endpoint answers 404, the same as a missing one | A webhook's secret is shown once and must never go through the generic po/load pipeline. The flows (rotate, ping, redeliver, enable) are actions, not CRUD. M7's UI calls these endpoints |
| D27 | **No index (owner rule, libraries ship none):** a per-owner registry document `WebhookOwners/{sha256(kind\nkey)[..16]}` lists the endpoint ids. Delivery ids are `WebhookDeliveries/{ep}/{(long.MaxValue − ticks):x16}_{msg id}`, so an endpoint's log is a `LoadStartingWith` prefix load, newest first, paged with `startAfter`. A fan-out's delivery ids are derived from the event, so a retried fan-out creates nothing twice (optimistic concurrency, `OptimisticConcurrencyMode.Writes`) | The owner's "indexes live in the application" rule. Tests: `Redelivery_…` (newest first), `A_rolled_back_write_sends_nothing…` |
| D28 | **Ordered mode (D22), as built:** each endpoint has a `WebhookChains/{ep}` document (`InFlight`, `Waiting` sorted by event time, `Halted`), changed under optimistic concurrency. The events queue runs `MaxConcurrency = 1` when ordering is on, so events enter their chains in publish order. Pings and redeliveries bypass the chain. With `Halt`, the endpoint is disabled, and `enable` retries the failed head first | S9. The first run failed because fan-outs at concurrency 4 entered the chain out of order (o-2 before o-1). Tests: `WebhookOrderingTests` (2) and `WebhookOrderingHaltTests` (1) |
| D29 | **Apps, as built (M4):** `apps.EnableApps()` turns them on and requires `AddIdentityProvider()` (startup fails otherwise); direct webhooks still don't need it. Apps references the IdP package, and the IdP gains one public helper, `OidcMachineClients` (Create: a confidential `client_credentials`-only client, `private_key_jwt`, no secret, client id reserved; Delete: revoke cascade, release, delete). An App is `SparkApps/{slug}` (the slug is unique by construction: empty change vector), listed in the owner registry's `AppIds`. Keys are GitHub-style: `keys/generate` returns an RS256 PKCS#8 PEM once and puts the public JWK in the client's inline `Jwks` (not cached by the IdP, so a deleted key stops at once); up to 5. Its webhook is a `WebhookEndpoint` with `AppSlug`, outside the owner registry, so owner fan-out never reaches it; the direct-webhook update and delete refuse it, while ping, rotate, enable, deliveries and redeliver work. It is pinged on creation and when its URL changes; direct endpoints keep the explicit ping (unchanged M3 behaviour). Permissions are `resource:read|write` (write covers read); an App names its events (no `*`), and each event's catalog permission must be covered. Others see a public App's public view (no client id, keys or webhook); a private one answers 404 | Owner D5 + the "no indexes in libraries" rule. Tests: `SparkAppTests` (6) |
| D30 | **Installations, as built (M5).** *Supersedes D16's second seam:* there is no `IOidcAuthorizationValidator`. Each installation instead owns an `OidcGrant` (`OidcMachineClients.CreateGrantAsync`, id derived from `installation:in_…` + the client), which becomes the token record's `AuthorizationId`, so the **existing** `OidcGrants.PermitsAsync` decides. Suspend sets `LastRevokedAt` (old tokens die, resuming does not revive them), uninstall revokes the grant, and an App that asks for less narrows every installation and withdraws its grant. The IdP seam is `IOidcClientCredentialsContributor` (consulted after client authentication and the grant-type check; the first non-null answer replaces the scope rules). Its scopes are synthetic `Api` scopes for `SparkAppsOptions.InstallationTokenAudience` (null = the client id), lifetime 60 min. Its claims (`installation_id`, `installation_target(_kind)`, `spark_app`) pass through `GenerateAccessToken(extraClaims:)`, which drops reserved names (`sub`, `scope`, `client_id`, `group(s)`, `role(s)`, …). Installing needs a target the user manages, and a private App installs only on its owner. Each (App, target) pair is installed once: both `SparkApp.InstallationIds` and the target's `WebhookOwnerRegistry.InstallationIds` are checked under optimistic concurrency. The fan-out sends to an installation when it is not suspended, its **granted** permissions cover the event, and the App subscribes; the payload gains `installation.id`. `installation.created/deleted/suspend/unsuspend/new_permissions_accepted` go to the App's webhook whatever its subscriptions. D17 is `apps.MapPermission(perm, groups…)` + `InstallationGroupMembership`, which applies to bearer (non-ambient) principals that carry `installation_id` only | Grant reuse: `OidcGrants.cs:28-62` (point loads, exact). Seam: `Token.cs` (contributor loop before the scope checks). Tests: `Apps/AppInstallationTests.cs` (4) |
| D31 | **Entity lifecycle events, as built (M6): thin, durable, deduplicated.** `apps.AddEntityEvents<T>(EntityEvents, permission, owner: T => WebhookOwner?, name?)` registers `{name}.created/updated/deleted` with data `EntityCreated<T>(Id)`, `EntityUpdated<T>(Id, ChangedAttributes)` (from History's `SparkFacts.ChangedAttributes`; empty otherwise) and `EntityDeleted<T>(Id, Soft)`. **The payload is the id only.** The receiver reads the row through the API with its installation token, so it sees exactly what its rights allow, and "an unreadable entity is never sent" holds by construction. Sending a snapshot would need the read pipeline evaluated as each destination, which has no user. The closed generic types keep the catalog's one-type-one-name rule, and the schema `title` becomes `{Entity}{Created…}` for codegen. Mechanism: `EntityWebhookInterceptor<T>`. Its Finalize-stage `IBeforeSave`/`IBeforeDelete` record the owner in `Facts`, because a deleted row cannot be read afterwards. Its `IAfterSaveCommitted`/`IAfterDeleteCommitted` publish only after the commit, at least once, under a `webhook-id` derived from (event type, id, `OccurredAt`). ~~Since the fan-out keys deliveries on the message id, a re-run delivers nothing twice.~~ *Superseded by D34 (b): delivery ids also carry the publish time, so a later re-run got a new delivery; the publisher now refuses a fixed id it already queued.* A row whose owner is null raises nothing. Writes that do not go through Spark (a raw session) raise nothing either; use `IWebhookPublisher` for those | Interceptor contracts: `SparkInterceptors.cs:76-153`, `SparkCommittedInterceptors.cs:21-83`. Tests: `Apps/EntityWebhookEventTests.cs` (2) |
| D32 | **The SPA, as built (M7).** (a) **SparkId hosts the pages**: it already runs the identity provider and Messaging, which `EnableApps()` needs, and DemoApp takes no new features (CLAUDE.md). `spark.AddApps(apps => apps.EnableApps())` plus `withSparkApps()` in its `sparkAuthRoutes(...)`. Spark.Apps references Organizations (for the organization owner), so its security layer comes along and SparkId binds `organizations:users` to "Signed-in users" (SPARK048 otherwise); the anonymous surface is unchanged (`securityPosture.txt` adds only signed-in grants). (b) **`withSparkApps(options?)`** is a `sparkAuthRoutes` feature: `account/webhooks` (+`/:id` deliveries), `account/apps` (+`/:slug`), `account/installations`, `apps/:slug/install`, each path overridable and guarded by default; `apps: false` mounts only the webhooks pages (direct webhooks without Apps). The paths travel through `SPARK_AUTH_ROUTE_PATHS` (four new optional keys) so pages link to each other without hard-coded URLs. (c) **The catalog carries `x-spark-permissions`** (event permissions plus `AppPermissionGroups` keys), so the App form offers each resource once at none/read/write; narrowing a permission drops the events it no longer covers. (d) **Texts are an `apps` translation layer** (`libs/webhooks/MintPlayer.Spark.Apps/App_Data/translations.json`, en/fr/nl under `apps.spa.*`) rather than strings in the bundle. (e) The only full navigation is leaving for an App's setup URL after install, behind the `SPARK_APPS_LEAVE_SITE` token (testable; everything else is router navigation). Secrets and private keys are shown once through `SparkSecretDialogService` | Specs: `apps/**/*.spec.ts` (22). Route snapshot `apps/SparkId/SparkId.Tests/RouteSnapshots/SparkId.txt` |
| D33 | **The receivers, as built (M8).** (a) **`spark webhooks generate --catalog <url\|file> --lang cs\|ts [--name] [--namespace] [-o]`** (`MintPlayer.Spark.Cli.Commands`, `Webhooks/WebhookCatalogModel.cs` + `WebhookCodeEmitters.cs`). It reads the OpenAPI `webhooks` catalog. C#: one class per object, `[JsonPropertyName]`, compiles on netstandard2.0. Type mapping: integer → `long`, number → `decimal`, date-time → `DateTimeOffset`, uuid → `Guid`, array → `List<>`, map → `Dictionary<string,>`, anything else → `JsonElement`. It writes a `{Name}WebhooksProcessor : WebhookProcessor` with `EventTypes`, one `const` per event and one virtual `On…Async` per event. TS: interfaces with wire names, enums as string unions, `{Name}WebhookEvents` and `{name}WebhookEventTypes`. (b) **The catalog titles nested objects and enums with their CLR name** (`WebhookEventCatalog.NestedTitle`), because the exporter inlines them. Codegen collapses a titled type used twice into one class by its shape. The shape ignores the use-site description, `null` in the type, and whether a nested titled type is inline or a `$ref`; the exporter picks `$ref` by position, so a recursive type used twice would otherwise become `BuildStep2`. (c) **`MintPlayer.Spark.Webhooks.Receiver`** (net11.0): `spark.AddWebhookReceiver(path, EventTypes, o => o.Secrets…)`. Its steps are: verify, then `BroadcastOnceAsync(WebhookMessage<T>, key: "{path}:{webhook-id}")`, then 204, then `IRecipient<WebhookMessage<T>>` runs durably. A redelivery answers 204 and runs nothing. An event type without a recipient becomes `UnknownWebhookMessage` when that has a recipient; otherwise it is dropped with 204. The AspNetCore package gained named `AddWebhookReceiver(name, …)`/`MapWebhookReceiver(pattern, name, factory)` overloads for it. (d) **`@mintplayer/webhooks-receiver`** (`libs/node_packages/webhooks-receiver`) has no dependencies. It verifies on WebCrypto with the .NET rules, and the Standard Webhooks spec vector passes. `createWebhookReceiver<ShopWebhookEvents>({ secrets, on: {…}, onEvent, onPing })` returns `receive(headers, body)` and `fetch(Request)`. The answers are 204 handled/ping/unknown, 400 not an envelope and 401 verification failed, with the reason. A handler error propagates, so the host answers 5xx and the producer retries. A malformed secret throws at creation. It is built with `tsc`, plus `build-manifest.mjs`, into `dist/` (Nx `outputPath`, stamped by the versioning action). It is published by its own step in `dotnet-build-master.yml`, at its own semver (D10). (e) **The M8 test is one host as both site and receiver** instead of two `SparkAppTestHost` demos: the delivery leaves through the SSRF-safe client and is forwarded over HTTP into the receiver endpoint. This covers the same path at a fraction of the cost. A golden test keeps the compiled `Apps/Generated/ShopWebhooks.g.cs` and the npm package's `src/testing/shop-webhooks.ts` equal to the CLI's output for the live catalog (`SPARK_UPDATE_GOLDEN=1`) | `WebhookReceiverRoundTripTests` (4: golden, typed once under redelivery, nested/enum/recursive/map, forged 401 + unknown 204); `WebhookDeliveryTests` re-run green (22 together). npm: 14 vitest specs, 96% statements |
| D34 | **CodeCoverage dogfood, as built (M9).** (a) ⚠️ *Superseded by D41: renamed `coverage.build.completed`, one of ten events.* **One event, `coverage.build.finalized`** (permission `coverage:read`): repository, forge, sha, branch, pull request, run, workflow, state, reason, partial, line/branch/file totals and patch numbers. The PRD's `coverage.report.completed`/`coverage.threshold.failed` collapse into it: CodeCoverage has no "report" separate from a finalized build, and no threshold of its own (the check run carries the verdict). **Owners are forge accounts** (kind `account`, key `provider:login`, `Repository.OwnerKey`). `AccountWebhookOwnerProvider` asks `ISparkVisibility.CanManageOwnerAsync` (the forge's own answer) and refuses any user id other than the request's signed-in user, because visibility answers only for that user. **Direct webhooks only**: no `EnableApps()`, so no installations and no IdP dependency until the dogfood has run. (b) **`IWebhookPublisher.PublishAsync(data, owner, idempotencyKey, session)`** (⚠️ *since #536 D50 without `session`: the publisher writes to its scope's session*) derives the `webhook-id` from (event type, owner, key). Because `WebhookDelivery` ids carry the publish time (D27), the fan-out cannot see a later re-run, so the publisher stores a create-only `WebhookEventKeys/{msg id}` (empty change vector, expires with the deliveries) next to the outbox message. A repeat finds it and queues nothing, and two concurrent runs fail the second `SaveChanges`, whose retry finds it. D31's entity events share this path. (c) **The finalize queues, the recipient publishes.** `BuildFinalizer.Finalize` enqueues `CoverageBuildFinalizedWebhookMessage` in the finalize's session (atomic with it). The cron closes up to 128 builds in one session, which has no request budget for each repository's owner registry (30-request cap). `CoverageBuildFinalizedRecipient` loads build, commit and repository with includes and publishes keyed by the build id. (d) **Off by default**: `CodeCoverage:Webhooks:Enabled` gates `AddApps`, so with it off nothing is registered, no route is mapped (route snapshot and `CsrfSurfaceTests` unchanged), and `CoverageWebhookQueue` is a no-op. (e) **Spark.Apps references Organizations** (D32), so CodeCoverage's `security.json` switches the `organizations` library off (`"libraries": { "organizations": false }`; SPARK048 otherwise). Its model joins `modelHashes.json` as a layer, and its rights appear inert under "switched off" in `securityPosture.txt`; the anonymous surface is unchanged | Tests: `CodeCoverage.Tests/Webhooks/CoverageWebhooksTests` (6: queued in the finalize when on, nothing when off, the event's content and key, nothing for an open build or with the publisher gone, forge-managed owners listed, other users/no user/malformed key refused); `RegistrationInventoryTests` (+queue, +recipient); `IngestionJobsTests` green; Spark.Tests `WebhookDeliveryTests.A_keyed_publish_that_runs_twice_queues_the_event_once` |
| D35 | **Source-generator review (owner request, end of #691).** Every new endpoint under `/spark/apps` is already an Endpoints-generator class (`IGetEndpoint`/`IPostEndpoint`, `[MemberOf<…>]`, D26), and every service takes `[Inject]` fields. Changed: Spark.Apps' unconditional services and its two recipients now carry `[Register]`, and `AddApps` calls the generated internal `AddSparkAppsServices()` (`ServiceRegistrationConfiguration`, as in Spark.Authorization and Webhooks.GitHub), which removes 10 hand-written registrations. Left as they are: (a) `MapWebhookReceiver(pattern, …)` in `MintPlayer.Webhooks.Receiver.AspNetCore`, whose path is chosen by the caller at runtime, while the generator needs a static `Path` (the exception `docs/endpoints_generator_webhooks_exception.md` records for GitHub); (b) `SparkWebhookBroadcaster`, built per request from per-receiver values, which are not services; (c) the services that exist only with `EnableApps()`, and the instances built from `AppsBuilder` state (catalog, signers, permission groups, entity registrations); (d) the CLI's `WebhookGenerator`, registered in `SparkCli.cs` like every other CLI service (`[CliCommand]` + `[Inject]` already generate the command). The primary constructors left are on an exception and an attribute, which are not services | `WebhookDeliveryTests`, `AppInstallationTests`, `SparkAppTests`, `EntityWebhookEventTests`, ordering and round-trip tests: 38/38 green after the change |
| D36 | **Endpoint conventions (`EndpointConventionsTests`, caught by CI on PR #694).** R1: the seven `/spark/apps` GET endpoints that read `httpContext.Request.Query` now bind `[QueryParam]` properties (`ownerKind`/`ownerKey`, `slug`, `targetKind`/`targetKey`, `endpointId`/`after`). R2: `AppsHttp` is a `StaticHelperExceptions` entry, a pure helper like `BoardResults`. R3: `MapWebhookReceiver`'s `MapPost` is a `MappingExceptions` entry, for D35 (a)'s reason: a standalone ASP.NET Core package with a route pattern chosen by the caller, verified over the raw bytes | CI run 44313818566 (Spark.Tests 3/4): the 3 R1–R3 facts red; `EndpointConventionsTests` green locally after the change |
| D37 | **Refusal-path tests close the coverage gaps (owner: "You can add as many tests as you wish").** The managers' refusals and limits had no tests; these test the API as it stands (no production change). `WebhookEndpointManagementTests` (7): each create/update refusal and its message, the owner limit, trimmed and deduplicated edits, 404 for a non-manager on every change, a disabled webhook refusing ping and redeliver until enabled, malformed delivery ids. `SparkAppManagementTests` (9): each App create/update refusal (slug, name, URLs, grants, `*`, 51 permissions), the App, key and installation limits, a global slug, clearing and re-adding the App's webhook (a new id and secret, pinged), the key limit and bad key ids, the install endpoints' 400/404s, idempotent suspend and accept, narrowing on asking for less, and installations removed with their App. Angular: `spark-app-settings.component.spec.ts` (settings + developer list) and `spark-webhook-deliveries.component.spec.ts`. **One real defect found:** on Linux (CI, the production images) `Uri.TryCreate("/in", UriKind.Absolute)` succeeds as `file:///in`, so `ValidateUrl` answered a relative webhook URL with "The URL must use https." instead of "The URL must be an absolute URL." (still refused, wrong reason). `ValidateUrl` now treats a leading `/` or `\` as relative before parsing | CI run 44320740302 (Spark.Tests 2/4): the relative-URL case red on Linux, green on Windows; after the fix 7/7 in a Linux container (`mcr.microsoft.com/dotnet/sdk:11.0`, from a `git archive` copy). Local: 7/7 and 9/9 (`dotnet test --filter`), ng-spark vitest 3 files / 15 tests, `tsc -p tsconfig.spec.json` exit 0 |
| D38 | **Patch coverage toward 95% (owner: "let's try to get the code-coverage up to 95% or something").** Starting point: 89.3% (3105/3477 lines) on PR #694 at 1030e59a7, codecoverage MCP. All new tests, no production change: `WebhookGeneratorTests` (Cli.Tests, 7: every schema shape, colliding names, refusals, file/HTTP/stdout I/O, both commands); `AppsBuilderTests` (4: builder and catalog startup refusals); `AppsCallerTests` (2: a signed-in principal without a NameIdentifier gets 401 from all 25 `/spark/apps` routes; the anonymous catalog lists extra signers' public keys); `WebhookReceiverUnknownEventTests` (2: untyped and unreceived events reach `UnknownWebhookMessage` with raw data; a second receiver on one path is refused); `ReceiverTests` +2 (default processor hooks, result/context properties, secret bounds); `spark-apps.service.spec.ts` +3 (every call's method, body and parameters; catalog/ping unwrapping; status 0 for a non-HTTP error). Measured at 790c15564: **94.1% (3273/3477)**. Round 2: `WebhookDeliveryTests` +3 (an SSRF-refused destination fails at once and counts against the endpoint; a network error is a logged attempt and a body that drops mid-read has no excerpt; a retry for an endpoint disabled meanwhile is not sent) and `spark-webhooks.component.spec.ts` +2 (load failures, no owner, saving an edit, unticking, ping). Trap found: `SafeHttpMessageHandler.CapAsync` opens the response stream inside `SendAsync`, so a test body must fail on *read*, not on stream creation. **Test defect found by CI** (run 44334449613, Spark.Tests 3/4): `WebhookOrderingHaltTests` saw an empty `Disabled` list. `SettleAsync` saves the halted endpoint (`WebhookDeliveryHandler.cs:216`), awaits `scheduler.CompleteAsync` (217) and only then tells `IWebhookEndpointDisabledHandler` (219); the test waited on `Enabled == false` and asserted the handler at once. The Gone and the failure-window tests had the same race (they waited on a settled delivery, saved before the call). All three now wait on the handler itself (`AppsTestHost.UntilDisabledHandlerToldAsync`); the engine's order (persist, then notify) is right and unchanged. The remaining uncovered lines in `*Endpoints.cs` sit on declarations and `[Inject]` fields (source-generator line mappings), while every handler branch runs in `AppsCallerTests`. Security: Spark.Apps ships no Model, actions or rights (only `translations.json`), so no app needs new security.json grants; the Organizations layer it pulls in is bound in SparkId (`organizations:users` → Signed-in users) and switched off in CodeCoverage (D34e). |
| D39 | **CodeCoverage's webhooks page, after #694 merged (owner: "can we also implement the frontend changes? … Try to use the generic components as much as possible").** CodeCoverage mounts the library's own pages with `withSparkApps({ apps: false })` (direct webhooks only, D34: no `EnableApps()`), and has no component of its own. Gap: the server maps `/spark/apps` only with `CodeCoverage:Webhooks:Enabled`, which is off and set nowhere in the repository, while a mounted page's account-overview link was unconditional, so every user would have been offered a page whose API is a 404. Fix, generic: `SparkAccountOverviewLink.available?: () => Promise<boolean>`, run in an injection context; the overview hides such a link until it resolves true, and keeps it hidden on false or a rejection. That is the same rule its own server-switched pages already follow through `/spark/auth/capabilities`. `withSparkApps()`'s webhooks link probes `GET /spark/apps/webhooks/catalog`, the one anonymous Apps route (`webhooksServed`). A typed URL while webhooks are off still shows the page's "load failed" error | `spark-account-overview.component.ts`, `apps-routes.ts`. Specs: `account-pages.spec.ts` (a probed link shows on true and hides on false or a rejection; links without a probe are unchanged; the probe can `inject()`), `apps-routes.spec.ts` (the webhooks link carries the probe, which is true on 200 and false on 404) |
| D40 | **Webhooks on in CodeCoverage's production (owner: "Yes, let's enable webhooks on my vps deployment").** `docker-compose.yml` sets `CodeCoverage__Webhooks__Enabled=${CODECOVERAGE_WEBHOOKS_ENABLED:-true}`, so it is on unless the server's `.env` says false (documented in `.env.example`). The app's own default stays off (D34d), so local runs, test hosts, the route snapshot and `CsrfSurfaceTests` are unchanged. The deploy downloads the compose file from master, so this takes effect on the first deploy after the merge. Checked first: the two webhook queues (`SparkAppsQueues.Events`, `.Deliveries`) no longer cost a RavenDB subscription each. Messaging runs one shared subscription (`MessageFeeder`), and production's Community licence caps a database at 3 | `apps/CodeCoverage/docker-compose.yml`, `apps/CodeCoverage/.env.example`; `MessageFeeder.cs:11-24` |
| D41 | **CodeCoverage's event set, after D40 (owner: "I'm not sure coverage.build.finalized is the correct event to react to, or the correct name … coverage.report.received, coverage.report.completed … Check if you also can add events for the merge-queue, dependency-updater, and/or other features where webhooks would be useful. You can change or keep the names however you find relevant").** Supersedes D34(a)'s single event. Ten events, each an `[WebhookEvent]` record in its feature's folder: **coverage** (`coverage:read`, `Webhooks/CoverageWebhooks.cs`): `coverage.report.processed` (one upload parsed or failed, with each report file's outcome; keyed `{build}/{session}`) and `coverage.build.completed` (D34's event, renamed: "finalized" is the code's word, "completed" the reader's; keyed by the build). The owner's `coverage.report.received` is left out: an upload is acknowledged in the upload's HTTP answer, before anything is known about it, and `processed` follows within seconds with the outcome a receiver can act on. **Merge queue** (`merge_queue:read`, `MergeQueue/MergeQueueWebhookEvents.cs`): `merge_queue.entry.queued`, `.merged` (with the merge commit), `.removed` (`evicted` with its reason, or `dequeued`); keyed `{entry}/{run}/queued` and `…/ended`. A refused `/queue` never entered the queue and raises nothing. **Dependency updater** (`dependencies:read`, `Dependencies/DependencyWebhookEvents.cs`): `dependencies.pull_request.opened` (keyed `{run doc}/{run}/opened/{number}`) and `dependencies.run.completed` (with its outcome; `…/completed`). **Versioning** (`versioning:read`, `PackageVersioning/VersioningWebhookEvents.cs`): `versioning.run.completed` (versions and tags; keyed by the `VersioningRun` id; the record is `VersioningRunResult`, because `VersioningRunCompleted` is already the forge event of that name), `backport.attempted` (every outcome `BackportAttempts.RecordAsync` records; keyed `{attempt}/{outcome}/{pull request}`) and `backport.merged` (keyed `{repository}/{number}/merged`). **How they are raised:** `CoverageWebhookPublisher` (scoped) publishes in the scope's session (the caller's, passed in until #536 D50), so the event commits with the state change, and does nothing when webhooks are off (no `IWebhookPublisher` registered, D34d) or the repository has no owner login. Every handler is a message handler (at least once), so every publish is keyed (D34b). Left out: the platform lifecycle (global, no account owner), PR-size labels and onboarding pull requests (no receiver asked). **One registration, not per-feature providers (owner: "it would probably be best to provide an interface IWebhooksProvider … But we don't do such a thing right now. The application is just a monolith, I guess that's fine").** `AddCoverageWebhooks` registers all ten; the records live with their features | Tests: `CodeCoverage.Tests/_Infrastructure/RecordingWebhooks` (a recording `IWebhookPublisher`); `ParseSessionRecipientTests.A_parsed_upload_raises_coverage_report_processed_for_the_repository_account`; `MergeQueueEngineTests` Case 1 (queued then merged) and the hand-authored-conflict eviction (removed, `evicted`); `DependencySagaTests` R3 (pull request opened) and R14 failed apply (run completed); `VersioningControllerTests.A_run_on_the_default_branch_tags_records_and_reports`; `BackportLinkRecipientTests` (merged, and a hand-pushed attempt); `CoverageWebhooksTests` (renamed event; `With_webhooks_on_the_catalog_lists_the_ten_events_and_each_payload_matches_its_schema`: names, permissions, and every payload's fields equal its published schema's) |
| D20 | **The official reference library for interop tests is NuGet `StandardWebhooks.StandardWebhooks`** (1.3.0, author "Standard Webhooks"), not `StandardWebhooks` (1.1.2, Codefactors, third party) | S4: NuGet search, 2026-11-18 |

## 4. Design

### 4.1 Packages

```
libs/webhooks/MintPlayer.Spark.Apps                server: events, catalog, endpoints, apps, installations, delivery
libs/webhooks/MintPlayer.Webhooks.Receiver         netstandard2.0 (own semver): Standard Webhooks sign+verify, typed dispatch base, HandleAsync(headers, body)
libs/webhooks/MintPlayer.Webhooks.Receiver.AspNetCore  net11.0: MapWebhookReceiver<TProcessor>(path)
libs/webhooks/MintPlayer.Webhooks.Ed25519          net9.0;net10.0;net11.0: opt-in v2a signer + verifier over NSec (D21)
libs/webhooks/MintPlayer.Spark.Webhooks.Receiver   Spark adapter: verify → BroadcastOnce(webhook-id) → IRecipient<T>
libs/node_packages/webhooks-receiver               @mintplayer/webhooks-receiver (Node/edge: verify + typed dispatch)
libs/node_packages/ng-spark/apps                   @mintplayer/ng-spark/apps entry point (developer settings, install consent, deliveries)
libs/cli/MintPlayer.Spark.Cli(.Commands)           `spark webhooks generate --catalog <url|file> --lang cs|ts`
```

The **signer and verifier live in `MintPlayer.Webhooks.Receiver`**, and the server references them. That way sending and checking cannot
drift apart, and interop tests against the official `StandardWebhooks` library prove both.

### 4.2 Domain (RavenDB, all ids natural or UUID; no string splicing into RQL)

- `WebhookEventType`: the catalog row, built from `[WebhookEvent]` and the entity-event registrations. Fields: name (dot-delimited
  `[a-zA-Z0-9_.]`, validated), required permission, JSON Schema, description (from the `///` summary), version.
- `App`: owner (user or org), slug, name, description, homepage, `OidcApplicationId`, webhook URL and active flag, encrypted
  signing secret(s), requested permissions (`resource:read|write`), subscribed event types, public flag, setup/callback URLs.
- `AppInstallation : IOrganizationOwned` (or user-owned): App, target, **granted** permissions (a subset of requested, never more), the
  events in effect, suspended flag, installed-by and when.
- `WebhookEndpoint`: a direct hook, owned by a user or org. URL, encrypted secret(s), event types, active/disabled with a reason,
  and a failure streak start.
- `WebhookDelivery`: one per (event, destination). `webhook-id`, event type, destination (App+installation or endpoint), payload
  (or a reference to it), attempts (time, status, duration, truncated response excerpt, error), outcome, and a redelivery-of link. Its
  own retention defaults to 30 days and is configurable. Owners can read their own; App owners can read their App's.

### 4.3 Flows

1. **Publish.** `IWebhookPublisher.PublishAsync(evt, owner)` writes one `WebhookEventRaised` message through `IMessageOutbox`,
   in the scope's session (the one the business write saves; no session argument since #536 D50), so the event exists only
   if the business write commits.
2. **Fan-out** (an `IRecipient<WebhookEventRaised>`). It resolves:
   - active installations on the owner whose App subscribes to the type and whose **granted** permissions cover it;
   - active direct endpoints on the owner subscribed to the type.

   For each destination it applies `IWebhookPayloadShaper` (default: full snapshot), creates a `WebhookDelivery`, and broadcasts a
   `DeliverWebhook` onto queue `spark-apps-webhooks` with the dedup key `deliveryId`.
3. **Deliver.** The handler signs the body (`v1` with every active secret during rotation, and `v2a` when enabled) and POSTs through
   SafeHttp. The client is configured with `FollowRedirects = false` (a 3xx comes back as-is and counts as a failure), `Timeout = 15s`,
   `ConnectTimeout = 5s`, and a small `MaxResponseBytes`, because only an excerpt is logged (S6: all four already exist in
   `SafeHttpOptions.cs:35-69`; SafeHttp needs no change).
   - 2xx: success.
   - 410: disable the destination; `NonRetryableException`.
   - 429/502/504 with `retry-after`: `RetryAfterException`.
   - Anything else: throw, so the queue backs off.

   Every attempt is recorded on the `WebhookDelivery`.
3a. **Ordered mode** (D22, `PerDestination`). Messaging has no per-key lane (S3), so ordering is a **chain** rather than a queue
   feature:
   - The fan-out gives each `WebhookDelivery` a per-destination sequence number. A `WebhookDestinationCursor` document is updated
     with optimistic concurrency, so two concurrent fan-outs cannot take the same number.
   - Only the cursor's **head** delivery is broadcast. When the head reaches a terminal state (success, exhausted or cancelled), the
     handler broadcasts the next one in the same session (`IMessageOutbox`), so the chain cannot stall between two writes.
   - On an exhausted head, `OnExhausted = Skip` (the default) moves on. `Halt` keeps the destination paused until the owner redelivers
     or skips from the deliveries page.
   - The breaker of D14 is not needed in ordered mode, because there is never more than one in-flight delivery per destination.

   Spike **S9** (run in M3) proves the chain under concurrent publishes and a host crash between the terminal write and the next
   broadcast.
4. **Exhaustion and auto-disable.** When all attempts fail, the delivery is marked failed. A destination with nothing but failures for 5
   days (Svix rule, configurable) is disabled, and its owner is told: by mail when the Mail package is present, by notification when
   Notifications is.
5. **Redelivery and ping.** Redeliver re-broadcasts the same payload and the same `webhook-id` as a new delivery linked to the original. A
   `ping` event is sent when an endpoint or App webhook is created or its URL changes.
6. **Install.** `GET /apps/{slug}/installations/new` shows a consent screen listing the requested permissions and events, with a choice
   of target (the user, or an org where the user is Admin or Owner). The user confirms; the installation is created, the App gets an
   `installation.created` event, and the user is redirected to the setup URL.
   - A permission upgrade on the App needs the installer to accept it again before it takes effect (GitHub behaviour).
7. **App token.** The App POSTs to the IdP token endpoint with a `private_key_jwt` client assertion and an `installation_id` (a token-exchange
   or `client_credentials` extension; S2). It receives a short access token (1 h) whose scopes are the installation's granted permissions
   and which carries the installation, target org and user claims. Spark resource-server `[RequireScope]` checks apply, and a group
   provider maps the token to security.json groups (S2).

### 4.4 Flexibility seams

`IWebhookPayloadShaper` (thin/full or redaction per event and destination), `IWebhookDestinationResolver` (who receives an event),
`IWebhookTransport` (default SafeHttp; tests use an in-memory one), `IWebhookSigner` (Standard Webhooks; others pluggable),
`WebhookDeliveryOptions` (queue backoff, timeout, retention, auto-disable window, payload cap), `IAppPermissionCatalog` (declared
permissions and labels). Every default is registered with `TryAdd`.

### 4.5 Security checklist (reviewed in every milestone)

- No string splicing into RQL. Event type names and permission names are validated by an allow-pattern; values are parameters.
- SSRF: SafeHttp for every send, re-validated on each attempt. Redirects are refused. HTTPS only, except a development opt-in.
- Secrets are encrypted at rest, never logged, shown once on creation, and rotatable with overlap (old secret valid for 24 h by default).
- Receivers compare in constant time, reject timestamps more than 5 min off, and dedupe on `webhook-id`.
- Payloads never exceed what the installation's granted permissions allow. The fan-out re-checks against the current grant, not the one
  at publish time.
- Private-repo and private-org existence must not leak through install URLs or deliveries (see the existing memory on existence oracles).
- Every new endpoint updates `CsrfSurfaceTests` and the route snapshot. security.json or model JSON edits run the synchronizers.

## 5. Spikes

### Verdicts (M0, 2026-11-18)

- **S1 → D19.** Use `JsonSchemaExporter` at runtime with Strict number handling and a `title` per type. No generator is needed.
- **S2 → D16, D17.** A `client_credentials` request with `installation_id` goes through an IdP contributor seam; introspection refuses
  suspended installations early; a group provider maps the token to security.json groups.
- **S3 → D14.** Messaging fits, but `MaxConcurrency` must be raised and a per-destination breaker added. Retries can be up to 30 s late.
  The delivery log stays its own entity, because messages expire after 7 days (`SparkMessagingOptions.cs:91`).
- **S4 → D20, plus a question.** The interop library is `StandardWebhooks.StandardWebhooks`. **.NET 11 has no Ed25519 in the BCL**
  (reflection over the crypto assembly, runtime 11.0.0). `v2a` would therefore need a third-party library (NSec, which wraps native
  libsodium, or managed BouncyCastle). See O6.
- **S5 → D15.** Use ASP.NET Data Protection with the existing `sdp1:` pattern.
- **S6 → §4.3 step 3.** SafeHttp already has `FollowRedirects = false`, `Timeout`, `ConnectTimeout` and `MaxResponseBytes`. No change is
  needed.
- **S7 → D10.** The engine already implements both versioning rules, so no engine change is needed. Side finding: the `netstandard2.0`
  source generator packages are "free" but tagged `v11.x` from the seed, and a free package keeps its last tag's major
  (`VersionCalculator.cs:46-47`). Under the new rule they will stay on 11.x and climb on breaking changes. Re-seeding them at `1.0.0`
  would be a tag push, so it is left to the owner (O7).
- **S8 → D18.** Installations target CodeCoverage's `Account` through a pluggable owner provider. Candidate events, with where each is
  raised:
  - `coverage.build.finalized` (`Ingestion/BuildFinalizer.cs:15-55`)
  - `coverage.report.ingested` (`Ingestion/UploadIngestor.cs:75`)
  - `mergequeue.merged` (`MergeQueue/MergeQueueEngine.cs:181`)
  - `package.released` (`PackageVersioning/UpstreamReleases.cs:84`)
  - `dependency.gate_failed` (`Dependencies/Lifecycle/DependencyLifecycleRules.cs:207`)

  The payloads must respect `ISparkVisibility`: private-repository existence must not leak (see the existence-oracle memory).

### The spikes as planned

| # | Question | Exit criterion | Timebox |
|---|---|---|---|
| S1 | **Catalog generation.** A Roslyn source generator over `[WebhookEvent]` records, or `System.Text.Json.Schema.JsonSchemaExporter` at runtime? Memory notes generator limits around records | A catalog endpoint that returns OpenAPI 3.1 `webhooks` for 2 sample events, including nested types, enums, DateTimeOffset and nullable fields | 0.5 d |
| S2 | **Installation token through the IdP.** Extend `client_credentials` with an `installation_id`, or use token exchange (RFC 8693) with the installation as the resource? How does an org-scoped grant sit beside `OidcGrant`? Can `IGroupMembershipProvider` map token scopes to security.json groups? | A test that issues a token, calls a `[RequireScope]` endpoint, and is refused once the installation is suspended or a scope is missing | 1 d |
| S3 | **Messaging fit.** 8 attempts with backoff up to 10 h; per-queue concurrency; does one endpoint that always times out starve the queue (head-of-line)? Is a per-destination rate limit or lane needed? | A measured test with one dead and one healthy endpoint, where the healthy deliveries stay within their SLA | 0.5 d |
| S4 | **Standard Webhooks interop.** Check the exact NuGet id of the official library. Is `v2a` ed25519 available in .NET 11 BCL, or does it need a package? | Our signer's output is verified by the official .NET and JS libraries, and theirs by our verifier, for `v1` and `v2a` | 0.5 d |
| S5 | **Encrypting secrets at rest.** Is there an existing Spark pattern (IdP signing keys? ASP.NET Data Protection persisted in Raven?) | One mechanism chosen, with key rotation and the multi-instance deployment answered | 0.5 d |
| S6 | **SafeHttp for webhooks.** Can redirects be turned off per client, and is response-body capping configurable? Can the delivery log get an attempt's timing and status without the body? | Config confirmed, or the smallest SafeHttp change identified | 0.25 d |
| S7 | **Versioning engine and the non-Angular npm package.** What does the engine do with an npm package that has no `@angular/core`? What change gives D10's independent semver? Also: `MintPlayer.Webhooks.Receiver` for consumers on net8/net10 — multi-target, and what major then (see O2)? | An engine rule plus `coverage.yml` config, proven with a dry run | 0.5 d |
| S9 | **Ordered chain** (D22, run in M3). Does the head → next chain hold under concurrent publishes to one destination, and does it recover after a crash between the terminal write and the next broadcast? | Tests: 50 concurrent publishes to one destination arrive strictly in sequence; a simulated crash resumes the chain; `Halt` pauses it, and redeliver or skip resumes it | 0.5 d |
| S8 | **CodeCoverage owners.** CodeCoverage owners are forge owners (GitHub orgs/users), not Spark `Organization`s. How do installations target them? | A mapping chosen (adapter `IWebhookOwnerResolver` or Organizations adoption), with authorization checked against `reference_coverage_authorization_inventory` | 0.5 d |

## 6. Milestones (one PR, TDD red → green per milestone, full test run once at the end)

| M | Scope | Done when |
|---|---|---|
| M0 | Spikes S1–S8; verdicts written into §5; decisions updated | This file revised; owner reviews the open questions |
| M1 | `MintPlayer.Webhooks.Receiver` (`netstandard2.0`): Standard Webhooks `v1` sign and verify, rotation, tolerance, `WebhookProcessor` dispatch base, `HandleAsync(headers, body)`. `MintPlayer.Webhooks.Receiver.AspNetCore`: `MapWebhookReceiver`. `MintPlayer.Webhooks.Ed25519`: the `v2a` signer and verifier (D21) | Interop tests green against `StandardWebhooks.StandardWebhooks` (D20) for `v1` and `v2a` |
| M2 | `MintPlayer.Spark.Apps` skeleton: `AddApps`, `[WebhookEvent]`, catalog build (S1), `GET …/webhooks/catalog` (OpenAPI 3.1) | The catalog snapshot test holds 2 sample events |
| M3 | Direct webhooks and the delivery engine: `WebhookEndpoint`, `IWebhookPublisher` (outbox), fan-out, deliver (SafeHttp), `WebhookDelivery` log, retry and 410/429 rules, auto-disable, redeliver, ping, secret rotation, retention job (Cron) | Tests: success, retry, 410, retry-after, auto-disable, redeliver keeps `webhook-id`, no delivery when the business write rolls back |
| M4 | Apps: registration on `OidcApplication`, keys (`private_key_jwt`), App webhook, requested permissions and events, public/private flag | An App is created and receives a ping |
| M5 | Installations: consent flow, user and org targets, permission upgrade re-consent, installation token (S2), resource-server scopes, permission-gated fan-out, `installation.*` events | Test: an event outside the granted permissions is never delivered; a token is refused after suspension |
| M6 | Entity lifecycle events: `AddEntityEvents<T>`, which hooks PersistentObject create/update/delete and uses the read-permission filter | Create/update/delete each raise exactly one event; an unreadable entity is never sent |
| M7 | Angular `@mintplayer/ng-spark/apps`: developer settings (Apps, keys, webhook, permissions), direct webhooks, deliveries plus redeliver, install consent, installations list. ng-bootstrap components; generic po/query pages where possible | Pages work in the demo app; zoneless; no full page reloads |
| M8 | Receivers: `spark webhooks generate --lang cs\|ts`, `MintPlayer.Spark.Webhooks.Receiver` (verify, then `BroadcastOnceAsync(webhook-id)`, then `IRecipient<T>`), `@mintplayer/webhooks-receiver` | E2E: a Spark demo receives a generated, typed event from another Spark demo (`SparkAppTestHost`) |
| M9 | CodeCoverage dogfood: events such as `coverage.report.completed` and `coverage.threshold.failed`, owner mapping (S8), behind a setting that is off until enabled in production | CodeCoverage tests green; the setting is off by default |
| M10 | Docs and release: a site-developer guide and a receiver guide in `docs/`, translations goldens, CSRF/route snapshots, package READMEs. (The D10 rule is already in CLAUDE.md, written in M0, and the engine needs no change) | Owner review |

## 7. Open questions

All answered by the owner on 2026-11-18: O1/O3 → D22, O2 → D10/D12, O4/O5 → D23, O6 → D21, O7 → D24. They are kept below for the record.

- **O1 Ordering.** Does any event need per-resource ordering, or is "unordered, dedupe on id, carry `occurred_at`" enough (Stripe/Svix)?
  Proposed: unordered.
- ~~**O2 .NET receiver target framework.**~~ Resolved by D10 and D12: the core targets `netstandard2.0` (own semver), and the ASP.NET
  Core glue targets `net11.0`.
- **O3 Payload cap.** Proposed: 256 KB per delivery. A bigger payload is sent thin automatically (ids plus a fetch URL).
- **O4 Delivery log content.** Store the full payload for redelivery (30 days), or recompute it from the event? Proposed: store it,
  with a size cap. Response bodies are kept as a 2 KB excerpt.
- **O5 App manifest flow** (create an App from a JSON manifest, GitHub style). Proposed: out of v1.
- **O6 `v2a` (ed25519) signatures.** The BCL has none (S4). Options: ship `v1` HMAC only and keep `IWebhookSigner` open for `v2a` later
  (proposed); or add NSec (native libsodium) or BouncyCastle to the server and to the `netstandard2.0` receiver.
- **O7 Generator package majors (outside #691).** Re-seed the `netstandard2.0` generator packages at `1.0.0` to match the new rule, or
  leave them on 11.x? Re-seeding pushes tags.

## 8. Non-goals (v1)

An App directory or marketplace; billing; mTLS to receivers; CloudEvents envelopes; GitHub-style signature headers; webhooks for
anonymous users; event filtering beyond the type (for example "only repo X"), which is noted as a future seam on the destination
resolver.
