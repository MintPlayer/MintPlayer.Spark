import { beforeAll, describe, expect, it } from 'vitest';
import { CAP_HEIGHT_UNITS } from './metrics';
import { loadedFonts, style } from './test-support';
import type { LineTextInput, RichTextInput, TextEngine } from './types';

let engine: TextEngine;
const ARIAL_H = 1479 / CAP_HEIGHT_UNITS.arial;

beforeAll(async () => {
  ({ engine } = await loadedFonts(['Arial', 'Arial Bold', 'txt.shx', 'italic.shx']));
});

const line = (value: string, extra: Partial<LineTextInput> = {}): ReturnType<TextEngine['line']> =>
  engine.line({ value, height: 2, width: 1, oblique: 0, horizontal: 'left', vertical: 'baseline', style: style('Arial'), ...extra });

const rich = (value: string, extra: Partial<RichTextInput> = {}): ReturnType<TextEngine['rich']> =>
  engine.rich({ value, height: 2, boxWidth: 0, attachment: 1, lineSpacing: 1, exactSpacing: false, style: style('Arial'), ...extra });

describe('line (TEXT)', () => {
  it('lays characters out by their advances times the height', () => {
    const l = line('HH');
    expect(l.glyphs.map((g) => g.x)).toEqual([0, ARIAL_H * 2]);
    expect(l.width).toBeCloseTo(ARIAL_H * 4, 9);
    expect(l.height).toBe(2);
    expect(l.lines).toBe(1);
  });

  it('applies style and entity width factors, and the lean of both', () => {
    const l = line('H', { width: 0.5, oblique: 0.1, style: style('Arial', { width: 2, oblique: 0.2 }) });
    expect(l.glyphs[0].width).toBe(1);
    expect(l.glyphs[0].oblique).toBeCloseTo(0.3, 9);
    expect(l.width).toBeCloseTo(ARIAL_H * 2, 9);
  });

  it('aligns left, centre, right and middle', () => {
    const w = line('HH').width;
    expect(line('HH', { horizontal: 'center' }).glyphs[0].x).toBeCloseTo(-w / 2, 9);
    expect(line('HH', { horizontal: 'right' }).glyphs[0].x).toBeCloseTo(-w, 9);
    const m = line('HH', { horizontal: 'middle' });
    expect(m.glyphs[0].x).toBeCloseTo(-w / 2, 9);
    expect(m.glyphs[0].y).toBeCloseTo(-1, 9);
  });

  it('puts the baseline by the vertical alignment', () => {
    expect(line('H', { vertical: 'top' }).glyphs[0].y).toBe(-2);
    expect(line('H', { vertical: 'middle' }).glyphs[0].y).toBe(-1);
    expect(line('H', { vertical: 'bottom' }).glyphs[0].y).toBeGreaterThan(0);
  });

  it('fits: the width factor changes so the text is as long as asked', () => {
    const l = line('Hello', { horizontal: 'fit', length: 20 });
    expect(l.width).toBeCloseTo(20, 9);
    expect(l.glyphs[0].height).toBe(2);
    expect(l.glyphs[0].width).not.toBe(1);
  });

  it('aligns: the height changes with it', () => {
    const l = line('Hello', { horizontal: 'aligned', length: 20 });
    expect(l.width).toBeCloseTo(20, 9);
    expect(l.glyphs[0].width).toBe(1);
    expect(l.glyphs[0].height).not.toBe(2);
  });

  it('reads %% codes', () => {
    expect(line('%%c12 %%d %%p %%%').glyphs.map((g) => g.char).join('')).toMatch(/^[\u2300\u00d8]12 \u00b0 \u00b1 %$/);
    expect(line('%%065%%066').glyphs.map((g) => g.char).join('')).toBe('AB');
    const u = line('a%%ub%%uc');
    expect(u.rules).toHaveLength(1);
    expect(u.rules[0].x2 - u.rules[0].x1).toBeCloseTo(u.glyphs[1].advance, 9);
    expect(line('a%%ob%%kc').rules).toHaveLength(2);
  });

  it('mirrors a backward and an upside-down text about its insertion point', () => {
    const base = line('HH');
    const b = line('HH', { style: style('Arial', { backward: true }) });
    expect(b.glyphs[1].x).toBeCloseTo(-base.glyphs[1].x, 9);
    expect(b.glyphs[0].backward).toBe(true);
    expect(b.glyphs[0].advance).toBeLessThan(0);
    expect(b.box[0]).toBeCloseTo(-base.width, 9);
    const u = line('H', { style: style('Arial', { upsideDown: true }) });
    expect(u.glyphs[0].upsideDown).toBe(true);
    expect(u.box[3]).toBeLessThanOrEqual(0);
  });

  it('never throws and gives nothing for nothing', () => {
    expect(line('').glyphs).toEqual([]);
    expect(line('x', { height: 0 }).glyphs).toEqual([]);
    expect(line('x', { height: Number.NaN }).glyphs).toEqual([]);
    expect(line('%%', {}).glyphs.length).toBe(2);
    expect(line('%%1', {}).glyphs.length).toBe(3);
  });

  it('draws txt as strokes of the stroke font', () => {
    const l = line('Hello', { style: style('txt.shx') });
    expect(l.glyphs[0].font.kind).toBe('stroke');
    const i = line('Hello', { style: style('italic') });
    expect(i.glyphs[0].oblique).toBeGreaterThan(0);
  });
});

