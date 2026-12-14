// Mercator's `coverage` build configuration (the browser tests' bundle, with source maps that nothing links to;
// docs/mercator_leftovers_PRD.md D26) must stay the production build plus its maps. Nx takes only the first of
// `--configuration=production,coverage`, so the configuration repeats production's settings, and this test keeps the two equal.
// The deployed image must keep building `production`, which has no maps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const configurations = JSON.parse(read('apps/Mercator/Mercator/ClientApp/project.json')).targets.build.configurations;

test('the coverage build is the production build plus hidden maps', () => {
  const { sourceMap, ...rest } = configurations.coverage;
  assert.deepEqual(rest, configurations.production);
  assert.equal(sourceMap.hidden, true, 'hidden: no script links to its map');
  assert.equal(sourceMap.scripts, true);
});

test('production has no maps', () => {
  assert.equal(configurations.production.sourceMap, undefined);
});

test("Mercator's image builds production, never coverage", () => {
  const dockerfile = read('apps/Mercator/Mercator/Dockerfile');
  assert.match(dockerfile, /nx run @spark-apps\/mercator:build --configuration=production /);
  assert.doesNotMatch(dockerfile, /configuration=coverage|\.map/);
});
