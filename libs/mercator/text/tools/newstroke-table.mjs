// Builds src/newstroke-table.ts, Mercator's stroke font, from KiCad's Newstroke glyph files (annotation PRD D2, F5).
//
//   node tools/newstroke-table.mjs <folder with font.kicad_sym, symbol.kicad_sym and charlist.txt>
//
// The folder is `tools/newstroke` of KiCad's repository. Its glyph files are CC0 1.0 (KiCad's commit 4b85adb7 of
// 2015-11-19 names the author's permission). The C++ file that KiCad generates from them (newstroke_font.cpp) has a GPL
// header, so this script reads the glyph files and never that one. The rules that put glyphs together (accents on base
// letters, mirrored and shifted variants) are those that charlist.txt itself describes in its comments.
//
// The glyph names in a glyph file are positions in that file's own units; here a capital is 21 units high, the baseline
// is 0 and y runs up, which is what the stroke font in src/newstroke.ts expects.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = process.argv[2];
if (!folder) {
  console.error('usage: node tools/newstroke-table.mjs <folder with the KiCad glyph files>');
  process.exit(2);
}

/** A small reader of KiCad's s-expressions. */
function sexp(text) {
  const stack = [[]];
  for (const m of text.matchAll(/\(|\)|"((?:[^"\\]|\\.)*)"|[^\s()]+/g)) {
    const t = m[0];
    if (t === '(') stack.push([]);
    else if (t === ')') {
      const a = stack.pop();
      stack[stack.length - 1].push(a);
    } else stack[stack.length - 1].push(m[1] !== undefined ? m[1] : /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : t);
  }
  return stack[0][0];
}

/** Python's round half to even, as the glyph files were quantised with. */
const roundHalfEven = (v) => {
  const f = Math.floor(v);
  const d = v - f;
  return d < 0.5 ? f : d > 0.5 ? f + 1 : f % 2 === 0 ? f : f + 1;
};
const toUnits = (mm) => Math.floor(roundHalfEven(mm / 0.0254 - 0.1) / 50);

function readGlyphs(file) {
  const out = new Map();
  for (const s of sexp(fs.readFileSync(path.join(folder, file), 'utf8'))) {
    if (s[0] !== 'symbol') continue;
    const name = s[1].replace(/__.*$/, '');
    const anchors = { '-': [0, 0] };
    const strokes = [];
    for (const s1 of s.slice(2)) {
      if (s1[0] !== 'symbol') continue;
      for (const s2 of s1.slice(1)) {
        if (s2[0] === 'polyline') {
          const pts = s2.find((x) => x[0] === 'pts').slice(1).map((p) => [toUnits(p[1]), toUnits(-p[2])]);
          strokes.push(pts);
        } else if (s2[0] === 'pin') {
          const at = s2.find((x) => x[0] === 'at');
          let pinName = s2.find((x) => x[0] === 'name')[1];
          const p = [toUnits(at[1]), toUnits(-at[2])];
          if (pinName === '~' || pinName === '') pinName = p[0] <= 0 ? 'P' : 'S';
          anchors[pinName] = p;
        }
      }
    }
    const left = anchors.P ?? [0, 0];
    const right = anchors.S ?? [0, 0];
    out.set(name, { name, l: left[0], r: right[0], anchors, strokes });
  }
  return out;
}

const capH = -21;
const xH = -14;
const symH = -16;
const supO = -13;
const subO = 6;
// Prefix characters of a glyph name in charlist.txt: [x factor, y factor, y offset].
const PREFIX = { '!': [-1, 1, 0], '-': [1, -1, xH], '=': [1, -1, capH], '~': [1, -1, symH], '+': [-1, -1, xH], '%': [-1, -1, capH], '*': [-1, -1, symH], '^': [1, 1, supO], '`': [-1, 1, supO], '.': [1, 1, subO], ',': [-1, 1, subO] };
const IDENTITY = [1, 1, 0];
const transform = (p, t, o) => [p[0] * t[0] + o[0], p[1] * t[1] + t[2] + o[1]];

