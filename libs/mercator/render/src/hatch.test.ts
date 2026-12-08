import { describe, expect, it } from 'vitest';
import { dashedFamily, decodeFill, fillByte } from './hatch';

const SQUARE = [[0, 0, 10, 0, 10, 10, 0, 10]];

describe('fillByte (a hatch vertex’s fourth byte)', () => {
  it('is 0 for a world-size fill with the default look', () => {
    expect(fillByte(undefined, undefined)).toBe(0);
    expect(decodeFill(0)).toEqual({ mode: 0, alpha: 0 });
  });

  it('carries the display mode of a print-size fill in two bits', () => {
    expect(decodeFill(fillByte('printed', undefined)).mode).toBe(1);
    expect(decodeFill(fillByte('fixed', undefined)).mode).toBe(2);
    expect(decodeFill(fillByte('printedMin', undefined)).mode).toBe(3);
  });

  it('carries an explicit opacity in six bits, never 0 (which means the default)', () => {
    const { alpha } = decodeFill(fillByte(undefined, 0.25));
    expect(alpha).toBeGreaterThan(0);
    expect(alpha / 63).toBeCloseTo(0.25, 1);
    expect(decodeFill(fillByte(undefined, 1)).alpha).toBe(63);
    expect(decodeFill(fillByte(undefined, 0.001)).alpha).toBe(1);
    const both = decodeFill(fillByte('fixed', 0.5));
    expect(both.mode).toBe(2);
    expect(both.alpha / 63).toBeCloseTo(0.5, 1);
  });
});

describe('dashedFamily (a pattern line family with dashes, clipped to the boundary)', () => {
  const family = (offset: [number, number], dashes: number[], base: [number, number] = [0, 1]) => ({ angle: 0, base, offset, dashes });

  it('draws every dash of every line the family puts across the boundary', () => {
    const segments = dashedFamily(SQUARE, family([0, 2], [1, -1]), 0.1, 1000)!;
    // Lines at y = 1, 3, 5, 7, 9; five dashes of 1 in each 10 long.
    expect(segments).toHaveLength(25);
    const first = segments.filter((s) => s.a[1] === 1).map((s) => [s.a[0], s.b[0]]);
    expect(first).toEqual([[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]);
  });

  it('shifts the dashes of each line by the offset along the line, from the base point', () => {
    const segments = dashedFamily(SQUARE, family([0.5, 2], [1, -1]), 0.1, 1000)!;
    const second = segments.filter((s) => s.a[1] === 3).map((s) => [s.a[0], s.b[0]]);
    expect(second).toEqual([[0.5, 1.5], [2.5, 3.5], [4.5, 5.5], [6.5, 7.5], [8.5, 9.5]]);
  });

  it('clips a dash at the boundary, and a line to the inside of a triangle', () => {
    const triangle = [[0, 0, 10, 0, 0, 10]];
    const segments = dashedFamily(triangle, family([0, 5], [4, -2], [0, 5]), 0.1, 1000)!;
    // The line y = 5 runs from x = 0 to 5: a dash [0, 4], a gap, then [6, ...] is outside.
    expect(segments.filter((s) => s.a[1] === 5).map((s) => [s.a[0], s.b[0]])).toEqual([[0, 4]]);
    expect(segments.every((s) => s.b[0] <= 10 - s.b[1] + 1e-9)).toBe(true);
  });

  it('leaves a hole out (even-odd across the loops)', () => {
    const withHole = [SQUARE[0], [4, 4, 6, 4, 6, 6, 4, 6]];
    const segments = dashedFamily(withHole, family([0, 2], [20, -1]), 0.1, 1000)!;
    // The line y = 5 crosses the hole from x = 4 to 6.
    expect(segments.filter((s) => s.a[1] === 5).map((s) => [s.a[0], s.b[0]])).toEqual([[0, 4], [6, 10]]);
  });

  it('draws a dot (0) as a short piece of the given length', () => {
    const segments = dashedFamily(SQUARE, family([0, 4], [0, -2.5]), 0.2, 1000)!;
    const line = segments.filter((s) => s.a[1] === 1);
    expect(line.map((s) => s.a[0])).toEqual([0, 2.5, 5, 7.5]);
    expect(line.every((s) => Math.abs(s.b[0] - s.a[0] - 0.2) < 1e-12)).toBe(true);
  });

  it('draws a family without dashes as whole lines', () => {
    const segments = dashedFamily(SQUARE, family([0, 5], []), 0.1, 1000)!;
    expect(segments).toHaveLength(2);
    expect([segments[0].a[0], segments[0].b[0]]).toEqual([0, 10]);
  });

  it('gives up (null: the shader draws the lines plain) past the segment cap or on lines that never advance', () => {
    expect(dashedFamily(SQUARE, family([0, 0.01], [0.01, -0.01]), 0.1, 1000)).toBeNull();
    expect(dashedFamily(SQUARE, family([0, 0], [1, -1]), 0.1, 1000)).toBeNull();
  });
});