describe('rich (MTEXT)', () => {
  it('breaks paragraphs and spaces the lines 5/3 heights apart', () => {
    const r = rich('a\\Pb');
    expect(r.lines).toBe(2);
    expect(r.glyphs[0].y).toBeCloseTo(-2, 9);
    expect(r.glyphs[1].y).toBeCloseTo(-2 - (5 / 3) * 2, 9);
    expect(r.height).toBeCloseTo(2 + (5 / 3) * 2, 9);
  });

  it('scales the spacing, and keeps it when exact', () => {
    const wide = rich('a\\Pb', { lineSpacing: 2 });
    expect(wide.glyphs[0].y - wide.glyphs[1].y).toBeCloseTo((5 / 3) * 2 * 2, 9);
    const mixed = '\\H1;a\\P\\H4;b';
    const exact = rich(mixed, { exactSpacing: true });
    const least = rich(mixed, { exactSpacing: false });
    expect(exact.glyphs[0].y - exact.glyphs[1].y).toBeCloseTo((5 / 3) * 2, 9);
    expect(least.glyphs[0].y - least.glyphs[1].y).toBeGreaterThan(exact.glyphs[0].y - exact.glyphs[1].y);
  });

  it('wraps at spaces within the box width', () => {
    const r = rich('HH HH HH', { boxWidth: 12 });
    expect(r.lines).toBeGreaterThan(1);
    expect(r.width).toBeLessThanOrEqual(12 + 1e-9);
    const none = rich('HH HH HH');
    expect(none.lines).toBe(1);
  });

  it('puts the box by the nine attachments', () => {
    const base = rich('HH\\PHH', { attachment: 1 });
    const [x0, y0, x1, y1] = base.box;
    expect(x0).toBe(0);
    expect(y1).toBe(0);
    const w = x1 - x0;
    const h = y1 - y0;
    for (let a = 1; a <= 9; a++) {
      const r = rich('HH\\PHH', { attachment: a });
      const col = (a - 1) % 3;
      const row = Math.floor((a - 1) / 3);
      expect(r.box[0]).toBeCloseTo(-(w * col) / 2, 9);
      expect(r.box[3]).toBeCloseTo((h * row) / 2, 9);
    }
  });

  it('follows font, height, width, colour, underline and oblique codes', () => {
    const r = rich('{\\fArial|b1;\\H2x;\\W0.5;\\c255;\\Q15;\\LA}B');
    expect(r.glyphs[0].font.id).toBe('liberation-sans-bold');
    expect(r.glyphs[0].height).toBe(4);
    expect(r.glyphs[0].width).toBe(0.5);
    expect(r.glyphs[0].color).toEqual({ rgb: 0xff0000 });
    expect(r.glyphs[0].oblique).toBeCloseTo((15 * Math.PI) / 180, 9);
    expect(r.rules).toHaveLength(1);
    expect(r.glyphs[1].font.id).toBe('liberation-sans-regular');
    expect(r.glyphs[1].height).toBe(2);
    expect(r.glyphs[1].color).toBeUndefined();
    expect(rich('\\C1;A').glyphs[0].color).toEqual({ index: 1 });
  });

  it('absolute height replaces, relative multiplies', () => {
    expect(rich('\\H5;A').glyphs[0].height).toBe(5);
    expect(rich('\\H0.5x;A').glyphs[0].height).toBe(1);
  });

  it('stacks fractions, with a bar for / and none for ^', () => {
    const f = rich('\\S1/2;');
    expect(f.glyphs).toHaveLength(2);
    expect(f.glyphs[0].height).toBeCloseTo(1.4, 9);
    expect(f.glyphs[0].y).toBeGreaterThan(f.glyphs[1].y);
    expect(f.rules).toHaveLength(1);
    expect(rich('\\S1^2;').rules).toHaveLength(0);
    expect(rich('\\S1#2;').rules).toHaveLength(1);
  });

  it('applies the paragraph codes: indents, alignment, tabs', () => {
    const left = rich('\\pxi0,l5;HH');
    expect(left.glyphs[0].x).toBe(5);
    const first = rich('\\pxi3,l5;HH HH', { boxWidth: 14 });
    expect(first.glyphs[0].x).toBe(8);
    const centred = rich('\\pxqc;H\\PHHHH', { boxWidth: 20 });
    expect(centred.glyphs[0].x).toBeGreaterThan(5);
    const right = rich('\\pxqr;H', { boxWidth: 20 });
    expect(right.glyphs[0].x + right.glyphs[0].advance).toBeCloseTo(20, 9);
    const tab = rich('\\pxt10;A\tB');
    expect(tab.glyphs[tab.glyphs.length - 1].x).toBeCloseTo(10, 9);
  });

  it('reads \\~, \\U+ and %% codes', () => {
    expect(rich('a\\~b').glyphs.map((g) => g.char)).toEqual(['a', '\u00a0', 'b']);
    expect(rich('\\U+00E9').glyphs[0].char).toBe('\u00e9');
    expect(rich('%%d').glyphs[0].char).toBe('\u00b0');
    expect(rich('a\\\\b\\{c\\}').glyphs.map((g) => g.char).join('')).toBe('a\\b{c}');
  });

  it('puts the columns side by side and breaks them at \\N and at their heights', () => {
    const cols = { count: 2, width: 10, gutter: 2, heights: [] as number[] };
    const r = rich('a\\Nb', { columns: cols });
    expect(r.glyphs[1].x - r.glyphs[0].x).toBe(12);
    expect(r.glyphs[1].y).toBe(r.glyphs[0].y);
    const full = rich('a\\Pb\\Pc\\Pd', { columns: { ...cols, heights: [6, 6] } });
    expect(new Set(full.glyphs.map((g) => g.x)).size).toBe(2);
  });

  it('treats \\X as a line break', () => {
    expect(rich('a\\Xb').lines).toBe(2);
  });

  it('never throws on a broken code, and draws the text around it', () => {
    for (const value of ['\\', '\\H', '\\Hx;abc', '\\S;', '\\Sa/', '{{{', '}}}A', '\\f;A', '\\pzz;A', '\\Q999;A', '\\W-1;A', '\\M+9ZZZZ A', '\\U+12', '\\fArial|b1', '\\Nz']) {
      const r = rich(value);
      expect(r.glyphs.length, value).toBeGreaterThanOrEqual(0);
    }
    expect(rich('{{{A').glyphs.map((g) => g.char)).toEqual(['A']);
    expect(rich('\\Hx;abc').glyphs.map((g) => g.char).join('')).toBe('abc');
    expect(rich('').glyphs).toEqual([]);
    expect(rich('', { height: -1 }).box).toEqual([0, 0, 0, 0]);
  });
});
