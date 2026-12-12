import { describe, expect, it } from 'vitest';
import { pasteOffset } from './index';

// D10, PRD §4.6: about 20 pixels, as 1, 2 or 5 times a power of ten.
describe('pasteOffset', () => {
  it.each([
    [1, 20], // 20 px of 1 unit
    [0.5, 10],
    [0.1, 2],
    [0.03, 0.5], // 0.6 is nearer 0.5 than 1
    [0.01, 0.2],
    [0.0001, 0.002],
    [0.9, 20], // 18 is nearer 20 than 10 or 5 x 10
    [0.4, 10], // 8 is nearer 10 than 5
    [4, 100], // 80 is nearer 100 than 50
    [250, 5000],
  ])('a pixel of %f units steps %f', (pixel, expected) => {
    expect(pasteOffset(pixel)).toBe(expected);
  });

  it('is always 1, 2 or 5 times a power of ten', () => {
    for (let pixel = 0.0007; pixel < 5000; pixel *= 1.37) {
      const mantissa = pasteOffset(pixel) / 10 ** Math.floor(Math.log10(pasteOffset(pixel)));
      expect([1, 2, 5]).toContain(Number(mantissa.toPrecision(6)));
    }
  });

  it('gives 1 for a size that is not a positive number', () => {
    for (const bad of [0, -3, NaN, Infinity]) expect(pasteOffset(bad)).toBe(1);
  });
});
