// An image build that runs Nx turns Nx's daemon off (#825). Nx leaves the daemon off in Docker, but it looks for
// /.dockerenv, which a build does not have. The daemon stops itself when the generated files change what is ignored, and
// that took a Mercator build down with it. Every Dockerfile of an app that runs `nx` says so before its first `nx`.
//
// Run by `npm run test:tools` (the glob tools/*.test.mjs), which CI runs beside the other tools' tests.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// apps/<group>/<project>/Dockerfile only: the dependency action's fixtures hold Dockerfiles of their own.
function dockerfiles(appsDir) {
  const found = [];
  for (const group of readdirSync(appsDir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const project of readdirSync(path.join(appsDir, group.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
      const file = path.join(appsDir, group.name, project.name, 'Dockerfile');
      if (existsSync(file)) found.push(file);
    }
  }
  return found;
}

const runsNx = (text) => /^RUN .*\bnx\b/m.test(text);
const relative = (file) => path.relative(root, file).split(path.sep).join('/');

const withNx = dockerfiles(path.join(root, 'apps'))
  .map((file) => ({ file: relative(file), text: readFileSync(file, 'utf8').replace(/\r\n/g, '\n') }))
  .filter(({ text }) => runsNx(text));

test('the app images that run Nx are found', () => {
  const names = withNx.map(({ file }) => file);
  for (const app of ['CodeCoverage/CodeCoverage', 'SeoTester/SeoTester', 'MintPlayer/MintPlayer', 'DemoApp/DemoApp', 'Mercator/Mercator', 'Mintbeats/Mintbeats']) {
    assert.ok(names.includes(`apps/${app}/Dockerfile`), `apps/${app}/Dockerfile runs nx`);
  }
});

test('every app image that runs Nx sets NX_DAEMON=false before its first nx', () => {
  for (const { file, text } of withNx) {
    const set = text.search(/^ENV NX_DAEMON=false$/m);
    const firstNx = text.search(/^RUN .*\bnx\b/m);
    assert.ok(set >= 0, `${file} has "ENV NX_DAEMON=false"`);
    assert.ok(set < firstNx, `${file} sets NX_DAEMON before its first nx`);
  }
});
