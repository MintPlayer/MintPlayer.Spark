// Extracts ACadSharp's AutoCAD Color Index palette (Color.cs @4ef6c6a, `_indexRgb`) into a .pg array literal, so no
// value is typed by hand. Usage: node gen-color-palette.mjs <ACadSharp/src/ACadSharp/Color.cs> <out.pg-fragment>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, out] = process.argv;
const text = readFileSync(src, 'utf8');

const start = text.indexOf(' _indexRgb = new ');
if (start < 0) throw new Error('_indexRgb not found');
const end = text.indexOf('};', start);
const entries = [...text.slice(start, end).matchAll(/new byte\[\] \{\s*(\d+),\s*(\d+),\s*(\d+)\s*\}/g)]
  .map(m => [m[1], m[2], m[3]]);
if (entries.length !== 256) throw new Error(`_indexRgb: ${entries.length} entries, expected 256`);

const lines = [];
for (let i = 0; i < entries.length; i += 8) {
  const row = entries.slice(i, i + 8).map(rgb => rgb.map(v => `${v}u8`).join(', ')).join(',  ');
  lines.push(`  ${row}${i + 8 < entries.length ? ',' : ''}`);
}
const parts = [
  '// Generated from ACadSharp Color.cs @4ef6c6a by libs/mercator/cad/tools/gen-color-palette.mjs; do not edit by hand.',
  '// Color._indexRgb: the RGB of each AutoCAD Color Index, three bytes per index (entry 0 is a dummy).',
  `let indexRgb: u8[] = [\n${lines.join('\n')}\n]\n`,
];
writeFileSync(out, parts.join('\n'));
console.log(`wrote ${out}`);
