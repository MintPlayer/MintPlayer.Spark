// The production build leaves the lab pages out (D31, mercator_PRD.md). The `test` target builds production first, then
// reads what it wrote: the lab's route paths and selectors appear in no script.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const browser = join(dirname(fileURLToPath(import.meta.url)), 'dist', 'ClientApp', 'browser');

function scripts() {
  assert.ok(existsSync(browser), `no build at ${browser}: run \`nx build @spark-apps/mercator\` (production) first`);
  return readdirSync(browser)
    .filter((file) => file.endsWith('.js'))
    .map((file) => ({ file, text: readFileSync(join(browser, file), 'utf8') }));
}

test('the production build keeps its route paths as strings, so the check below can see them', () => {
  // The control: the editor's route is in the build, written as the lab's would be. (`d/:id` since §5.26, through
  // sparkObjectRoute; it was `d/:key`.)
  assert.ok(scripts().some(({ text }) => /["'`]d\/:id["'`]/.test(text)), 'the editor route "d/:id" is in no script');
});

test('the production build leaves the lab routes and pages out (D31)', () => {
  const lab = /["'`]lab\/|app-(dwg|import|raster|render|snap|view)-bench/;
  const found = scripts().filter(({ text }) => lab.test(text)).map(({ file, text }) => `${file}: ${text.match(lab)[0]}`);
  assert.deepEqual(found, []);
});

test('every script that a script imports is there', () => {
  // Angular's chunk optimizer removes the page's chunks by name. A worker's chunk of the same name goes with them, and the worker's
  // import fails in production only: geotiff.js, imported by the page and by the import's worker, lost two of its chunks (2026-12-13).
  const all = scripts();
  const there = new Set(all.map(({ file }) => file));
  const missing = all.flatMap(({ file, text }) =>
    [...text.matchAll(/(?:from|import)\s*\(?\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].filter(([, wanted]) => !there.has(wanted)).map(([, wanted]) => `${wanted}, imported by ${file}`),
  );
  assert.deepEqual(missing, []);
});

test('the production build emits no script that nothing loads', () => {
  // The Angular compiler bundles the worker of every component in its program, imported or not: with the src glob, the
  // lab's DWG worker (660 kB) and the import's (1.46 MB, used by the lab alone until the drawing list's upload) went out
  // with nothing to load them. tsconfig.app.production.json compiles only what main.ts reaches.
  const all = scripts();
  const index = readFileSync(join(browser, 'index.html'), 'utf8');
  // Angular's service worker and its fallbacks: a registration loads them, not a script (withServiceWorker in app.config).
  const unloaded = new Set(['ngsw-worker.js', 'safety-worker.js', 'worker-basic.min.js']);
  const orphans = all
    .filter(({ file }) => !unloaded.has(file))
    .filter(({ file }) => !index.includes(file) && !all.some((other) => other.file !== file && other.text.includes(file)))
    .map(({ file, text }) => `${file} (${text.length} bytes)`);
  assert.deepEqual(orphans, []);
});
