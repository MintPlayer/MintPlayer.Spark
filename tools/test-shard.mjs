// Runs one shard of a .NET test project, so CI can spread MintPlayer.Spark.Tests (the long pole: ~8 min
// of a ~9 min test step), the E2E suite and SeoTester.Tests over parallel jobs.
//
//   SPARK_TEST_SHARD=2/4 node tools/test-shard.mjs <project dir> dotnet test --no-build ...
//
// Without SPARK_TEST_SHARD (and SPARK_TEST_FILTER, below) the command runs unchanged, so local runs and
// `nx run-many` see no difference. SPARK_TEST_SHARD_PROJECTS names the projects a job shards (shardFor); the job's
// other projects then run whole.
// SPARK_TEST_NAMESPACE=Ns.Of.Tests keeps a job to that namespace, and !Ns.Of.Tests to everything outside it; a shard is
// then one of that part alone. CI's E2E jobs use it: Mercator's tests share one host and run one after another.
// With SPARK_TEST_SHARD, `--filter` and a per-shard trx logger are appended:
//
// - The test classes are found in the project's sources (a file with a [Fact] or [Theory]) and packed into
//   N groups of about equal weight, greedily, heaviest first. Weight is the file's test-attribute count
//   ([Fact], [Theory], each [InlineData]); a file that stands up RavenDB or a host costs RAVEN_FACTOR times
//   as much per test. tools/test-shard-weights.json, when present, replaces the estimate with measured
//   seconds per class (written by --timings from the shards' trx files).
// - Shards 1..N-1 run their own classes: `FullyQualifiedName~Ns.Class.`, the trailing dot so that `Foo`
//   does not also select `FooBar`.
// - Shard N runs everything the other shards do NOT select. So a class this parser misses (a generic test
//   class, a nested one, one inheriting all its tests) still runs, in the last shard, and no test can fall
//   through the gaps. A test matched by two shards' patterns runs twice, never zero times.
//
// node tools/test-shard.mjs --plan <project dir> <count>     prints the groups and their weights
// node tools/test-shard.mjs --timings <project dir> <trx...> writes tools/test-shard-weights.json
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEIGHTS_FILE = path.join(ROOT, 'tools', 'test-shard-weights.json');

/** Tests that start RavenDB (embedded) or an app host take seconds each; pure unit tests take milliseconds. */
export const RAVEN_FACTOR = 4;
const HEAVY = /\b(RavenSparkTestDriver|RavenTestDriver|RavenSparkSharedDatabase|SparkTestDriver|SparkSharedDatabase|CoverageRavenTest|WebApplicationFactory|TestServer|SparkAppTestHost|IDocumentStore)\b/;
const TEST_ATTRIBUTE = /\[(Fact|Theory|InlineData)\b/g;
const HAS_TEST = /\[(Fact|Theory)\b/;
const CLASS = /^\s*(?:(?:public|internal|sealed|static|partial|abstract)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)/gm;

function* csFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'bin' || entry.name === 'obj' || entry.name === 'coverage') continue;
      yield* csFiles(path.join(dir, entry.name));
    } else if (entry.name.endsWith('.cs')) {
      yield path.join(dir, entry.name);
    }
  }
}

/**
 * One unit per test file: its namespace, the top-level classes that carry test attributes (the text from one
 * top-level class declaration to the next), and its estimated weight. Helper classes and records in the same
 * file are left out, which keeps the filters short; a test class misattributed by this split still runs in
 * the last shard.
 *
 * Top-level only: a test class that declares nested helpers (an index, a recipient, an entity) above its
 * [Fact]s used to hand those facts to the last nested class, whose filter (`Ns.Nested.`) selects nothing,
 * so the real class landed in the last shard unplanned. That was 102 classes and 127 s of test time
 * (run 39822821571), which kept the last shard ~110 s behind the others.
 */
