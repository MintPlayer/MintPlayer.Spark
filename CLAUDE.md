# MintPlayer.Spark — repository instructions

## Searching: always exclude `node_modules`

Every recursive search over the repository leaves out `node_modules` (owner, 2026-11-26). The root and every app's
`ClientApp` have one, and the build output (`bin`, `obj`) and the agent worktrees (`.claude/worktrees`) multiply the files
again. A `grep -r` over `tests/` that walked them ran past the tool's 2-minute timeout; the same search without them answers
at once.

- **`grep -r`:** pass `--exclude-dir=node_modules --exclude-dir=bin --exclude-dir=obj`, add `--exclude-dir=.claude` for a
  search from the root, and narrow it with `--include=*.cs` (or the file type you want).
- **`find`:** prune them: `find . -name node_modules -prune -o -name bin -prune -o -name obj -prune -o -name '*.cs' -print`.
- **The Grep and Glob tools:** give them a `path` or a `glob` that keeps out of those directories.

## `apps/` holds applications, and four of them are production

`apps/` (renamed from `Demo/`) holds the five demos **and `apps/CodeCoverage`**, which is not a demo:
it is the coverage server running at coverage.mintplayer.com, absorbed from `MintPlayer/CodeCoverage`.
Treat changes to it as production changes. Its docs are in [docs/code-coverage/](docs/code-coverage/README.md).

**`apps/SeoTester`** is production too: the SEO analyzer at seotester.mintplayer.com (#268, https 5013),
deployed beside CodeCoverage on the same VPS. Treat changes to it as production changes. Its docs are in
[docs/seotester/](docs/seotester/README.md); its plan and decision log are `docs/seo_analyzer_PRD.md`.

**`apps/MintPlayer`** is production as well: mintplayer.com (https 5015), rewritten from the legacy
`MintPlayer/MintPlayer` repository and deployed on the same VPS. Its RavenDB database is `MintPlayer` on the shared
server, and the users are the legacy site's real accounts. Its plan, decisions and log are in
`docs/mintplayer_website_PRD.md` and `docs/mintplayer_website_plan.md`.

**`apps/Mercator`** is production too, from its first deploy: the surveyors' DWG/DXF viewer and CAD at
mercator.mintplayer.com (https 5021), with open sign-up, on the same VPS. Its RavenDB database is `Mercator` on the shared
server, and the users' drawings are their own (a drawing is visible only to the account that created it, D26). Treat
changes to it as production changes. Its plan, decisions and log are in `docs/mercator_PRD.md` (deployment: §5.31) and
`docs/mercator_plan.md`.

**`apps/Mintbeats`** is production too, since 2026-12-27: the music studio at mintbeats.mintplayer.com (#731, https 5023,
database `Mintbeats`), with open sign-up, on the same VPS. Treat changes to it as production changes. A song is visible to its owner and members only; its content is outside the Spark model, one JSON
document per track, saved as deltas under one version. Its plan, decisions and log are in `docs/mintbeats_PRD.md`.
`mintbeats-deploy.yml` runs only while the repository variable `MINTBEATS_DEPLOY_ENABLED` is `true`, as it is now.

- **`apps/SparkId`** is the demo identity provider (https 5011). HR, Fleet and QnA sign in against it,
  and Fleet validates the machine tokens it issues. Identity-provider work lands there, not in HR
  (`docs/identity_provider_platform_PRD.md`).
- **`apps/DemoApp`** is the minimal Spark app: core only, no Authorization, no identity provider. It
  is the guides' running example and the only app on plain `AddSpark` (SPARK030). New features don't
  land there.
- **`apps/SqlDemo`** is the relational providers' demo (#536): Spark on **PostgreSQL** (`UsePostgreSql`,
  `ConnectionStrings:Spark`). Its schema is in `Migrations/PostgreSql`, written by `--spark-synchronize-model`, and its
  book list is a SQL view (`Views/Books_WithAuthor.cs`). Its E2E host (`SqlDemoTestHost`) needs a PostgreSQL server:
  `SPARK_TEST_POSTGRESQL`, or else the embedded instance the test package starts.
