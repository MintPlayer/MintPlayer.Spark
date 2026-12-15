import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_LINETYPES, DEFAULT_DRAWING_SCALE, LinetypeTable, MAX_ELEMENTS, MAX_LINE_WEIGHT_MM, MAX_PATTERNS, MIN_ELEMENT_PX, PX_PER_MM,
  ROW_FLOATS, builtInElements, lineWidthPx, worldPerMm,
} from './linetypes';

/** A row of the table's texels: its header (total, count, mode, smallest) and its elements. */
function row(table: LinetypeTable, index: number): { total: number; count: number; mode: number; smallest: number; elements: number[] } {
  const d = table.data.subarray(index * ROW_FLOATS, (index + 1) * ROW_FLOATS);
  return { total: d[0], count: d[1], mode: d[2], smallest: d[3], elements: [...d.subarray(4, 4 + d[1])] };
}

describe('the built-in set (styles PRD D20, S9)', () => {
  it('is Continuous plus ISO 02 to 15, in ISO 128-2:2022 lengths (multiples of the pen width)', () => {
    expect(BUILT_IN_LINETYPES.map((t) => t.name)).toEqual([
      'Continuous', ...Array.from({ length: 14 }, (_, i) => `ISO${String(i + 2).padStart(2, '0')}W100`),
    ]);
    const by = (name: string) => BUILT_IN_LINETYPES.find((t) => t.name === name)!;
    expect(by('ISO02W100').elements).toEqual([12, -3]);
    expect(by('ISO03W100').elements).toEqual([12, -18]);
    expect(by('ISO04W100').elements).toEqual([24, -3, 1, -3]);
    expect(by('ISO07W100').elements).toEqual([1, -3]);
    expect(by('ISO09W100').elements).toEqual([24, -3, 6, -3, 6, -3]);
    expect(by('ISO15W100').elements).toEqual([12, -3, 12, -3, 1, -3, 1, -3, 1, -3]);
    expect(by('Continuous').elements).toEqual([]);
    expect(BUILT_IN_LINETYPES.every((t) => t.size === 'print' && t.elements.length <= MAX_ELEMENTS)).toBe(true);
  });

  it('carries the label keys the list shows', () => {
    const key = (name: string) => BUILT_IN_LINETYPES.find((t) => t.name === name)!.labelKey;
    expect(key('Continuous')).toBe('app.linetypeSolid');
    expect(key('ISO02W100')).toBe('app.linetypeDashed');
    expect(key('ISO07W100')).toBe('app.linetypeDotted');
    expect(key('ISO10W100')).toBe('app.linetypeDashDot');
    expect(key('ISO12W100')).toBe('app.linetypeDashDotDot');
    expect(key('ISO04W100')).toBe('app.linetypeLongDashDot');
    expect(key('ISO05W100')).toBe('app.linetypeLongDashDotDot');
    expect(key('ISO03W100')).toBe('app.linetypeIso03');
    expect(new Set(BUILT_IN_LINETYPES.map((t) => t.labelKey)).size).toBe(BUILT_IN_LINETYPES.length);
  });

  it('turns a millimetre on paper into the units of the space it is drawn in: a sheet\'s print scale is 1000 / mmPerUnit (print spaces round)', () => {
    // The sheet's own pass gives `TiledPass.printScale`, which is the `scale` here: 1 unit a millimetre on a sheet in mm, 0.001 on one in metres.
    expect(worldPerMm('printed', 'item', 1000 / 1, 1, 2)).toBe(1);
    expect(worldPerMm('printed', 'item', 1000 / 1000, 1, 2)).toBeCloseTo(0.001, 12);
    // The model of a drawing in millimetres at 1:500 is 500 units a millimetre.
    expect(worldPerMm('printed', 'item', 500 * 1000, 1, 2)).toBe(500);
  });

  it('gives the LTYPE record its elements in drawing units at the drawing’s scale', () => {
    const dashed = BUILT_IN_LINETYPES.find((t) => t.name === 'ISO02W100')!;
    // 12 mm on paper at 1:500 is 6 m.
    expect(builtInElements(dashed, 500)).toEqual([6, -1.5]);
    expect(builtInElements(dashed, DEFAULT_DRAWING_SCALE)).toEqual([6, -1.5]);
    expect(builtInElements(dashed, 1000)[0]).toBeCloseTo(12, 12);
  });
});

