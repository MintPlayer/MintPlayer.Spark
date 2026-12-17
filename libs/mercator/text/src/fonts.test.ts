import { describe, expect, it } from 'vitest';
import { CAP_HEIGHT_UNITS } from './metrics';
import { createFontSet } from './font-set';
import { createStrokeFont } from './newstroke';
import { STROKE_TEXT } from './stroke-text';
import { sha256Hex } from './sha256';
import { diskLoader, readFont } from './test-support';

// Arial's advances in font units of 2048 per em (hmtx of Arial 7.00; read from the installed font on 2026-12-14).
const ARIAL: Record<string, number> = { ' ': 569, A: 1366, H: 1479, I: 569, M: 1706, W: 1933, a: 1139, i: 455, m: 1706, '0': 1139, '1': 1139 };
// Times New Roman and Courier New.
const TIMES: Record<string, number> = { A: 1479, H: 1479, M: 1821, a: 909, i: 569 };

describe('Liberation as Arial, Times New Roman, Courier New and Carlito as Calibri', () => {
  it('has the advances of Arial, in text heights of Arial', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'Arial' }]);
    const font = fonts.font({ name: 'Arial' });
    expect(font.id).toBe('liberation-sans-regular');
    for (const [c, units] of Object.entries(ARIAL)) {
      expect(font.advance(c)).toBeCloseTo(units / CAP_HEIGHT_UNITS.arial, 9);
    }
  });

  it('draws a capital 4 % lower than the asked height, because Liberation Sans has lower capitals than Arial', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'arial.ttf' }]);
    const shape = fonts.font({ name: 'arial.ttf' }).shape('H');
    const top = Math.max(...(shape?.commands ?? []).map((c) => (c.length > 1 ? (c[c.length - 1] as number) : 0)));
    expect(top).toBeCloseTo(1409 / 1467, 6);
  });

  it('has the advances of Times New Roman', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'times.ttf' }]);
    const font = fonts.font({ name: 'times.ttf' });
    expect(font.id).toBe('liberation-serif-regular');
    for (const [c, units] of Object.entries(TIMES)) expect(font.advance(c)).toBeCloseTo(units / CAP_HEIGHT_UNITS.timesNewRoman, 9);
  });

  it('gives Courier New 600 units per letter, at its own cap height', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'Courier New' }]);
    const font = fonts.font({ name: 'Courier New' });
    expect(font.advance('i')).toBeCloseTo(1229 / CAP_HEIGHT_UNITS.courierNew, 9);
    expect(font.advance('W')).toBe(font.advance('i'));
  });

  it('gives Calibri the widths of Carlito', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'calibri.ttf' }]);
    const font = fonts.font({ name: 'calibri.ttf' });
    expect(font.id).toBe('carlito-regular');
    expect(font.advance('0')).toBeCloseTo(1038 / CAP_HEIGHT_UNITS.calibri, 9);
  });
});