function build() {
  const glyphs = new Map([...readGlyphs('symbol.kicad_sym'), ...readGlyphs('font.kicad_sym')]);
  const comps = [];
  let skip = null;
  const cur = () => comps[comps.length - 1];
  const newComp = () => {
    comps.push({ subs: [], l: 0, r: 0 });
    skip = null;
  };
  const get = (n) => {
    const t = PREFIX[n[0]] ?? IDENTITY;
    const name = PREFIX[n[0]] ? n.slice(1) : n;
    return [glyphs.get(name) ?? glyphs.get('DEL'), t];
  };
  const add = (c, sg, inMetrics = true) => {
    if (inMetrics) {
      const a = sg.glyph.l * sg.t[0] + sg.o[0];
      const b = sg.glyph.r * sg.t[0] + sg.o[0];
      const m = [Math.min(a, b), Math.max(a, b)];
      if (c.l === c.r) {
        c.l = m[0];
        c.r = m[1];
      } else if (m[0] !== m[1]) {
        const lo = Math.min(c.l, c.r, m[0], m[1]);
        const hi = Math.max(c.l, c.r, m[0], m[1]);
        c.l = lo;
        c.r = hi;
      }
    }
    c.subs.push(sg);
  };
  for (let line of fs.readFileSync(path.join(folder, 'charlist.txt'), 'utf8').split(/\r?\n/)) {
    const h = line.indexOf('#');
    if (h >= 0) line = line.slice(0, h);
    const tokens = line.split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const cmd = tokens.shift();
    if (['+', '+w', '+p', '+(', '+|', '+)'].includes(cmd)) {
      if (cmd !== '+|' && cmd !== '+)') newComp();
      const sub = cmd === '+w' || cmd === '+p';
      const c = cur();
      const [base, baseT] = get(tokens.shift());
      if (skip) skip = [skip[0] - base.l, skip[1]];
      add(c, { glyph: base, t: baseT, o: skip ?? [0, 0] });
      while (tokens.length) {
        const [sg, tr] = get(tokens.shift());
        let off = skip ? [...skip] : [0, 0];
        if (tokens.length) {
          const parts = tokens.shift().split('=');
          if (parts.length === 2) {
            const af = transform(base.anchors[parts[0]], baseT, [0, 0]);
            const at = transform(sg.anchors[parts[1]], tr, [0, 0]);
            off = [off[0] + af[0] - at[0], off[1] + af[1] - at[1]];
          }
        }
        add(c, { glyph: sg, t: tr, o: off }, sub);
      }
      skip = [(skip ?? [0, 0])[0] + base.r, (skip ?? [0, 0])[1]];
    } else if (cmd === 'skipcodes') {
      const n = Number(tokens.shift());
      for (let i = 0; i < n; i++) {
        newComp();
        add(cur(), { glyph: glyphs.get('DEL'), t: IDENTITY, o: [0, 0] });
      }
    } else if (cmd === 'startchar') {
      const n = Number(tokens.shift());
      comps.length = 0;
      for (let i = 0; i < n; i++) comps.push({ subs: [], l: 0, r: 0 });
    }
  }
  const result = new Map();
  comps.forEach((c, cp) => {
    if (!c.subs.length) return;
    const strokes = [];
    for (const sg of c.subs) for (const s of sg.glyph.strokes) strokes.push(s.map((p) => {
      const q = transform(p, sg.t, sg.o);
      return [q[0] - c.l, -q[1]];
    }));
    result.set(cp, { adv: c.r - c.l, strokes: strokes.filter((s) => s.length) });
  });
  return result;
}

// What a plan needs: Latin-1 and Latin Extended-A, typographic punctuation, a few signs and Greek letters.
const wanted = [];
for (let c = 0x20; c <= 0x17f; c++) if (c < 0x7f || c >= 0xa0) if (c !== 0xad) wanted.push(c);
wanted.push(0x20ac, 0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2022, 0x2026, 0x2030, 0x2032, 0x2033, 0x2122, 0x2205, 0x2212, 0x2220, 0x2264, 0x2265, 0x2248, 0x2300, 0x2191, 0x2192, 0x2190, 0x2193, 0x221a, 0x03a9, 0x03b1, 0x03b2, 0x03c0, 0x0394, 0x00b5);

const result = build();
const have = [...new Set(wanted)].sort((a, b) => a - b).filter((c) => result.has(c) && (c === 0x20 || c === 0xa0 || result.get(c).strokes.length > 0));
// Per glyph: code point (2 bytes), advance + 32, stroke count, then per stroke a point count and its x + 32, y + 32 pairs.
const bytes = [];
for (const cp of have) {
  const g = result.get(cp);
  bytes.push(cp >> 8, cp & 255, g.adv + 32, g.strokes.length);
  for (const s of g.strokes) {
    bytes.push(s.length);
    for (const [x, y] of s) bytes.push(x + 32, y + 32);
  }
}
if (bytes.some((b) => b < 0 || b > 255)) throw new Error('a coordinate does not fit in a byte');
const base64 = Buffer.from(bytes).toString('base64');
const lines = base64.match(/.{1,120}/g).map((l) => `  '${l}',`).join('\n');
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'newstroke-table.ts');
fs.writeFileSync(out, `// Generated by tools/newstroke-table.mjs from KiCad's Newstroke glyph files: do not edit.
//
// Newstroke, a stroke font. The glyph files are dedicated to the public domain under CC0 1.0 Universal
// (https://creativecommons.org/publicdomain/zero/1.0/); KiCad's commit 4b85adb7 of 2015-11-19 names the author's
// permission. Nothing of KiCad's GPL-licensed generated C++ table is used.
//
// Per glyph: code point (2 bytes, big endian), advance + 32, stroke count, then per stroke its point count and the
// x + 32, y + 32 bytes of each point. A capital is 21 units high, the baseline is 0 and y runs up.

/** ${have.length} glyphs, ${bytes.length} bytes before base64. */
export const NEWSTROKE_TABLE: string = [
${lines}
].join('');
`);
console.log(`${have.length} glyphs, ${bytes.length} bytes -> ${out}`);
