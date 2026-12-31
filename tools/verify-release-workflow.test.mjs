// The workflow that releases Spark's packages, since every green master commit releases by itself
// (docs/automatic_releases_PRD.md D11, D15, D16).
//
// Each of these mistakes only shows in a release, when the versions are tagged already:
// - a newer promotion of a line cancels the running release between its tags and its publish;
// - an npm package gets a push step of its own, which fails on the line that does not release the package;
// - a new npm package is not built, or not handed to the publish job, so it is tagged and never published;
// - coverage.yml names a workflow that does not exist or does not run on the lines.
//
// Run: npm run test:tools (node --test over tools/*.test.mjs); CI runs it in pull-request.yml.
import { strict as assert } from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = 'dotnet-build-master.yml';
const NPM = ['libs/node_packages', 'libs/circuits'];

const read = (...parts) => readFileSync(path.join(REPO, ...parts), 'utf8');
const workflow = YAML.parse(read('.github', 'workflows', FILE));
const steps = (job) => workflow.jobs[job].steps;

/** The npm packages of the repository, by folder; a `private` one is never published. */
const packages = NPM.flatMap((parent) => readdirSync(path.join(REPO, parent), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(path.join(REPO, parent, entry.name, 'package.json')))
  .map((entry) => ({ folder: `${parent}/${entry.name}`, manifest: JSON.parse(read(parent, entry.name, 'package.json')) })))
  .filter(({ manifest }) => manifest.private !== true);

test('the lines are promoted on every commit this workflow passed on', () => {
  const { lines } = YAML.parse(read('coverage.yml')).versioning;
  assert.equal(lines.current, 'promote');
  assert.equal(lines.trigger, 'each-commit');
  assert.equal(lines.workflow, FILE, 'its success on master marks a commit green, and its run on a line publishes');
  assert.ok(workflow.on.push.branches.includes('master'));
  assert.ok(workflow.on.push.branches.includes('release/**'));
});

test('a running release is never cancelled by the next one', () => {
  assert.equal(workflow.concurrency['cancel-in-progress'], "${{ !startsWith(github.ref, 'refs/heads/release/') }}");
});

test('one step publishes every npm package', () => {
  const pushes = steps('publish').filter((step) => String(step.uses ?? '').includes('/publish-npm-packages@'));
  assert.deepEqual(pushes.map((step) => step.with.folder), ['libs'],
    'a step per package fails on the line where that package has no version, after the NuGet packages went out');
});

test('every npm package is built and handed to the publish job', () => {
  assert.ok(packages.length > 0);
  const build = steps('release').find((step) => step.name === 'Build npm libraries').run;
  const built = /--projects=(\S+)/.exec(build)[1].split(',');
  const handed = steps('release').find((step) => String(step.uses ?? '').startsWith('actions/upload-artifact@') && step.with.name === 'packages')
    .with.path.split('\n').map((line) => line.trim()).filter(Boolean);

  for (const { folder, manifest } of packages) {
    assert.ok(built.includes(manifest.name), `${manifest.name} is built`);
    assert.ok(handed.includes(`${folder}/dist/`), `${folder}/dist/ is in the artifact`);
  }
});