describe('createFontSet', () => {
  it('finds bold and italic by file name, by typeface and by flag', async () => {
    const fonts = createFontSet(diskLoader);
    const asks = [{ name: 'ARIALBD.TTF' }, { name: 'Arial', bold: true }, { name: 'Arial Bold' }, { name: 'ariali.ttf' }, { name: 'Arial', bold: true, italic: true }, { name: 'timesbi.ttf' }];
    await fonts.ready(asks);
    expect(fonts.font(asks[0]).id).toBe('liberation-sans-bold');
    expect(fonts.font(asks[1])).toBe(fonts.font(asks[0]));
    expect(fonts.font(asks[2])).toBe(fonts.font(asks[0]));
    expect(fonts.font(asks[3]).id).toBe('liberation-sans-italic');
    expect(fonts.font(asks[4]).id).toBe('liberation-sans-bold-italic');
    expect(fonts.font(asks[5]).id).toBe('liberation-serif-bold-italic');
  });

  it('draws txt, italic and every other SHX name with the stroke font, never with Arial', async () => {
    const fonts = createFontSet(diskLoader);
    for (const name of ['txt.shx', 'txt', 'romans', 'isocp', 'simplex.shx', 'TXT.SHX']) {
      const font = fonts.font({ name });
      expect(font.kind).toBe('stroke');
      expect(font.id).toBe('newstroke-txt');
      expect(font.oblique).toBe(0);
    }
    for (const name of ['italic', 'italic.shx']) {
      const font = fonts.font({ name });
      expect(font.id).toBe('newstroke-italic');
      expect(font.oblique).toBeGreaterThan(0);
    }
    expect(fonts.font({ name: '' }).kind).toBe('stroke');
    expect(fonts.replaced.find((r) => r.asked === 'txt.shx')).toEqual({ asked: 'txt.shx', used: 'Newstroke', sameWidths: false });
  });

  it('stands Liberation Sans in for unknown typefaces, and says the widths differ', async () => {
    const fonts = createFontSet(diskLoader);
    await fonts.ready([{ name: 'Verdana' }, { name: 'Tahoma' }, { name: 'Arial' }, { name: 'Consolas' }]);
    expect(fonts.font({ name: 'Verdana' }).name).toBe('Liberation Sans');
    expect(fonts.font({ name: 'Verdana' }).id).toBe(`liberation-sans-regular@${CAP_HEIGHT_UNITS.verdana}`);
    expect(fonts.font({ name: 'Consolas' }).name).toBe('Liberation Mono');
    expect(fonts.replaced).toContainEqual({ asked: 'Verdana', used: 'Liberation Sans', sameWidths: false });
    expect(fonts.replaced).toContainEqual({ asked: 'Tahoma', used: 'Liberation Sans', sameWidths: false });
    expect(fonts.replaced).toContainEqual({ asked: 'Arial', used: 'Liberation Sans', sameWidths: true });
  });

  it('answers at once with the stroke font, loads, and says so through onChange', async () => {
    const fonts = createFontSet(diskLoader);
    let changes = 0;
    const off = fonts.onChange(() => changes++);
    const before = fonts.font({ name: 'Arial' });
    expect(before.kind).toBe('stroke');
    await fonts.ready([{ name: 'Arial' }]);
    expect(changes).toBe(1);
    expect(fonts.font({ name: 'Arial' }).kind).toBe('outline');
    off();
  });

  it('keeps the stroke font for good when a file cannot be loaded', async () => {
    const fonts = createFontSet(() => Promise.reject(new Error('offline')));
    await fonts.ready([{ name: 'Arial' }]);
    expect(fonts.font({ name: 'Arial' }).kind).toBe('stroke');
    expect(fonts.replaced).toContainEqual({ asked: 'Arial', used: 'Newstroke', sameWidths: false });
  });

  it('prefers a font the user loaded, with the id of its hash', () => {
    const bytes = readFont('liberation/LiberationSans-Regular.ttf');
    const fonts = createFontSet(() => Promise.reject(new Error('never asked')), [{ name: 'Verdana.ttf', bytes }]);
    const font = fonts.font({ name: 'Verdana' });
    expect(font.kind).toBe('outline');
    expect(font.id).toBe(`user:${sha256Hex(bytes)}`);
    expect(fonts.replaced).toEqual([]);
  });

  it('hashes like SHA-256', () => {
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('Newstroke', () => {
  const font = createStrokeFont({ id: 'n', name: 'Newstroke', widthFactor: 1, oblique: 0 });

  it('has the letters that a plan needs', () => {
    for (const c of 'AZaz09 .,é è ë ç ï ö ü ² ³ ° ± Ø € µ'.replace(/ /g, '')) expect(font.has(c), c).toBe(true);
    expect(font.shape('é')?.kind).toBe('stroke');
    expect(font.shape(' ')).toBeNull();
    expect(font.has('中')).toBe(false);
  });

  it('draws a box for a character it lacks', () => {
    expect(font.shape('中')?.commands.length).toBe(5);
    expect(font.advance('中')).toBeGreaterThan(0);
  });

  it('has a capital 1 high', () => {
    const ys = (font.shape('H')?.commands ?? []).map((c) => c[c.length - 1] as number);
    expect(Math.max(...ys)).toBeCloseTo(1, 9);
    expect(Math.min(...ys)).toBeCloseTo(0, 9);
  });

  it('scales width with the factor of txt', () => {
    const txt = createStrokeFont({ id: 't', name: 'Newstroke', widthFactor: STROKE_TEXT.txt.widthFactor, oblique: 0 });
    expect(txt.advance('m')).toBeCloseTo(font.advance('m') * STROKE_TEXT.txt.widthFactor, 9);
  });

  it('gives numbers their own width factor, in the advance and in the shape (annotation PRD D2)', () => {
    const fonts = createFontSet(diskLoader);
    for (const kind of ['txt', 'italic'] as const) {
      const look = STROKE_TEXT[kind];
      const f = fonts.font({ name: kind });
      for (const c of '0123456789.,') expect(f.advance(c), `${kind} ${c}`).toBeCloseTo(font.advance(c) * look.numberFactor, 9);
      for (const c of 'AHmw-') expect(f.advance(c), `${kind} ${c}`).toBeCloseTo(font.advance(c) * look.widthFactor, 9);
      const xs = (g: typeof font, c: string): number[] => (g.shape(c)?.commands ?? []).map((cm) => cm[1] as number);
      expect(Math.max(...xs(f, '8'))).toBeCloseTo(Math.max(...xs(font, '8')) * look.numberFactor, 9);
      expect(Math.max(...xs(f, 'H'))).toBeCloseTo(Math.max(...xs(font, 'H')) * look.widthFactor, 9);
    }
    expect(STROKE_TEXT.italic.numberFactor).toBeLessThan(STROKE_TEXT.italic.widthFactor);
    expect(createStrokeFont({ id: 'x', name: 'x', widthFactor: 1, numberFactor: 0.5, oblique: 0 }).advance('1')).toBeCloseTo(font.advance('1') * 0.5, 9);
  });

  it('a style on "Newstroke" is Newstroke itself: no replacement is reported (#883)', () => {
    const fonts = createFontSet(diskLoader);
    const font = fonts.font({ name: 'Newstroke' });
    expect(font.name).toBe('Newstroke');
    expect(font.advance('1')).toBeCloseTo(createStrokeFont({ id: 'x', name: 'x', widthFactor: 1, oblique: 0 }).advance('1'), 9);
    expect(fonts.replaced).toEqual([]);
    fonts.font({ name: 'txt.shx' });
    expect(fonts.replaced).toHaveLength(1);
  });
});
