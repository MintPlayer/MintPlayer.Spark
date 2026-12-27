#!/usr/bin/env node
// `npm run test:affected` — fast LOCAL run of every affected test project, unit and E2E together.
// CI never calls this: .github/workflows/pull-request.yml runs `npx nx run-many --target=test`
// with each test target's DEFAULT configuration (coverage on), which this does not touch.
//
// What makes it faster than a plain `nx affected -t test`:
//   - `-c local`: every test target has a `local` configuration whose command drops the coverlet
//     collector / vitest `--coverage`. Because the command differs, local and CI results never
//     share a cache hash.
//   - SPARK_E2E_SKIP_APP_BUILD=1: when the E2E project is affected, the apps it hosts are built
//     once through nx first, so SparkAppTestHost skips its own per-app `dotnet build`.
//   - `--parallel=4` (nx.json says 3, which CI keeps): measured 2026-10-02 on a 4-core/8-thread
//     laptop, full `--skip-nx-cache` sweeps took 557 s at 3, 459 s at 4 and 445 s at 5. At 3, the
//     long CodeCoverage.Tests build+test chain waited ~2 min for a free slot (nx "recoverable time"
//     23%; 5% at 5). 4, not 5: a sweep at 5 was stopped by Claude Code for low memory (each heavy
//     suite runs its own in-memory RavenDB). An explicit `--parallel` argument still wins.
//
// Extra arguments go to `nx affected`, e.g. `npm run test:affected -- --skip-nx-cache`.
//
// Licence: the embedded RavenDB reads RAVENDB_LICENSE. Point it at the DEVELOPER licence file
// (.secrets/raven-license.log); the Community one caps the server at 3 cores and has no ETL.
//
// Leftover processes: MSBuild keeps its worker nodes alive after a build for the next one to reuse,
// and with four parallel build+test chains that left 15+ MSBuild/dotnet processes of 100-200 MB
// each behind every sweep (measured 2026-10-07, with only 4.6 GB of 40 GB free afterwards). The
// sweep therefore builds with node reuse off and shuts the build servers down when it ends,
// whether it passed or failed. An explicit MSBUILDDISABLENODEREUSE in the environment still wins.
import { spawnSync } from 'node:child_process';

const E2E = 'MintPlayer.Spark.E2E.Tests';
// The apps the E2E suite hosts (the SparkAppDescriptor in each *TestHost.cs under
// tests/MintPlayer.Spark.E2E.Tests). Add one here when a new host appears, or it runs stale. Add it to that
// project's project.json too (implicitDependencies, and its ClientApp to the test inputs), or a change to the app
// alone replays the suite's last result from the Nx cache instead of running it (#536, run 45814177990).
// SqlDemo runs on PostgreSQL (#536): SPARK_TEST_POSTGRESQL's server, or the embedded instance.
const E2E_APPS = ['Fleet', 'QnA', 'HR', 'SparkId', 'MintPlayer', 'SqlDemo', 'Readings', 'Mercator', 'Mintbeats'];
// Their ClientApps. The .NET projects no longer depend on them in the Nx graph, so they are built here, in
// parallel and from the cache, rather than one at a time by the host's own bundle check.
const E2E_CLIENT_APPS = ['@spark-demo/fleet-demo', '@spark-demo/qna-demo', '@spark-demo/hr-demo', '@spark-demo/sparkid-demo', '@spark-apps/mint-player', '@spark-demo/sql-demo', '@spark-demo/readings', '@spark-apps/mercator', '@spark-apps/mintbeats'];

const passthrough = process.argv.slice(2);

function nx(args, { env = process.env, capture = false } = {}) {
  console.log(`> nx ${args.join(' ')}`);
  const result = spawnSync('npx', ['nx', ...args], {
    stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit',
    shell: true,
    env,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { status: result.status ?? 1, stdout: result.stdout ?? '' };
}

// #536 D35: MintPlayer.Spark.Tests references four test databases; its neutral classes run on the one this
// names. RavenDB, as on CI, unless the caller picked another.
const env = { MSBUILDDISABLENODEREUSE: '1', SPARK_TEST_DATABASE: 'RavenDB', ...process.env };

function finish(status) {
  // The compiler server and any reusable nodes another tool started would otherwise outlive the run.
  spawnSync('dotnet', ['build-server', 'shutdown'], { stdio: 'ignore', shell: true, env });
  process.exit(status);
}

if (!process.env.RAVENDB_LICENSE) {
  console.warn('[test:affected] RAVENDB_LICENSE is not set: RavenDB tests run unlicensed or fail. ' +
    'Set it to the path of .secrets/raven-license.log (Developer licence).');
}

// Same base/head arguments as the test run, so both agree on what is affected.
const affectedArgs = passthrough.filter(a => /^--(base|head|files|uncommitted|untracked)\b/.test(a));
const shown = nx(['show', 'projects', '--affected', '--json', ...affectedArgs], { env, capture: true });
if (shown.status !== 0) finish(shown.status);
const affected = JSON.parse(shown.stdout.slice(shown.stdout.indexOf('[')));

// The cache flags apply to every nx call the sweep makes. Passed only to the test run, a remote cache that answers 403
// still failed the E2E build below first, and the sweep ended with every task skipped (2026-10-14).
const cacheArgs = passthrough.filter(a => /^--(skip-nx-cache|skip-remote-cache)\b/.test(a));

if (affected.includes(E2E)) {
  const built = nx(['run-many', '-t', 'build', `--projects=${[...E2E_APPS, ...E2E_CLIENT_APPS].join(',')}`, ...cacheArgs], { env });
  if (built.status !== 0) finish(built.status);
  env.SPARK_E2E_SKIP_APP_BUILD = '1';
}

const parallel = passthrough.some(a => /^--parallel\b/.test(a)) ? [] : ['--parallel=4'];
// Nx 23.3 prints only a "full log:" path for a failed task, and the next run of the same task hash
// overwrites that file. Static output keeps each task's output in the sweep's own log.
const outputStyle = passthrough.some(a => /^--output-?[sS]tyle\b/.test(a)) ? [] : ['--output-style=static'];
finish(nx(['affected', '-t', 'test', '-c', 'local', ...parallel, ...outputStyle, ...passthrough], { env }).status);