describe('LinetypeTable (D22)', () => {
  it('holds more than 16 linetypes of more than 6 elements, none cut', () => {
    const records = Array.from({ length: 40 }, (_, i) => ({ name: `T${i}`, elements: [i + 1, -1, 0.5, -1, 0.25, -1, 0.5, -1, 0.5, -1, 0.5, -1] }));
    const table = new LinetypeTable(records);
    for (let i = 0; i < 40; i++) {
      const index = table.index(`T${i}`);
      expect(index).toBeGreaterThan(0);
      const r = row(table, index);
      expect(r.count).toBe(12);
      expect(r.elements[0]).toBe(i + 1);
      expect(r.elements[11]).toBe(-1);
    }
  });

  it('keeps index 0 continuous, and an unknown name continuous', () => {
    const table = new LinetypeTable([{ name: 'A', elements: [1, -1] }]);
    expect(table.index(undefined)).toBe(0);
    expect(table.index('nope')).toBe(0);
    expect(row(table, 0).count).toBe(0);
  });

  it('matches names without case, and a drawing’s own record wins over a built-in one', () => {
    const table = new LinetypeTable([{ name: 'iso02w100', elements: [3, -1] }]);
    const own = table.index('ISO02W100');
    expect(row(table, own).elements).toEqual([3, -1]);
    // Built-ins are still there for the others.
    expect(table.index('ISO04W100')).toBeGreaterThan(0);
  });

  it('shares one row between records of the same pattern, so a drawing with many records stays small', () => {
    const records = Array.from({ length: 300 }, (_, i) => ({ name: `T${i}`, elements: [2, -1] }));
    const table = new LinetypeTable(records);
    expect(table.index('T0')).toBe(table.index('T299'));
    expect(table.index('T299')).toBeGreaterThan(0);
  });

  it('reads one byte of index: more distinct patterns than that are continuous, never an error', () => {
    const records = Array.from({ length: MAX_PATTERNS + 20 }, (_, i) => ({ name: `T${i}`, elements: [i + 1, -1] }));
    const table = new LinetypeTable(records);
    expect(table.index(`T${MAX_PATTERNS - 1}`)).toBe(MAX_PATTERNS);
    expect(table.index(`T${MAX_PATTERNS + 1}`)).toBe(0);
  });

  it('packs a world-size pattern as it is written', () => {
    const table = new LinetypeTable([{ name: 'W', elements: [0.5, -0.25, 0, -0.25] }]);
    const r = row(table, table.index('W'));
    expect(r.mode).toBe(0);
    expect(r.total).toBeCloseTo(1, 12);
    expect(r.elements).toEqual([0.5, -0.25, 0, -0.25]);
    expect(r.smallest).toBe(0.25);
  });

  it('packs a print-size pattern in millimetres, whatever scale it was written at (printScale)', () => {
    // Written at 1:250: 3 m is 12 mm on paper.
    const table = new LinetypeTable([{ name: 'P', elements: [3, -0.75], size: 'print', printScale: 250, display: 'fixed' }]);
    const r = row(table, table.index('P'));
    expect(r.mode).toBe(2);
    expect(r.elements[0]).toBeCloseTo(12, 12);
    expect(r.elements[1]).toBeCloseTo(-3, 12);
    expect(r.total).toBeCloseTo(15, 12);
    expect(r.smallest).toBeCloseTo(3, 12);
  });

  it('defaults a print-size pattern to printed, at the default scale when it names none', () => {
    const table = new LinetypeTable([{ name: 'P', elements: [6, -1.5], size: 'print' }]);
    const r = row(table, table.index('P'));
    expect(r.mode).toBe(1);
    expect(r.elements[0]).toBeCloseTo(12, 12);
  });

  it('draws a shaped linetype at the size it is written: its geometry is in the tile, so the dashes must agree', () => {
    const table = new LinetypeTable([{ name: 'FENCE', elements: [2, -2], size: 'print', printScale: 500, display: 'fixed', shape: 'G$FENCE$LT' }]);
    const index = table.index('FENCE');
    expect(row(table, index).mode).toBe(0);
    expect(row(table, index).elements).toEqual([2, -2]);
    expect(table.shape(index)).toEqual({ block: 'G$FENCE$LT', period: 4 });
    expect(table.shape(0)).toBeUndefined();
  });
});

