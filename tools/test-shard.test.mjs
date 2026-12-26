// tools/test-shard.mjs splits MintPlayer.Spark.Tests over CI jobs. Its one hard promise: every test runs
// in at least one shard, whatever the parser misses. These tests check that promise against the real
// project and the VSTest filter semantics (`~` is "contains", `|` or, `&` and, `!~` "does not contain").
//
// Run: npm run test:tools (node --test over tools/*.test.mjs).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { applyWeights, combineFilters, discover, filterFor, namespaceFor, pack, parseShard, parseTestFile, shardFor, timingsFromTrx } from './test-shard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.join(ROOT, 'tests', 'MintPlayer.Spark.Tests');

/** Evaluates a filter as VSTest does, for the operators filterFor emits. */
function selects(filter, fqn) {
  const term = (t) => {
    const m = /^FullyQualifiedName(!?~)(.*)$/.exec(t);
    return m[1] === '~' ? fqn.includes(m[2]) : !fqn.includes(m[2]);
  };
  // filterFor emits either an OR of `~` terms (shards 1..n-1) or an AND of `!~` terms (shard n).
  return filter.includes('!~') ? filter.split('&').every(term) : filter.split('|').some(term);
}

test('every discovered test class runs in exactly one of four shards', () => {
  const groups = pack(discover(PROJECT), 4);
  const classes = groups.flatMap((g) => g.classes);
  assert.ok(classes.length > 100, `only ${classes.length} test classes found: the parser broke`);
  const filters = [1, 2, 3, 4].map((i) => filterFor(groups, i));
  for (const cls of classes) {
    const hits = filters.filter((f) => selects(f, `${cls}.SomeTest`)).length;
    assert.ok(hits >= 1, `${cls} runs in no shard`);
  }
});

test('a class the parser never saw still runs, in the last shard', () => {
  const groups = pack(discover(PROJECT), 4);
  const unknown = 'MintPlayer.Spark.Tests.Somewhere.GenericTests`1.Works';
  assert.equal(selects(filterFor(groups, 4), unknown), true);
  for (const i of [1, 2, 3]) assert.equal(selects(filterFor(groups, i), unknown), false);
});

test('a class name that prefixes another does not drag it along', () => {
  const groups = [{ classes: ['Ns.Foo'], weight: 1 }, { classes: ['Ns.FooBar'], weight: 1 }];
  assert.equal(selects(filterFor(groups, 1), 'Ns.FooBar.Test'), false);
  assert.equal(selects(filterFor(groups, 2), 'Ns.FooBar.Test'), true);
});

test('the shards are balanced by weight', () => {
  const groups = pack(discover(PROJECT), 4);
  const weights = groups.map((g) => g.weight);
  assert.ok(Math.max(...weights) / Math.min(...weights) < 1.1, `unbalanced: ${weights.join(', ')}`);
});

test('helper classes in a test file are not test classes', () => {
  const unit = parseTestFile(`namespace A.B;
public class Widgets { [Fact] public void X() {} [Theory] [InlineData(1)] [InlineData(2)] public void Y(int i) {} }
internal sealed record Row(string Id);
internal class Helper { }`);
  assert.deepEqual(unit.classes, ['A.B.Widgets']);
  assert.equal(unit.weight, 4);
});

test('tests after a nested helper class belong to the top-level class', () => {
  const fileScoped = parseTestFile(`namespace A.B;
public class Widgets : RavenSparkTestDriver
{
    public sealed class Widgets_ByName : AbstractIndexCreationTask<Widget> { public Widgets_ByName() { Map = x => x; } }
    [Fact] public void X() {}
}`);
  assert.deepEqual(fileScoped.classes, ['A.B.Widgets']);
  const blockScoped = parseTestFile(`namespace A.B
{
    public class Widgets
    {
        public class Thing { }
        [Fact] public void X() {}
    }
}`);
  assert.deepEqual(blockScoped.classes, ['A.B.Widgets']);
});

test('measured seconds replace the estimate, and an unmeasured class is converted to seconds', () => {
  const units = [{ classes: ['A.X'], weight: 10 }, { classes: ['A.Y'], weight: 20 }];
  // A.X: 10 units took 2.5 s, so A.Y's 20 units count as 5 s.
  assert.deepEqual(applyWeights(units, { 'A.X': 2.5 }).map((u) => u.weight), [2.5, 5]);
});

