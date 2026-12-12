// Extracts ACadSharp's CRC tables (IO/DWG/CRC.cs @4ef6c6a) into .pg array literals, so no value is typed by hand.
// Usage: node gen-crc-tables.mjs <CRC.cs> <out.pg-fragment>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, out] = process.argv;
const text = readFileSync(src, 'utf8');

function table(name) {
  const start = text.indexOf(` ${name} = new `);
  if (start < 0) throw new Error(`table ${name} not found`);
  const open = text.indexOf('{', start);
  const close = text.indexOf('}', open);
  const values = text.slice(open + 1, close).match(/0x[0-9a-fA-F]+/g);
  if (values.length !== 256) throw new Error(`${name}: ${values.length} values, expected 256`);
  return values;
}

function emit(pgName, type, values, digits) {
  const lines = [];
  for (let i = 0; i < values.length; i += 4) {
    lines.push('  ' + values.slice(i, i + 4)
      .map(v => '0x' + v.slice(2).toUpperCase().padStart(digits, '0') + type)
      .join(', ') + (i + 4 < values.length ? ',' : ''));
  }
  return `let ${pgName}: ${type}[] = [\n${lines.join('\n')}\n]\n`;
}

const parts = [
  '// Generated from ACadSharp IO/DWG/CRC.cs @4ef6c6a by libs/mercator/cad/tools/gen-crc-tables.mjs; do not edit by hand.\n',
  '// CRC.Crc32Table: the reflected CRC-32 (0xEDB88320) table used by the AC18 file header and pages.',
  emit('crc32Table', 'u32', table('Crc32Table'), 8),
  '// CRC.CrcTable: the 16-bit table behind ACadSharp\'s "CRC8" (CRC-16/ARC, 0xA001).',
  emit('crc16Table', 'u16', table('CrcTable'), 4),
  '// CRC.MirroredCRC and CRC.NormalCRC: the AC21 (R2007) CRC-64 tables.',
  emit('crc64MirroredTable', 'u64', table('MirroredCRC'), 16),
  emit('crc64NormalTable', 'u64', table('NormalCRC'), 16),
];
writeFileSync(out, parts.join('\n'));
console.log(`wrote ${out}`);
