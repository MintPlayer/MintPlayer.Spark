import { parse } from 'opentype.js';
import { describe, expect, it } from 'vitest';
import { createFontSet } from './font-set';
import { createShxFont, drawShxShape, readShx, ShxError } from './shx';
import { subsetTrueType, toUnicodeCMap } from './subset';
import { readFont } from './test-support';

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number): number[] => [n & 255, n >> 8];

/** A "shapes 1.0" file with the given shapes, built as the public description says. */
function shapesFile(shapes: { num: number; name: string; data: number[] }[]): Uint8Array {
  const records = shapes.map((s) => ({ num: s.num, bytes: [...ascii(s.name), 0, ...s.data] }));
  const out = [...ascii('AutoCAD-86 shapes 1.0\r\n'), 0x1a, ...u16(0), ...u16(255), ...u16(records.length)];
  for (const r of records) out.push(...u16(r.num), ...u16(r.bytes.length));
  for (const r of records) out.push(...r.bytes);
  return Uint8Array.from(out);
}

const HEADER = { num: 0, name: 'TEST', data: [10, 3, 0, 0] };
const A_SHAPE = { num: 65, name: 'A', data: [2, 8, 2, 0, 1, 0xa4, 2, 8, 4, 246, 0] };

describe('the SHX reader', () => {
  it('reads a shape font: units, strokes and the advance', () => {
    const file = readShx(shapesFile([HEADER, A_SHAPE]));
    expect(file).toMatchObject({ kind: 'shapes', name: 'TEST', above: 10, below: 3 });
    const d = drawShxShape(file, 65);
    expect(d.lines).toEqual([[[2, 0], [2, 10]]]);
    expect(d.end).toEqual([6, 0]);
    const font = createShxFont(file, { id: 'x', name: 'TEST' });
    expect(font.advance('A')).toBeCloseTo(0.6, 9);
    expect(font.shape('A')?.commands).toEqual([['M', 0.2, 0], ['L', 0.2, 1]]);
    expect(font.has('B')).toBe(false);
    expect(font.shape('B')?.kind).toBe('stroke');
  });

  it('draws an octant arc, a bulge arc and a subshape', () => {
    const file = readShx(shapesFile([HEADER, { num: 1, name: 'ARC', data: [1, 10, 5, 4, 0] }, { num: 2, name: 'BULGE', data: [1, 12, 10, 0, 127, 0] }, { num: 3, name: 'SUB', data: [7, 1, 8, 3, 0, 7, 2, 0] }]));
    const arc = drawShxShape(file, 1).lines[0];
    const last = arc[arc.length - 1];
    expect(last[0]).toBeCloseTo(-10, 6);
    expect(last[1]).toBeCloseTo(0, 6);
    expect(Math.max(...arc.map((p) => p[1]))).toBeCloseTo(5, 6);
    const bulge = drawShxShape(file, 2);
    expect(bulge.end[0]).toBeCloseTo(10, 6);
    expect(Math.min(...bulge.lines[0].map((p) => p[1]))).toBeCloseTo(-5, 6);
    const sub = drawShxShape(file, 3);
    // The arc ends 10 to the left, then 3 to the right, then the bulge 10 to the right.
    expect(sub.end[0]).toBeCloseTo(3, 6);
  });

  it('scales with codes 3 and 4 and keeps a position stack', () => {
    const file = readShx(shapesFile([HEADER, { num: 1, name: 'S', data: [4, 2, 5, 8, 3, 0, 6, 8, 1, 1, 0] }]));
    // x2, push, move 3 right, pop, move 1 right and 1 up: the pen ends at (2, 2).
    expect(drawShxShape(file, 1).end).toEqual([2, 2]);
  });

  it('reads a unifont by Unicode code point', () => {
    const def = [...ascii('UNI'), 0, 10, 3, 0, 0, 0];
    const body = [...ascii('e'), 0, 2, 8, 2, 0, 1, 0xa4, 0];
    const rec = [...u16(0xe9), ...u16(body.length), ...body];
    const bytes = Uint8Array.from([...ascii('AutoCAD-86 unifont 1.0\r\n'), 0x1a, 1, 0, 0, 0, ...u16(def.length), ...def, ...rec]);
    const font = createShxFont(readShx(bytes), { id: 'u', name: 'UNI' });
    expect(font.has('é')).toBe(true);
    expect(font.shape('é')?.commands).toEqual([['M', 0.2, 0], ['L', 0.2, 1]]);
  });

  it('rejects what is no shape file, and a runaway shape', () => {
    expect(() => readShx(Uint8Array.of(1, 2, 3))).toThrow(ShxError);
    const loop = readShx(shapesFile([HEADER, { num: 1, name: 'LOOP', data: [7, 1, 0] }]));
    expect(() => drawShxShape(loop, 1)).toThrow(ShxError);
  });

  it('is used by name for a font the user loaded', () => {
    const bytes = shapesFile([HEADER, A_SHAPE]);
    const fonts = createFontSet(() => Promise.reject(new Error('no')), [{ name: 'TXT.SHX', bytes }]);
    const font = fonts.font({ name: 'txt.shx' });
    expect(font.name).toBe('TXT.SHX');
    expect(font.advance('A')).toBeCloseTo(0.6, 9);
    expect(fonts.font({ name: 'romans' }).name).toBe('Newstroke');
  });
});

describe('subsetTrueType', () => {
  const file = readFont('liberation/LiberationSans-Regular.ttf');
  const original = parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
  const gid = (c: string): number => original.charToGlyphIndex(c);

  it('keeps glyph ids, outlines and advances, and the parts of composite glyphs', () => {
    const wanted = ['A', 'é', 'Ö', ' ', '2'].map(gid);
    const subset = subsetTrueType(file, wanted);
    expect(subset.glyphIds.length).toBeGreaterThan(wanted.length);
    const again = parse(subset.bytes.buffer.slice(subset.bytes.byteOffset, subset.bytes.byteOffset + subset.bytes.byteLength) as ArrayBuffer);
    expect(again.glyphs.length).toBe(Math.max(...subset.glyphIds) + 1);
    for (const c of ['A', 'é', 'Ö', '2']) {
      const g = gid(c);
      expect(again.glyphs.get(g).advanceWidth).toBe(original.glyphs.get(g).advanceWidth);
      expect(again.glyphs.get(g).path.commands).toEqual(original.glyphs.get(g).path.commands);
    }
    expect(subset.bytes.length).toBeLessThan(40000);
  });

  it('gives the widths per thousand and the characters of each glyph', () => {
    const subset = subsetTrueType(file, [gid('A'), gid('i')]);
    expect(subset.widths.get(gid('A'))).toBe(Math.round((1366 * 1000) / 2048));
    expect(subset.unicodes.get(gid('A'))).toContain(0x41);
    const cmap = toUnicodeCMap(subset);
    expect(cmap).toContain(`<${gid('A').toString(16).toUpperCase().padStart(4, '0')}> <0041>`);
    expect(cmap).toContain('beginbfchar');
  });

  it('ignores ids that are not glyphs and refuses what is no TrueType', () => {
    expect(subsetTrueType(file, [-1, 1e9, 1.5]).glyphIds).toEqual([0]);
    expect(() => subsetTrueType(Uint8Array.of(1, 2, 3, 4), [1])).toThrow();
  });

  it('writes tables whose checksums add up to the font checksum', () => {
    const subset = subsetTrueType(file, [gid('H')]);
    const b = subset.bytes;
    let sum = 0;
    for (let i = 0; i < b.length; i += 4) sum = (sum + (((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });
});
