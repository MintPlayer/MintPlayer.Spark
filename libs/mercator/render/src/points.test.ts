import { describe, expect, it } from 'vitest';
import { POINT_SIZE_REM, pointSizeInPixels, pointSymbolOf } from './points';
import { rasterMargin } from './raster-drawer';

describe('point symbols (D16, Q24)', () => {
  it('reads AutoCAD’s $PDMODE: a figure, in a circle, a square, both or neither', () => {
    expect(pointSymbolOf(0)).toEqual({ figure: 0, circle: false, square: false });
    expect(pointSymbolOf(1)).toEqual({ figure: 1, circle: false, square: false });
    expect(pointSymbolOf(35)).toEqual({ figure: 3, circle: true, square: false });
    expect(pointSymbolOf(66)).toEqual({ figure: 2, circle: false, square: true });
    expect(pointSymbolOf(100)).toEqual({ figure: 4, circle: true, square: true });
  });

  it('draws a dot for a mode AutoCAD does not know', () => {
    for (const mode of [5, 31, 37, 128, -1]) expect(pointSymbolOf(mode)).toEqual({ figure: 0, circle: false, square: false });
  });

  it('is 0.25rem on screen, in device pixels, whatever the scale', () => {
    expect(POINT_SIZE_REM).toBe(0.25);
    expect(pointSizeInPixels(16, 1)).toBe(4);
    expect(pointSizeInPixels(16, 2)).toBe(8);
    expect(pointSizeInPixels(20, 1.5, 0.5)).toBe(15);
  });

  it('gives a raster the margin of a 0.25rem point at one device pixel per CSS pixel', () => {
    // Half the symbol and a pixel of anti-aliasing: the rasters are drawn once, for every screen (PRD §5.16).
    expect(rasterMargin()).toBe(3);
  });
});