export function parseTestFile(source) {
  const tests = source.match(TEST_ATTRIBUTE)?.length ?? 0;
  if (tests === 0) return null;
  const nsMatch = /^\s*namespace\s+([A-Za-z0-9_.]+)\s*(;)?/m.exec(source);
  const ns = nsMatch?.[1];
  if (!ns) return null;
  // A file-scoped namespace puts its classes at brace depth 0, a block-scoped one at depth 1.
  const topDepth = nsMatch[2] ? 0 : 1;
  const depthAt = (index) => {
    let depth = 0;
    for (let i = 0; i < index; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}') depth--;
    }
    return depth;
  };
  const declarations = [...source.matchAll(CLASS)].filter((m) => depthAt(m.index) === topDepth);
  const classes = declarations
    .filter((m, i) => HAS_TEST.test(source.slice(m.index, declarations[i + 1]?.index ?? source.length)))
    .map((m) => `${ns}.${m[1]}`);
  if (classes.length === 0) return null;
  return { classes, weight: tests * (HEAVY.test(source) ? RAVEN_FACTOR : 1) };
}

export function discover(projectDir) {
  return [...csFiles(projectDir)]
    .map((file) => parseTestFile(readFileSync(file, 'utf8')))
    .filter(Boolean);
}

/**
 * Measured seconds per class replace the estimate. A unit without a measurement (a class added since)
 * keeps its estimate, converted to seconds at the rate the measured units show, so the scales don't mix.
 */
export function applyWeights(units, measured) {
  if (!measured) return units;
  const seconds = (u) => {
    const known = u.classes.map((c) => measured[c]).filter((s) => typeof s === 'number');
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  };
  const measuredUnits = units.map((u) => ({ u, s: seconds(u) })).filter((x) => x.s !== null);
  const estimated = measuredUnits.reduce((a, x) => a + x.u.weight, 0);
  const rate = estimated > 0 ? measuredUnits.reduce((a, x) => a + x.s, 0) / estimated : 1;
  return units.map((u) => ({ ...u, weight: seconds(u) ?? u.weight * rate }));
}

/** Longest-processing-time packing into `count` groups; deterministic for a given input. */
export function pack(units, count) {
  const groups = Array.from({ length: count }, () => ({ classes: [], weight: 0 }));
  const sorted = [...units].sort((a, b) => b.weight - a.weight || a.classes[0].localeCompare(b.classes[0]));
  for (const unit of sorted) {
    const lightest = groups.reduce((min, g) => (g.weight < min.weight ? g : min));
    lightest.classes.push(...unit.classes);
    lightest.weight += unit.weight;
  }
  for (const g of groups) g.classes.sort();
  return groups;
}

/** The VSTest filter for shard `index` (1-based) of `groups.length`. */
export function filterFor(groups, index) {
  if (index < groups.length) {
    return groups[index - 1].classes.map((c) => `FullyQualifiedName~${c}.`).join('|');
  }
  return groups
    .slice(0, -1)
    .flatMap((g) => g.classes)
    .map((c) => `FullyQualifiedName!~${c}.`)
    .join('&');
}

/** One VSTest filter that every given filter must pass (the shard's and SPARK_TEST_FILTER's); null for none. */
export function combineFilters(filters) {
  const set = filters.filter(Boolean);
  if (set.length === 0) return null;
  return set.length === 1 ? set[0] : set.map((f) => `(${f})`).join('&');
}

/**
 * SPARK_TEST_NAMESPACE: the test classes in a namespace, or with a leading `!` those outside it. `includes` tells which
 * classes a shard packs, `filter` is the VSTest filter. The two values of one namespace together select every test, also
 * one that the parser misses. Null when unset.
 */
export function namespaceFor(value) {
  if (!value) return null;
  const m = /^(!?)([A-Za-z_][\w.]*\w)$/.exec(value);
  if (!m) throw new Error(`SPARK_TEST_NAMESPACE=${value}: expected a namespace, or ! and a namespace`);
  const [, not, ns] = m;
  return {
    includes: (cls) => cls.includes(`${ns}.`) === (not === ''),
    filter: `FullyQualifiedName${not}~${ns}.`,
  };
}

/**
 * The shard `projectDir` runs, or null to run it whole. SPARK_TEST_SHARD_PROJECTS (project folder names, comma-separated)
 * limits SPARK_TEST_SHARD to the projects it names, so one job can shard a long suite and run the small ones beside it
 * whole: every suite in a job runs through this script, and a shard of a small suite would leave its other half unrun
 * (#777 D11, CI's database legs). Unset, SPARK_TEST_SHARD applies to every project of the job.
 */