test('trx durations are summed per class', () => {
  const trx = `<TestRun><Results>
  <UnitTestResult testId="1" testName="A" duration="00:00:01.5000000" />
  <UnitTestResult testId="2" testName="B" duration="00:01:00.0000000" />
</Results><TestDefinitions>
  <UnitTest name="A" id="1"><TestMethod className="Ns.One" name="A" /></UnitTest>
  <UnitTest name="B" id="2"><TestMethod className="Ns.One" name="B" /></UnitTest>
</TestDefinitions></TestRun>`;
  assert.deepEqual(timingsFromTrx([trx]), { 'Ns.One': 61.5 });
});

test('SPARK_TEST_FILTER narrows a shard, and runs alone without one', () => {
  assert.equal(combineFilters([undefined, 'SparkDatabase=Any']), 'SparkDatabase=Any');
  assert.equal(combineFilters(['FullyQualifiedName~A.|FullyQualifiedName~B.', 'SparkDatabase=Any']), '(FullyQualifiedName~A.|FullyQualifiedName~B.)&(SparkDatabase=Any)');
  assert.equal(combineFilters([undefined, '']), null);
});

test('SPARK_TEST_SHARD_PROJECTS shards only the projects it names', () => {
  const spark = path.join(ROOT, 'tests', 'MintPlayer.Spark.Tests');
  const mercator = path.join(ROOT, 'apps', 'Mercator', 'Mercator.Tests');
  assert.deepEqual(shardFor(spark, { SPARK_TEST_SHARD: '1/2' }), { index: 1, count: 2 });
  assert.deepEqual(shardFor(mercator, { SPARK_TEST_SHARD: '1/2' }), { index: 1, count: 2 });
  const only = { SPARK_TEST_SHARD: '1/2', SPARK_TEST_SHARD_PROJECTS: 'MintPlayer.Spark.Tests, CodeCoverage.Tests' };
  assert.deepEqual(shardFor(spark, only), { index: 1, count: 2 });
  assert.equal(shardFor(mercator, only), null);
  assert.equal(shardFor(spark, { SPARK_TEST_SHARD_PROJECTS: 'MintPlayer.Spark.Tests' }), null);
});

test('SPARK_TEST_NAMESPACE splits a suite in two parts that leave nothing out', () => {
  const [inside, outside] = [namespaceFor('Ns.Tests.Mercator'), namespaceFor('!Ns.Tests.Mercator')];
  for (const fqn of ['Ns.Tests.Mercator.ViewerTests.Opens', 'Ns.Tests.MercatorTests.Opens', 'Ns.Tests.SmokeTests.Starts', 'Elsewhere.Odd`1.Works']) {
    const hits = [inside, outside].filter((part) => selects(part.filter, fqn));
    assert.equal(hits.length, 1, `${fqn} runs in one part`);
    assert.equal(inside.includes(fqn), hits[0] === inside);
  }
  assert.equal(namespaceFor(''), null);
  assert.throws(() => namespaceFor('Ns|FullyQualifiedName~Other'));
});

test("CI's E2E jobs run every E2E test", () => {
  const E2E = 'MintPlayer.Spark.E2E.Tests';
  const jobs = YAML.parse(readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8')).jobs.test.strategy.matrix.include.filter((job) => job.projects === E2E);
  const units = applyWeights(discover(path.join(ROOT, 'tests', E2E)), null);
  const filters = jobs.flatMap((job) => {
    const namespace = namespaceFor(job.namespace);
    const shard = parseShard(job.shard);
    const parts = namespace ? [namespace.filter] : [];
    if (shard) parts.push(filterFor(pack(units.filter((unit) => !namespace || unit.classes.some(namespace.includes)), shard.count), shard.index));
    return [parts];
  });
  const classes = units.flatMap((unit) => unit.classes);
  assert.ok(classes.length > 50, `only ${classes.length} test classes found: the parser broke`);
  // The last ones: classes that the parser does not see, inside and outside the namespace.
  for (const cls of [...classes, `${E2E}.Mercator.Odd\`1`, `${E2E}.Odd\`1`])
    assert.equal(filters.filter((parts) => parts.every((part) => selects(part, `${cls}.SomeTest`))).length, 1, `${cls} runs in one job`);
});

test('SPARK_TEST_SHARD is i/n', () => {
  assert.deepEqual(parseShard('2/4'), { index: 2, count: 4 });
  assert.equal(parseShard(''), null);
  assert.equal(parseShard(undefined), null);
  assert.throws(() => parseShard('5/4'));
});