- **`apps/Readings`** is the replication demo (#756 D11), on PostgreSQL too (https 5019): it keeps a copy of SqlDemo's
  authors, and the replication registry is a PostgreSQL database (`ConnectionStrings:SparkModules`). Its E2E host
  (`ReadingsTestHost`) starts beside SqlDemo's in SqlDemo's collection.

Two consequences worth knowing before editing it:

- The app is named **CodeCoverage**, not Coverage, and that is load-bearing. `**/coverage/` in
  `.gitignore` matches a path component equal to `coverage`, case-insensitively on Windows, so a
  directory named `Coverage/` would be silently untracked. Never rename it back.
- Its RavenDB database is still called `Coverage` and its `[SparkAuthorize(..., Coverage)]`
  resources still say `Coverage`. Those are production data and authorization identifiers, not
  naming leftovers.

**Every app is store-neutral, and a new app is too** (#756). It names its store in one line of `Program.cs`, uses no
`Raven.*` type anywhere else but a data migration (SPARK069 is an error in an app, with no suppression left), declares its indexes as
`SparkView`s, and its tests run on the neutral harness: its `SparkDatabase=Any` classes also run in CI's PostgreSQL job.
HR and Fleet keep RavenDB as their store, because they carry the ETL proof of concept. How to write or port one:
`docs/guide-relational-stores.md`, "Porting a RavenDB app".

## Running the apps: never start the Angular dev server yourself

Every app (`apps/CodeCoverage`, `apps/DemoApp`, `apps/Fleet`, `apps/HR`, `apps/QnA`, `apps/SparkId`, `apps/SqlDemo`, `apps/Readings`) hosts its SPA through
**`UseAngularCliServer`** — the ASP.NET Core host spawns `npm start` itself and proxies it. So:

- **`dotnet run` is the whole command.** Do not run `ng serve` / `npm start` alongside it; a second
  dev server just fights for ports.
- **Do not run `ng build` / `ng test` against that workspace while the host is running.** It is
  unnecessary (the host builds), it shares `.angular/cache` with the live dev server, and it can
  wedge the file watcher.
- **To see a client change:** save the file. The dev server rebuilds and the browser live-reloads.
- **To see a *server* change:** restart the host — watch mode does not reload C#. Kill the whole
  `dotnet run` process **tree**, not just the child `<App>.exe`, or the next build fails with
  MSB3027/MSB3021 "file is locked by <App>".
- **If output looks stale**, suspect a wedged watcher rather than your code, and restart the host.

The host prints the dev server's own port (`➜ Local: http://localhost:NNNNN/`) once it is ready;
that is the signal the app is actually serviceable, not `Now listening on:`.

## Running the test suites

**CI is the test run: never run a sweep on this machine** (owner, 2026-11-12, 2026-11-14 and 2026-12-01). CI runs
for this public repository are free, but they take time; a local sweep takes longer still, and it loads the machine
the owner works on.
- Push finished work and open its pull request: the pull request's checks are the sweep. Never run
  `npm run test:affected` here, and stop one that is running.
- **Run no tests at all here, not even one class** (owner, 2026-12-23: "Don't run the tests here. It takes too long").
  That covers `dotnet test`, `nx test` and vitest, on every store. Compiling is fine. Write the code and its tests,
  compile, push, and open the pull request.
- Never push unfinished work just to get a run.
- A plan's "gate: run `test:affected`" step is obsolete: the gate is push, pull request, and its checks.

**CI layout:** `.github/workflows/test.yml` (reusable, called by both `pull-request.yml` and the master
`publish-release`) runs every suite as a parallel job: `MintPlayer.Spark.Tests` in three shards, E2E in four jobs (Mercator
in three shards, every other app in "E2E apps"), CodeCoverage.Tests, the database legs (SQL Server in three jobs,
PostgreSQL in four), the named groups of smaller suites (library + git + app, Angular + the dependency action's integration
tests) and a catch-all "SeoTester and other suites". Each job uploads its coverage reports as an artifact, and one coverage job uploads them
together. On master, the Release build + version + pack (`release`) runs after the tests, because its versioning step
pushes the tags (#544 D3), and `publish` follows it.
- "build + verify" leaves the Angular apps to a parallel `Angular apps` job
  (`--exclude='*,!@spark-demo/*,!@spark-apps/*'`; `nx affected` ignores `--projects`), and skips the `*.Tests`
  projects, which each test job compiles itself (`test` depends on `build`).
- The app projects have no `implicitDependencies` on their ClientApp, so an app's tests build no Angular production
  bundle. The E2E host still builds a stale bundle itself.
- The measurements behind this layout are in PR #511 and PR #531.

- **Keep the run at 20 concurrent jobs or fewer.** A public repository gets at most 20 runners at once,
  and GitHub has no job priority: at 22, Spark shard 2/4 waited 2.3 min for a runner and finished last
  (run 39827710856). The action bundles are therefore verified at the end of "build + verify", and the
  dependency-action integration tests are a step of the Angular job, in four groups (`DEP_ACTION_IT_GROUP` takes a
  comma-separated list). A new matrix entry should join an existing job unless it is long enough to set the pace.

- **Shards:** `tools/test-shard.mjs` packs the test classes into N groups by
  `tools/test-shard-weights.json` (seconds per class, for every sharded project). Shards 1..N-1 run their classes and shard N runs
  everything else, so a new class can never be skipped. Unset `SPARK_TEST_SHARD` and the command runs
  unchanged, which is what local runs do. When the shards drift apart, regenerate the weights from a
  run's trx files: `gh run download <run> --pattern 'coverage-spark-*'` (or `coverage-e2e-*`,
  `coverage-seotester-*`), then `node tools/test-shard.mjs --timings <project dir> <trx files>`, which
  merges into the file.
- **One app's E2E tests run one after another** (one xunit collection, one host), and a job builds each app it hosts one at a
  time. So an app with many browser tests gets jobs of its own: `namespace` in the matrix (`SPARK_TEST_NAMESPACE`), and its
  `!` in "E2E apps". `tools/test-shard.test.mjs` fails when the E2E jobs leave a test out or run it twice.
- **A new test project** lands in the catch-all "SeoTester and other suites" automatically. Give a long one its own
  matrix entry, or add it to a group, and add it to that job's `exclude` too.
- **The merge queue's rulesets require the summary job, not each job** (#714, Dec3 in
  `docs/merge_queue_required_check_renames_PRD.md`). Rulesets 2 and 3 require `pull-request`, which is green only when
  every other job is, plus the CodeCoverage App's own checks.
  - Renaming, joining or splitting any other job needs no ruleset change.
  - A new job in `pull-request.yml` goes into `pull-request`'s `needs`, or GitHub does not enforce it.
    `tools/verify-pull-request-summary.test.mjs` fails the pull request otherwise.
  - Renaming `pull-request` itself means running "Set up rulesets" again. Never edit the bot's rulesets by hand.
  - #714 was two renamed test jobs that a per-job ruleset still required: every queued pull request waited 60 minutes
    and was evicted. Spark switches to this shape when the setup runs after #714's deploy.

- When CI is red, read the failure from its log first:
  `gh run view <run> --job <job> --log-failed`, grepping for `Failed` and `Error Message`.
- Fix it from the log, compile, and push: CI runs the test again. Don't run the failing class locally (above).
- A local-only failure may come from the machine's environment rather than the code. For example,
  a `RAVENDB_LICENSE` that holds the Community licence gives a `LicenseLimitException` ("revisions
  1000 > licensed 2") that CI never sees.

**`MintPlayer.Spark.Tests` references four test databases** (RavenDB, InMemory, SqlServer, PostgreSql; #536 D35),
so its provider-neutral classes (`SparkTestDriver`, `SparkSharedDatabase`) need `SPARK_TEST_DATABASE` to pick one.
CI and `npm run test:affected` set `RavenDB`. A local run without it takes `RavenDB` too, but on CI (`CI` set) a missing
variable still fails, so a leg never silently runs another store (owner, 2026-12-07, #776). CI's `SQL Server` and
`PostgreSQL` jobs (#536 M9) run those classes again, selected by the trait `SparkDatabase=Any`, with
`MintPlayer.Spark.Relational.Tests`, each on a real server the job starts. The `PostgreSQL` job also runs the apps'
neutral classes (CodeCoverage, SeoTester, Mercator, Mintbeats, MintPlayer, DemoApp, QnA, SparkId; #756 M9), through `tools/test-shard.mjs`, which applies
the filter; a test target that runs this way lists `SPARK_TEST_FILTER` and `SPARK_TEST_DATABASE` in its inputs, or the
leg replays the RavenDB run's result from the Nx cache. A neutral class that takes `SparkSharedDatabase`
or a `SparkSharedHost<>` without a driver base declares the trait itself; `ProviderNeutralTraitTests` fails otherwise.
Since #777 every neutral class runs on those legs, so they are sharded (#777 D11): a matrix entry's `shardProjects`
(`SPARK_TEST_SHARD_PROJECTS`) names the suites its `shard` applies to, and the job's other suites run whole. A sharded
suite lists `SPARK_TEST_SHARD` and `SPARK_TEST_SHARD_PROJECTS` in its test inputs too.
The run is at the 20-job limit with them: a new matrix entry joins an existing job.

**A new test is store-neutral unless it tests RavenDB itself** (#777 D8). It derives from `SparkTestDriver<TContext>`
(or the shared twin), which readies the app's store with no host: it seeds through `SeedAsync` and asserts through
`OpenSession()`, with lower-case ids. Only a test of RavenDB itself (an index definition, a migration's RQL,
attachments, the request cap) goes on the pinned `RavenSparkTestDriver`; a case that tests a RavenDB mechanism inside
a neutral class skips elsewhere (`[SkippableFact]`, `Skip.IfNot(... == SparkStoreProviders.RavenDb, ...)`). How the
existing classes were sorted: `docs/store_neutral_test_driver_S6.md`.

### The local sweep: `npm run test:affected`

One script runs every **affected** test project, unit and E2E together (`tools/test-local.mjs`;
CI never calls it). Extra arguments go to `nx affected`, e.g. `-- --skip-nx-cache`. It is not run on the owner's
machine (above).

- **Licence:** set `RAVENDB_LICENSE` to the path of the **Developer** licence file,
  `C:\Repos\MintPlayer.Spark\.secrets\raven-license.log`. A shell started before that variable
  changed still has the old value; set it on the command
  (`RAVENDB_LICENSE='C:\Repos\MintPlayer.Spark\.secrets\raven-license.log' npm run test:affected`).
- **Coverage is off locally:** every test target has a `local` configuration (`-c local`) whose
  command drops the coverlet collector and vitest `--coverage`. The default configuration, which CI
  runs, is unchanged, and the different command keeps local and CI cache entries apart.
- **Parallel:** the script passes `--parallel=4` (CI keeps nx.json's 3). That gives the long
  CodeCoverage.Tests chain a slot early; at 5 a sweep ran out of memory.
- **E2E:** when it is affected, the script first builds the apps it hosts (`Fleet`, `QnA`) through
  nx, then sets `SPARK_E2E_SKIP_APP_BUILD=1` so `SparkAppTestHost` skips its own per-app
  `dotnet build`. The variable is opt-in; unset (CI) the host still builds. A new E2E host app must
  be added to `E2E_APPS` in the script, and to the E2E project's `project.json`: `implicitDependencies` for the app,
  the test inputs for its ClientApp. Without them a change to the app alone replays the suite's last result and
  coverage from the Nx cache, on CI too (#536, run 45814177990).
- Every RavenTestDriver base (`RavenSparkTestDriver`, `RavenSparkSharedDatabase`, `CoverageRavenTest`)
  deletes its databases without the server's 15 s confirmation wait, through
  `RavenDatabaseDeletion.DeleteOnDispose` in `PreInitialize`. This applies on CI as well.

**A test that fails only under load is a defect to locate, never "load" or "flakiness".** Three tests used to fail
only under a fully loaded sweep (`S_M3`, `ModerationVoteTests.M5`, `ComplexFieldIndexingTests.Verbatim_…`), and all
three were fixed at the root (`docs/contributions_PRD.md` §5c): S_M3 exposed a real sweeper bug, stale-index patches
that rewrote completed messages, and M5 and the Corax test waited on the wrong condition. None of them was CPU. Time
each step of the failing test (stopwatch laps, the server's own timestamps) and read the documents' revision histories
before naming a cause or changing a wait. **Do not run CPU burners** (`node -e "for(;;){}"`) on the owner's machine:
the owner works on it (2026-10-07). The sweep's timings, and what made it faster, are in `docs/contributions_PRD.md`
§5d.

**No test process uses the machine's proxy.** With Windows' WPAD auto-detection on, the first
`HttpClient` request to a host name in a process waited 1–10+ s for proxy discovery and failed a 10 s
test bound on an idle machine (`DevWebSocketEndpointTests`, 2026-10-07; 33 ms with the proxy off).
`tests/Shared/NoSystemProxy.cs` turns the proxy off for every `*.Tests` project through
`Directory.Build.targets`; a new test project gets it by being named `*.Tests`. Evidence in
`docs/test-suite-performance-PRD.md` §3, "No proxy in test processes".

**WireMock's first request scans the whole bin.** WireMock.Net 2.15 loads every DLL in the test
project's output (168) on its first request, 0.9 s warm and 10.8–24.6 s on freshly built binaries, which
failed the same 10 s bound (2026-10-08). `WireMockWarmUp` (Spark.Tests, `Webhooks/GitHub/_Infrastructure`)
pays it before the clock starts; a new test that bounds a first WireMock request needs it too. Evidence
in `docs/test-suite-performance-PRD.md` §3, "WireMock's first-request plugin scan".

## Credits: name everything of others that we use

Owner, 2026-12-29: "adding the credits to our markdown files is no problem. We should do so for anything we use in this repo." That covers code, networks, sounds and training data. The credit (name, makers, licence, link) goes in the `NOTICE.md` of the library that uses it, in the same pull request, and on the app's credits page when a visitor gets it (Mintbeats: `libs/music/bank/src/libraries.ts`).

## Generated files are never committed

A file that a build step writes is gitignored and regenerated (owner, 2026-12-01).

- **Polyglot's TypeScript twins** (`src/generated` in `libs/mercator/{cad,pcb}` and `libs/music/{mp3,guitarpro,note-hearing,splitter}`, and ng-spark's `scanning/src/gs1`) each have an Nx
  `generate` target: `node tools/polyglot-generate.mjs <csproj folder>`, which runs the Polyglot CLI the csproj pins.
  Without `GH_PKG_TOKEN` (every app image's Docker build, a fork) it restores that CLI from nuget.org alone, because
  `nuget.config` maps `MintPlayer.*` to GitHub Packages, which answers 401 without a token.
  Every target that reads a twin depends on it. Give a new consumer `dependsOn: ["generate"]` in the same project, or
  `["^generate"]` from a dependent.
- **A twin's `.pg` sources belong to another project's folder.** The twin's project therefore lists that project in
  `implicitDependencies`, so a `.pg`-only change still makes it affected. A published package also names them in
  `coverage.yml`'s `versioning.packages.<id>.inputs`, so that change still releases it.
- **ng-spark's `build` depends on `generate` alone, not `^build`.** Through the implicit dependency, `^build` would run
  a `--no-restore` .NET build of Gs1, and that fails inside the app images.
- **These are not build outputs, so they stay tracked:**
  - test goldens and snapshots;
  - the synchronized `App_Data` model;
  - EF migrations;
  - the ncc action bundles below, because GitHub runs an action from the repository;
  - `aitable.pg`, which is written by `tools/gs1/generate-ai-table.mjs`, run by hand.

## The committed ncc bundles: build them only from the main checkout

`apps/CodeCoverage/action/dist` and `apps/CodeCoverage/dependency-action/dist` are committed. The
pull-request workflow rebuilds each one and **fails on any byte difference** ("dist is stale").

- **The build is deterministic.** It is the same on Windows and Linux and across Node 24 minors.
  Measured on PR #522 (2026-10-16): Node 24.15.0 on Windows and 24.21.0 on Linux gave the same sha.
- **What does change the bytes is where `node_modules` resolves from.** ncc derives its module ids
  from relative paths. An agent worktree (`.claude/worktrees/*`) has no `node_modules` of its own, so
  dependencies resolve from the main checkout one level up. Every id then changes, and CI's rebuild
  differs on every line.
- **Guard:** `tools/ncc-build-guard.mjs` runs as `prebuild` in both actions. It refuses a build where
  `@vercel/ncc` or `@actions/core` resolves outside the checkout's own `node_modules`. Rebuild
  `dist` in the main checkout after the worktree's work is merged.
- **Never `npm ci` in a container on a writable mount of the repo.** It is a workspace install, and
  it wipes the root `node_modules`, replacing it with Linux symlinks. Use a read-only mount or a
  `git archive` copy.

## RavenDB queries: never splice strings into RQL

Never build RQL or a patch script by interpolating a string, even when today's callers only pass
constants. A helper that takes arbitrary strings becomes an injection the moment a caller passes
request data. (Owner, 2026-10-05, on `ForgeQualifiedIdVerifier`: "Make sure nobody can inject malicious
strings here. You're not escaping untrusted inputs here".)

- **Values** (ids, prefixes, filters, search text) always go through query parameters:
  `$p` + `AddParameter`, `IndexQuery.QueryParameters`, or patch-script `args`.
- **Identifiers** (collection, field path, index name) can't be parameters in RQL. Validate them
  against a strict allow-pattern before splicing, using the shared validator
  `RqlIdentifier.Collection(name)` / `RqlIdentifier.FieldPath(path)`
  (`libs/spark/MintPlayer.Spark.Abstractions/RqlIdentifier.cs`, public because apps and the
  Authorization package splice identifiers too). It throws `ArgumentException` on anything else.
  RavenDB's own escaper (`QueryFieldUtil`) is internal, so don't reach for it.
- Subscription queries take no parameters. There, constrain the input with an allow-list first, as
  the messaging queue names already are.
- Review every new migration, verifier and query builder for this.

## Versioning: major version is locked to the targeted platform

The major version of every published package in this repository is **not** a semver
signal we are free to bump. It states which platform the package targets, and it moves
only when that platform moves.

### npm packages (`@mintplayer/ng-spark`, …)

`@mintplayer/ng-spark-auth` no longer exists: it lives in `@mintplayer/ng-spark` as the
`@mintplayer/ng-spark/auth/*` entry points (#464/#490).

The major version **must equal the major Angular version the package is compatible with**.

- Compatible with Angular 22 → `22.x.x`
- Compatible with Angular 23 → `23.x.x`

A breaking change in our own API is **not** a reason to bump the major. Ship it as a
minor (`22.2.0` → `22.3.0`) and describe the break in the release notes. The major is
reserved for the Angular upgrade that actually makes the package require the new
framework version.

All npm packages in the workspace move their major **together**, in the same PR as the
Angular upgrade itself.

**A package without an Angular dependency is versioned on its own** (plain semver from `1.0.0`; a
break in its API is a major). The lockstep above applies only to packages that depend on Angular
(owner, 2026-11-18, for `@mintplayer/webhooks-receiver`, #691). The engine already treats an npm
package with no `@angular/core`/`react`/`vue` dependency as free (`ProjectGraph.cs:143`).

### NuGet packages (`MintPlayer.Spark*`)

The major version **must equal the major .NET version the package targets**.

- `net10.0` → `10.x.x`
- `net11.0` → `11.x.x` (current — the solution targets `net11.0` on the GA SDK 11.0.100; since PR #682 the packages
  release stable from `11.0.0`, except the two `Webhooks.GitHub*` packages, pinned to `preview` in `coverage.yml`
  while `Octokit.GraphQL` has no stable release)

Same rule as above: an API break inside a .NET generation is a minor bump, never a
major one.

The rule applies to packages that target **.NET (Core)** (`netX.0`). **A package that targets
only `netstandard` (or `net4x`) is versioned on its own** (plain semver from `1.0.0`; a break in its
API is a major) (owner, 2026-11-18, #691). A multi-target such as `netstandard2.0;net11.0` targets
.NET, so it follows the .NET major. The engine already does both (`MajorAnchor.FromTargetFrameworks`,
`MajorAnchor.cs:25-49`); a new free package starts at `1.0.0`, but an existing one keeps its last
tag's major (`VersionCalculator.cs:46-47`).

### Versions come from tags: never edit them by hand (#153)

Nobody bumps a version any more. The `release` job of `dotnet-build-master.yml` runs the in-repo
versioning action (`apps/CodeCoverage/versioning-action`, `mode: local` in `coverage.yml`), which
computes every changed package's next version and pushes a `<PackageId>/v<version>` tag. The pack
then reads the highest reachable tag (`MintPlayer.Versioning.MSBuild`, imported from
`Directory.Build.targets`), and the publish pushes everything with `--skip-duplicate`, so
unchanged packages are skipped. **Since #568 M11, Spark releases only from release lines** (`versioning.lines`
in `coverage.yml`): that job tags nothing on master, and runs the release on `release/dotnet-11.x` and
`release/angular-22.x`. **Both lines are current and move by themselves** (`versioning.lines.trigger: each-commit`,
`docs/automatic_releases_PRD.md`): when `dotnet-build-master.yml` succeeds on master, the CodeCoverage app promotes every
line whose packages changed, and the line's run publishes. It comments on the merged pull request, also when that run
fails. A `/release` comment still works; a `backport:` label is only for past lines. App deploys still come from master. The past lines (`dotnet-10.x`, `angular-21.x`) are not cut: their
cut points predate tag versioning, so each needs a bootstrap first (owner, 2026-11-06,
`docs/coverage_backport_plan.md` M11). The rules above are now enforced by the engine
(`docs/coverage_package_versioning_PRD.md` D7): it takes the major from `TargetFramework` and
from the resolved `@angular/core`, and an API break inside a platform generation is a minor.

- **csproj `<Version>` is `0.0.0-PLACEHOLDER`.** A project with no reachable tag keeps it, gets
  warning MPV001 and is not packed. A new package gets its first version from the engine; don't
  write one.
- **`libs/node_packages/ng-spark/package.json` keeps its last released version** (not the
  placeholder) only so the apps' `^22.x` workspace ranges still link the local package; npm
  fetches from the registry otherwise. The action stamps the real version into the dist copy, so
  the number in source is stale by design. Don't bump it.
- **Seed tags:** when versioning was adopted, `tools/versioning-seed-tags.mjs` tagged each
  package at the version it last shipped (46 tags at master `162c1fa3`, pushed 2026-10-24). Without
  its tag, a package restarts at `11.0.0`.

## Regenerated files have a fixed line ending

The files tools rewrite have a fixed `eol` in `.gitattributes` and `.editorconfig`, so a regeneration never shows a
line-ending-only change. A new generated-file location belongs in both.

- **The App_Data JSON is CRLF** (`eol=crlf`; owner, 2026-12-08, `docs/mercator_point_on_shape_PRD.md` D26). That covers
  the model synchronize's `apps/*/*/App_Data/**/*.json` and the benchmarks' App_Data. The synchronize writes a new file
  in the platform's line ending (CRLF on Windows) and keeps the one an existing file has (`SparkTextFile`), so a run on
  Linux keeps CRLF too.
- **The rest is LF:**
  - the security baseline `App_Data/**/*.txt`, whose writer writes `\n` itself;
  - `SPARK_UPDATE_GOLDEN`'s layering goldens;
  - `SPARK_UPDATE_ROUTE_SNAPSHOT`'s `**/RouteSnapshots/*.txt`.
- The repository stores LF either way; `eol` sets only the checkout.

**Regenerate the goldens in the same commit as the change that moves them.** They are checked in
`MintPlayer.Spark.Tests` (`tests/MintPlayer.Spark.Tests/Layering/`), not in the app's own test project, so a targeted run
of the app's tests never sees them and only CI goes red (PR #637, 2026-11-12):
- An edit to any `apps/*/*/App_Data/translations.json` changes `Layering/Golden/<app>-translations.golden.txt`
  (`SparkTranslationLayersTests`); a change to how actions compose changes `qna-actions`/`layered-actions.golden.txt`
  (`SparkLayersGoldenTests`). Run
  `SPARK_UPDATE_GOLDEN=1 dotnet test tests/MintPlayer.Spark.Tests --filter "FullyQualifiedName~SparkTranslationLayersTests|FullyQualifiedName~SparkLayersGoldenTests"`,
  review the diff, and commit it with the change.
- A new endpoint changes the route snapshot (`SPARK_UPDATE_ROUTE_SNAPSHOT`) and `CsrfSurfaceTests`.

- **A wrong major is still permanent** on npm and NuGet. If a platform upgrade PR should not
  move a major, set `versioning.packages.<id>.anchor` in `coverage.yml` rather than editing a
  version.