describe('print sizes per display mode (D4, D31)', () => {
  const scale = 500;
  const pixel = 0.5; // metres per screen pixel
  it('prints "as printed" at the drawing’s scale: paper millimetres times n over 1000', () => {
    expect(worldPerMm('printed', 'item', scale, pixel, 3)).toBeCloseTo(0.5, 12);
  });
  it('keeps "fixed" at the same size on screen: a millimetre is 96/25.4 pixels, whatever the zoom', () => {
    expect(worldPerMm('fixed', 'item', scale, pixel, 3)).toBeCloseTo(PX_PER_MM * pixel, 12);
    expect(worldPerMm('fixed', 'item', scale, 2 * pixel, 3)).toBeCloseTo(PX_PER_MM * 2 * pixel, 12);
  });
  it('keeps "as printed, at least 8 px" printed until the smallest element would be under 8 px', () => {
    // 3 mm at 0.5 m/mm = 1.5 m = 3 px at 0.5 m/px: under 8 px, so the unit grows until the 3 mm element is 8 px.
    expect(worldPerMm('printedMin', 'item', scale, pixel, 3)).toBeCloseTo((MIN_ELEMENT_PX * pixel) / 3, 12);
    // Zoomed in (0.01 m/px) the same element is 150 px: as printed.
    expect(worldPerMm('printedMin', 'item', scale, 0.01, 3)).toBeCloseTo(0.5, 12);
  });
  it('lets the view override each item’s own mode, and "item" leaves it', () => {
    expect(worldPerMm('fixed', 'printed', scale, pixel, 3)).toBeCloseTo(0.5, 12);
    expect(worldPerMm('printed', 'fixed', scale, pixel, 3)).toBeCloseTo(PX_PER_MM * pixel, 12);
    expect(worldPerMm('printed', 'printedMin', scale, pixel, 3)).toBeCloseTo((MIN_ELEMENT_PX * pixel) / 3, 12);
    expect(worldPerMm('fixed', 'item', scale, pixel, 3)).toBeCloseTo(PX_PER_MM * pixel, 12);
  });
  it('scales a line’s pattern by its linetype factor, and keeps the 8 px floor for the scaled pattern (D55)', () => {
    expect(worldPerMm('printed', 'item', scale, pixel, 3, 0.2)).toBeCloseTo(0.1, 12);
    expect(worldPerMm('fixed', 'item', scale, pixel, 3, 2)).toBeCloseTo(2 * PX_PER_MM * pixel, 12);
    // Zoomed in, the scaled 3 mm element is 0.3 m = 30 px: as printed, scaled.
    expect(worldPerMm('printedMin', 'item', scale, 0.01, 3, 0.2)).toBeCloseTo(0.1, 12);
    // Zoomed out, the floor is the same whatever the factor: the smallest element drawn stays 8 px.
    expect(worldPerMm('printedMin', 'item', scale, pixel, 3, 0.2)).toBeCloseTo((MIN_ELEMENT_PX * pixel) / 3, 12);
  });
});

describe('line weights (D55)', () => {
  it('draws a weight as printed at the drawing’s scale: 0.5 mm at 1:500 is 0.25 m, 25 px at 1 cm a pixel', () => {
    expect(lineWidthPx('printed', 0.5, 500, 0.01, 1)).toBeCloseTo(25, 9);
    // Zoomed out, it never goes under the thinnest line.
    expect(lineWidthPx('printed', 0.5, 500, 1, 1)).toBe(1);
  });
  it('draws a weight fixed on screen at 96 dpi, whatever the zoom', () => {
    expect(lineWidthPx('fixed', 0.5, 500, 0.01, 1)).toBeCloseTo(0.5 * PX_PER_MM, 9);
    expect(lineWidthPx('fixed', 0.5, 500, 10, 1)).toBeCloseTo(0.5 * PX_PER_MM, 9);
    expect(lineWidthPx('fixed', 0.05, 500, 10, 1)).toBe(1);
  });
  it('draws every line as thin as the renderer’s when weights are off', () => {
    expect(lineWidthPx('off', MAX_LINE_WEIGHT_MM, 500, 0.001, 1.5)).toBe(1.5);
  });
});
