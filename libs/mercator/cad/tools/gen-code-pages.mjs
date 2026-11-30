// Extracts CSUtilities' CodePage enum (Text/CodePage.cs @07a173b) and ACadSharp's code page tables (CadUtils.cs
// @4ef6c6a: `_pageCodes`, the DWG code page index, and `_dxfEncodingMap`, the DXF $DWGCODEPAGE names) into .pg, so
// no value is typed by hand.
// Usage: node gen-code-pages.mjs <CSUtilities/Text/CodePage.cs> <ACadSharp/CadUtils.cs> <out.pg-fragment>
import { readFileSync, writeFileSync } from 'node:fs';

const [, , codePageSrc, cadUtilsSrc, out] = process.argv;
const codePage = readFileSync(codePageSrc, 'utf8');
const cadUtils = readFileSync(cadUtilsSrc, 'utf8');

const enumBody = codePage.slice(codePage.indexOf('enum CodePage'), codePage.lastIndexOf('}'));
const members = [...enumBody.matchAll(/^\s*(\w+)\s*=\s*(0x[0-9a-fA-F]+|\d+)\s*,/gm)].map(m => [m[1], Number(m[2])]);
if (members.length < 100) throw new Error(`CodePage: only ${members.length} members`);
const known = new Set(members.map(([name]) => name));

function block(marker) {
  const start = cadUtils.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found`);
  return cadUtils.slice(start, cadUtils.indexOf('};', start));
}
const pageCodes = [...block('_pageCodes = new').matchAll(/CodePage\.(\w+)/g)].map(m => m[1]);
const dxfMap = [...block('_dxfEncodingMap = new').matchAll(/\{\s*"([^"]+)"\s*,\s*CodePage\.(\w+)\s*\}/g)].map(m => [m[1], m[2]]);
for (const name of [...pageCodes, ...dxfMap.map(([, v]) => v)]) {
  if (!known.has(name)) throw new Error(`CodePage.${name} is not an enum member`);
}
if (pageCodes.length !== 45) throw new Error(`_pageCodes: ${pageCodes.length} entries, expected 45`);

const parts = [
  '// Generated from CSUtilities Text/CodePage.cs @07a173b and ACadSharp CadUtils.cs @4ef6c6a by',
  '// libs/mercator/cad/tools/gen-code-pages.mjs; do not edit by hand.',
  '',
  '// CodePage: the Windows code page numbers CSUtilities names.',
  `enum CodePage {\n${members.map(([n, v]) => `  ${n} = ${v}`).join(',\n')}\n}`,
  '',
  '// CadUtils._pageCodes: the code page of each DWG code page index (the file header\'s DrawingCodePage).',
  `let dwgPageCodes: CodePage[] = [\n${pageCodes.map(n => `  CodePage.${n}`).join(',\n')}\n]`,
  '',
  '// CadUtils._dxfEncodingMap: the DXF $DWGCODEPAGE names, in ACadSharp\'s order (GetCodePageName takes the first).',
  `let dxfCodePageNames: string[] = [\n${dxfMap.map(([k]) => `  "${k}"`).join(',\n')}\n]`,
  `let dxfCodePageValues: CodePage[] = [\n${dxfMap.map(([, v]) => `  CodePage.${v}`).join(',\n')}\n]`,
  '',
];
writeFileSync(out, parts.join('\n'));
console.log(`wrote ${out}: ${members.length} code pages, ${pageCodes.length} DWG indexes, ${dxfMap.length} DXF names`);
