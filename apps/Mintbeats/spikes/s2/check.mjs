// Runs the spike's logic in Node: jsdom for SVG, @napi-rs/canvas (Skia) with the real Bravura for text metrics.
// Its timings are NOT browser numbers. `node check.mjs [--png <dir>]`
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, 'package.json'));
const vexflow = dirname(dirname(require.resolve('vexflow/bravura')));
const png = process.argv.includes('--png') ? resolve(process.argv[process.argv.indexOf('--png') + 1]) : undefined;

for (const [file, family] of [['bravura', 'Bravura'], ['academico', 'Academico'], ['academicobold', 'Academico']]) {
  const source = readFileSync(join(vexflow, 'esm/src/fonts', `${file}.js`), 'utf8');
  GlobalFonts.register(Buffer.from(/base64,([^'"]+)/.exec(source)[1], 'base64'), family);
}

const dom = new JSDOM('<!doctype html><div id="host"></div>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;

const out = join(tmpdir(), 'mintbeats-s2');
mkdirSync(out, { recursive: true });
await build({
  stdin: {
    contents: ['check', 'model', 'view', 'hittest', 'fixtures'].map((m) => `export * from './src/${m}';`).join('')
      + "export { Element, CanvasContext } from 'vexflow/bravura';",
    resolveDir: here,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: join(out, 'node.mjs'),
  logLevel: 'warning',
});
const s2 = await import(`${pathToFileURL(join(out, 'node.mjs')).href}?${Date.now()}`);
s2.Element.setTextMeasurementCanvas(createCanvas(300, 150));
const host = document.getElementById('host');

console.log('bad fixture bars:', s2.badBars());
const results = s2.runFixtures(host);
for (const r of results) console.log(`${r.collisions === 0 ? 'ok  ' : 'BAD '}${r.name}: ${r.systems} systems, ${r.glyphs} glyphs, ${r.overlaps} overlaps, ${r.collisions} collisions ${r.error ?? ''}`, r.detail.length ? r.detail : '');
console.log(`fixtures without any box overlap: ${results.filter((r) => r.overlaps === 0).length}/${results.length}`);
console.log(`fixtures without a collision: ${results.filter((r) => r.collisions === 0).length}/${results.length}`);

const song = s2.randomSong(100, 1);
let start = performance.now();
const view = new s2.ScoreView(host, song, { backend: 'svg', recordGlyphs: true });
const first = view.update();
console.log('node/jsdom first draw ms', Math.round(performance.now() - start), first);
const found = results.length && s2.hitTestRoundTrip(view, song);
console.log('hit test round trip', found);
console.log('svg nodes', host.getElementsByTagName('*').length, 'score height', Math.round(view.systems.at(-1).y + view.systems.at(-1).height));

view.options.recordGlyphs = false;
const random = s2.rng(7);
const times = [];
let drawn = 0;
let cascades = 0;
let layout = 0;
let draw = 0;
for (let i = 0; i < 100; i++) {
  s2.randomEdit(song, random);
  start = performance.now();
  const stats = view.update();
  times.push(performance.now() - start);
  layout += stats.layoutMs;
  draw += stats.drawMs;
  drawn += stats.drawn;
  if (stats.drawn > 1) cascades++;
}
times.sort((a, b) => a - b);
console.log('node/jsdom 100 incremental edits ms: p50', times[50].toFixed(1), 'p95', times[95].toFixed(1), 'max', times[99].toFixed(1),
  '| systems drawn per edit', drawn / 100, '| edits redrawing >1 system', cascades,
  '| mean layout ms', (layout / 100).toFixed(1), 'mean draw ms', (draw / 100).toFixed(1));

if (png) {
  mkdirSync(png, { recursive: true });
  s2.fixtures().forEach((fixture, i) => {
    const surfaces = [];
    const v = new s2.ScoreView(host, fixture.song, {
      width: fixture.width ?? 1200,
      fill: 1,
      createContext: (element, width, height) => {
        const canvas = createCanvas(width, Math.ceil(height));
        surfaces.push(canvas);
        return new s2.CanvasContext(canvas.getContext('2d'));
      },
    });
    v.update();
    const sheet = createCanvas(v.options.width, Math.ceil(v.systems.at(-1).y + v.systems.at(-1).height));
    const context = sheet.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, sheet.width, sheet.height);
    v.systems.forEach((system, k) => context.drawImage(surfaces[k], 0, system.y));
    writeFileSync(join(png, `${String(i + 1).padStart(2, '0')}.png`), sheet.toBuffer('image/png'));
  });
  console.log('png written to', png);
}
