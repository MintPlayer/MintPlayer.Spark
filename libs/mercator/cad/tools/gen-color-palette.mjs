// Extracts the classic AutoCAD Color Index palette from dxf-parser's src/AutoCadColorIndex.ts (commit 0df7a37a, MIT; see
// ../NOTICE.md) into a .pg array literal, so no value is typed by hand. Usage:
//   node gen-color-palette.mjs <dxf-parser/src/AutoCadColorIndex.ts> <out.pg-fragment>
// It is AutoCAD's lookup table (AcCmEntityColor's), levels 255/204/153/127/76 per hue and the grays 51 to 255: the
// table whose nearest entry gives the index AutoCAD writes for every true color of the sample twins (PRD §5.3, "The
// ACI palette"). ACadSharp's Color._indexRgb, which this generator read before, is a display palette (levels
// 255/165/127/76/38, 0,0,0 at index 250, typos such as 88,19,28 at 239) that gives 6 of those 11 indices.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, out] = process.argv;
const text = readFileSync(src, 'utf8');

const open = text.indexOf('export default [');
if (open < 0) throw new Error('export default [ not found');
const close = text.indexOf(']', open);
const values = text.slice(open + 'export default ['.length, close).split(',')
  .map(s => s.trim()).filter(s => s !== '').map(s => Number(s));
if (values.length !== 256 || values.some(v => !Number.isInteger(v) || v < 0 || v > 0xFFFFFF)) {
  throw new Error(`AutoCadColorIndex: ${values.length} entries, expected 256 24-bit integers`);
}
const entries = values.map(v => [(v >> 16) & 255, (v >> 8) & 255, v & 255]);

const lines = [];
for (let i = 0; i < entries.length; i += 8) {
  const row = entries.slice(i, i + 8).map(rgb => rgb.map(v => `${v}u8`).join(', ')).join(',  ');
  lines.push(`  ${row}${i + 8 < entries.length ? ',' : ''}`);
}
const parts = [
  '// Generated from dxf-parser src/AutoCadColorIndex.ts @0df7a37a by libs/mercator/cad/tools/gen-color-palette.mjs; do',
  '// not edit by hand. The RGB of each AutoCAD Color Index, three bytes per index (entry 0 is a dummy): AutoCAD\'s own',
  '// table, the one approxIndex searches (see there).',
  `let indexRgb: u8[] = [\n${lines.join('\n')}\n]\n`,
];
writeFileSync(out, parts.join('\n'));
console.log(`wrote ${out}`);
