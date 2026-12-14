// tools/browser-coverage.mjs turns V8 coverage of a page and its workers into a report of TypeScript lines.
// The traps it must not fall into (docs/mercator_leftovers_PRD.md, F8) are tested against a real V8 as well as
// against hand-made captures.
//
// Run: npm run test:tools (node --test over tools/*.test.mjs).
import assert from 'node:assert/strict';
import inspector from 'node:inspector';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { addCapture, buildReport, buildScriptModel, decodeMappings, isCounted, LineReport, seedScript, toCobertura } from './browser-coverage.mjs';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const vlq = (n) => {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
};

/** A map whose generated line i (0 based) is the source `sources[0]`'s line i + 1, at column 0. */
const mapOfLines = (count, sources) => {
  const lines = [];
  let previousLine = 0;
  for (let i = 0; i < count; i++) {
    lines.push(vlq(0) + vlq(0) + vlq(i - previousLine) + vlq(0));
    previousLine = i;
  }
  return { version: 3, sources, mappings: lines.join(';') };
};

const repoRoot = path.resolve('/repo');
const mapFile = path.join(repoRoot, 'dist', 'a.js.map');
const model = (code, source = '../libs/x/src/a.ts') =>
  buildScriptModel({ code, map: mapOfLines(code.split('\n').length, [source]), mapFile, repoRoot, isTracked: () => true });
const linesOf = (report, file) => Object.fromEntries(report.files.get(file) ?? []);

const CODE = [
  'function used() { return 1; }', // 1
  'function neverCalled() { return 2; }', // 2
  'used();', // 3
].join('\n');

test('the mappings decode to generated line, source and source line', () => {
  assert.deepEqual(decodeMappings('AAAA;AACA,EAAE'), [
    { line: 0, column: 0, source: 0, sourceLine: 0 },
    { line: 1, column: 0, source: 0, sourceLine: 1 },
    { line: 1, column: 2, source: 0, sourceLine: 1 },
  ]);
});

test('a called function is covered and an uncalled one is not, although V8 left it out', () => {
  // What V8 reports when `neverCalled` was never compiled: the script's own range and `used`.
  const capture = {
    url: 'http://app/a.js',
    functions: [
      { functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: CODE.length, count: 1 }] },
      { functionName: 'used', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 29, count: 1 }] },
    ],
  };
  const report = new LineReport();
  addCapture(report, model(CODE), capture);
  assert.deepEqual(linesOf(report, 'libs/x/src/a.ts'), { 1: 1, 2: 0, 3: 1 });
});

test('a file that was never loaded counts as uncovered', () => {
  const report = new LineReport();
  seedScript(report, model(CODE, '../libs/x/src/never-loaded.ts'));
  assert.deepEqual(linesOf(report, 'libs/x/src/never-loaded.ts'), { 1: 0, 2: 0, 3: 0 });
});

test('the page and its worker report one file: the lines of both count', () => {
  const body = ['function page() { return 1; }', 'function worker() { return 2; }', 'function neither() { return 3; }'].join('\n');
  const functionsOf = (calls) => [
    { functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: body.length, count: 1 }] },
    ...[
      ['page', 0, 29],
      ['worker', 30, 61],
      ['neither', 62, 94],
    ].map(([functionName, startOffset, endOffset]) => ({
      functionName,
      isBlockCoverage: true,
      ranges: [{ startOffset, endOffset, count: calls.includes(functionName) ? 1 : 0 }],
    })),
  ];
  const report = new LineReport();
  const m = model(body);
  seedScript(report, m);
  addCapture(report, m, { functions: functionsOf(['page']) });
  addCapture(report, m, { functions: functionsOf(['worker']) });
  assert.deepEqual(linesOf(report, 'libs/x/src/a.ts'), { 1: 1, 2: 1, 3: 0 });
});