export function shardFor(projectDir, env) {
  const only = (env.SPARK_TEST_SHARD_PROJECTS ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (only.length > 0 && !only.includes(path.basename(path.resolve(projectDir)))) return null;
  return parseShard(env.SPARK_TEST_SHARD);
}

export function parseShard(value) {
  const m = /^(\d+)\/(\d+)$/.exec(value ?? '');
  if (!m) return null;
  const index = Number(m[1]);
  const count = Number(m[2]);
  if (count < 1 || index < 1 || index > count) throw new Error(`SPARK_TEST_SHARD=${value}: expected i/n with 1 <= i <= n`);
  return { index, count };
}

function loadWeights() {
  return existsSync(WEIGHTS_FILE) ? JSON.parse(readFileSync(WEIGHTS_FILE, 'utf8')) : null;
}

/** Sums each class's test durations from trx files (VSTest's <UnitTestResult duration="hh:mm:ss.fffffff">). */
export function timingsFromTrx(xmlDocs) {
  const seconds = {};
  for (const xml of xmlDocs) {
    const classOf = new Map();
    for (const m of xml.matchAll(/<UnitTest [^>]*id="([^"]+)"[\s\S]*?<TestMethod [^>]*className="([^"]+)"/g)) classOf.set(m[1], m[2]);
    for (const m of xml.matchAll(/<UnitTestResult [^>]*testId="([^"]+)"[^>]*duration="(\d+):(\d+):([\d.]+)"/g)) {
      const cls = classOf.get(m[1]);
      if (!cls) continue;
      seconds[cls] = (seconds[cls] ?? 0) + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
    }
  }
  return Object.fromEntries(Object.entries(seconds).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Math.round(v * 100) / 100]));
}

function main(argv) {
  if (argv[0] === '--plan') {
    const groups = pack(applyWeights(discover(path.resolve(argv[1])), loadWeights()), Number(argv[2] ?? 4));
    groups.forEach((g, i) => console.log(`shard ${i + 1}/${groups.length}: weight ${Math.round(g.weight)}, ${g.classes.length} classes`));
    return;
  }
  if (argv[0] === '--timings') {
    // Merged into the existing file: it holds every sharded project's classes, and each project's trx
    // files are passed separately. A measured class replaces its old entry.
    const measured = timingsFromTrx(argv.slice(2).map((f) => readFileSync(f, 'utf8')));
    const merged = { ...loadWeights(), ...measured };
    const weights = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(WEIGHTS_FILE, JSON.stringify(weights, null, 2) + '\n');
    console.log(`Wrote ${Object.keys(measured).length} measured classes (${Object.keys(weights).length} in all) to ${path.relative(ROOT, WEIGHTS_FILE)}`);
    return;
  }

  const [projectDir, command, ...args] = argv;
  const shard = shardFor(projectDir, process.env);
  const filters = [];
  const namespace = namespaceFor(process.env.SPARK_TEST_NAMESPACE);
  if (namespace) {
    filters.push(namespace.filter);
    console.log(`Namespace: ${process.env.SPARK_TEST_NAMESPACE}.`);
  }
  if (shard) {
    const units = applyWeights(discover(path.resolve(projectDir)), loadWeights())
      .filter((unit) => !namespace || unit.classes.some(namespace.includes));
    const groups = pack(units, shard.count);
    filters.push(filterFor(groups, shard.index));
    args.push('--logger', `trx;LogFileName=shard-${shard.index}-of-${shard.count}.trx`);
    console.log(`Shard ${shard.index}/${shard.count}: ${shard.index < shard.count ? `${groups[shard.index - 1].classes.length} classes` : 'every class the other shards do not run'}.`);
  }
  // SPARK_TEST_FILTER narrows the run further: CI's SQL Server and PostgreSQL legs pass `SparkDatabase=Any`, the
  // provider-neutral classes (#536 M9, SparkTestTraits).
  if (process.env.SPARK_TEST_FILTER) {
    filters.push(process.env.SPARK_TEST_FILTER);
    console.log(`Filter: ${process.env.SPARK_TEST_FILTER}.`);
  }
  const filter = combineFilters(filters);
  if (filter) args.push('--filter', filter);
  const child = spawn(command, args, { stdio: 'inherit' });
  child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