test('against a real V8: a function that never ran is not covered', async () => {
  const code = [
    'function used() { return 1; }',
    'function neverCalled() { return 2; }',
    'class Unused {',
    'm() { return 3; }', // a method that never ran
    '}',
    'class Used { constructor() { this.x = 1; } }',
    'used(); new Used();',
  ].join('\n');
  const session = new inspector.Session();
  session.connect();
  const post = (method, params) => new Promise((resolve, reject) => session.post(method, params, (e, r) => (e ? reject(e) : resolve(r))));
  await post('Profiler.enable');
  await post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  vm.runInThisContext(code, { filename: 'file:///app/a.js' });
  const { result } = await post('Profiler.takePreciseCoverage');
  session.disconnect();
  const script = result.find((s) => s.url === 'file:///app/a.js');
  assert.ok(script, 'V8 reported the script');

  const report = new LineReport();
  addCapture(report, model(code), script);
  assert.deepEqual(linesOf(report, 'libs/x/src/a.ts'), { 1: 1, 2: 0, 3: 1, 4: 0, 5: 1, 6: 1, 7: 1 });
});

test('buildReport seeds every script of the bundle, merges captures, and leaves out what does not count', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'browser-coverage-'));
  const dist = path.join(dir, 'dist');
  const captures = path.join(dir, 'captures');
  mkdirSync(dist);
  mkdirSync(captures);
  const root = dir;
  const write = (name, code, sources) => {
    writeFileSync(path.join(dist, name), code);
    writeFileSync(path.join(dist, `${name}.map`), JSON.stringify(mapOfLines(code.split('\n').length, sources)));
  };
  write('main-1.js', CODE, ['../libs/x/src/a.ts']);
  write('chunk-2.js', CODE, ['../libs/x/src/lazy.ts']);
  write('chunk-3.js', CODE, ['../libs/x/src/bench.ts']);
  const full = (count) => ({ functionName: '', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: CODE.length, count }] });
  writeFileSync(
    path.join(captures, '1.json'),
    JSON.stringify({ result: [{ url: 'https://app/main-1.js', functions: [full(1), { functionName: 'used', isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 29, count: 1 }] }] }] }),
  );
  const { report } = buildReport({ dist, captures, repoRoot: root, isTracked: (f) => f !== 'libs/x/src/untracked.ts' });
  assert.deepEqual(linesOf(report, 'libs/x/src/a.ts'), { 1: 1, 2: 0, 3: 1 });
  assert.deepEqual(linesOf(report, 'libs/x/src/lazy.ts'), { 1: 0, 2: 0, 3: 0 });
  assert.equal(report.files.has('libs/x/src/bench.ts'), false);
});

test("Angular's sources are relative to the workspace, one level down, not to the map file", () => {
  const deep = path.join(repoRoot, 'apps', 'A', 'ClientApp', 'dist', 'ClientApp', 'browser', 'a.js.map');
  const built = buildScriptModel({
    code: CODE,
    map: mapOfLines(3, ['../libs/x/src/a.ts']),
    mapFile: deep,
    repoRoot,
    isTracked: (file) => file === 'libs/x/src/a.ts',
  });
  assert.equal(built.pieces[0].file, 'libs/x/src/a.ts');
});

test('what does not count: lab pages, bench.ts, synthetic.ts, tests, node_modules', () => {
  for (const no of [
    'apps/Mercator/Mercator/ClientApp/src/app/lab/lab.routes.ts',
    'libs/mercator/render/src/bench.ts',
    'libs/mercator/cad/src/synthetic.ts',
    'libs/mercator/cad/src/edits.test.ts',
    'apps/Mercator/Mercator/ClientApp/src/app/x.spec.ts',
    'node_modules/zod/index.js',
  ])
    assert.equal(isCounted(no), false, no);
  assert.equal(isCounted('libs/mercator/render/src/renderer.ts'), true);
  assert.equal(isCounted('apps/Mercator/Mercator/ClientApp/src/app/viewer/view.worker.ts'), true);
});

test('the Cobertura report has repository-relative forward-slash paths and the line rates', () => {
  const report = new LineReport();
  report.hit('libs/x/src/a.ts', 1, 3);
  report.seed('libs/x/src/a.ts', 2);
  const xml = toCobertura(report, 0);
  assert.match(xml, /filename="libs\/x\/src\/a\.ts"/);
  assert.match(xml, /lines-covered="1" lines-valid="2"/);
  assert.match(xml, /<line number="1" hits="3" branch="false" \/>/);
  assert.match(xml, /<line number="2" hits="0" branch="false" \/>/);
  assert.doesNotMatch(xml, /\\/);
});
