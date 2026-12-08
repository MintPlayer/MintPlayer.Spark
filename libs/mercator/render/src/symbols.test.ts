import { describe, expect, it } from 'vitest';
import {
  CSS_PX_PER_MM,
  MIN_SYMBOL_PX,
  packSymbolGeometry,
  packSymbolInstances,
  resolveSymbolDisplay,
  SYMBOL_INSTANCE_BYTES,
  symbolAngle,
  symbolExtent,
  symbolWorldPerMm,
  type SymbolGeometry,
  type SymbolInstance,
} from './symbols';
import { NO_LAYER } from './layers';

// A manhole: a 2 mm circle's square and a cross, around its hotspot at 0, 0.
const SQUARE: SymbolGeometry = {
  lines: [-1, -1, 1, -1, 1, -1, 1, 1, 1, 1, -1, 1, -1, 1, -1, -1],
  triangles: [0, 0, 1, 0, 0, 1],
};

const instance = (patch: Partial<SymbolInstance> = {}): SymbolInstance => ({
  x: 150_000,
  y: 200_000,
  rotation: 0,
  scale: 1,
  rgb: [10, 20, 30],
  layer: 3,
  selected: false,
  ...patch,
});

describe('a symbol\'s size per display mode (styles PRD D4, D30, D31)', () => {
  const view = { drawingScale: 500, devicePixelRatio: 1 };

  it('is as large as the farthest vertex from the hotspot, in millimetres', () => {
    expect(symbolExtent(SQUARE)).toBeCloseTo(Math.SQRT2, 12);
    expect(symbolExtent({ lines: [], triangles: [] })).toBe(0);
  });

  it('as printed, is millimetres × the drawing\'s scale ÷ 1000 in the world, at any zoom', () => {
    // 2 mm on paper at 1:500 is 1 m.
    expect(symbolWorldPerMm('printed', 1.5, { ...view, pixel: 0.01 })).toBe(0.5);
    expect(symbolWorldPerMm('printed', 1.5, { ...view, pixel: 50 })).toBe(0.5);
    expect(symbolWorldPerMm('printed', 1.5, { ...view, drawingScale: 1000, pixel: 1 })).toBe(1);
  });

  it('fixed is millimetres at 96 dpi on screen, a pixel at the zoom\'s pixel', () => {
    expect(CSS_PX_PER_MM).toBeCloseTo(3.7795275591, 9);
    // 1 mm = 3.78 px: at 0.1 m a pixel, 0.378 m.
    expect(symbolWorldPerMm('fixed', 1.5, { ...view, pixel: 0.1 })).toBeCloseTo(0.37795275591, 9);
    // The device pixel ratio counts: a device pixel of a 2x screen is half a CSS pixel.
    expect(symbolWorldPerMm('fixed', 1.5, { ...view, devicePixelRatio: 2, pixel: 0.1 })).toBeCloseTo(0.7559055118, 9);
    // Whatever the drawing's scale.
    expect(symbolWorldPerMm('fixed', 1.5, { ...view, drawingScale: 5000, pixel: 0.1 })).toBeCloseTo(0.37795275591, 9);
  });

  it('as printed but at least 8 px: printed while it is larger, then 8 px across', () => {
    const extent = 1.5;
    // Zoomed in: its printed size (0.5 m per mm, 3 m across) is far over 8 pixels at 0.01 m a pixel.
    expect(symbolWorldPerMm('printedMin', extent, { ...view, pixel: 0.01 })).toBe(0.5);
    // Zoomed out to 5 m a pixel: 3 m is 0.6 px, so it holds 8 CSS pixels across: 8 × 5 m over 3 mm.
    const held = symbolWorldPerMm('printedMin', extent, { ...view, pixel: 5 });
    expect(held).toBeCloseTo((MIN_SYMBOL_PX * 5) / (2 * extent), 12);
    expect(held).toBeGreaterThan(0.5);
    // On a 2x screen, 8 CSS pixels are 16 device pixels.
    const sharp = symbolWorldPerMm('printedMin', extent, { ...view, devicePixelRatio: 2, pixel: 5 });
    expect(sharp).toBeCloseTo((MIN_SYMBOL_PX * 2 * 5) / (2 * extent), 12);
  });

  it('draws nothing for a symbol with no extent', () => {
    expect(symbolWorldPerMm('printedMin', 0, { ...view, pixel: 5 })).toBe(0.5);
  });

  it('lets the view-wide override beat the item\'s own mode, except "as each item says"', () => {
    expect(resolveSymbolDisplay('fixed', 'item')).toBe('fixed');
    expect(resolveSymbolDisplay('fixed', 'printed')).toBe('printed');
    expect(resolveSymbolDisplay('printed', 'printedMin')).toBe('printedMin');
    expect(resolveSymbolDisplay('printedMin', 'fixed')).toBe('fixed');
  });
});

describe('a symbol\'s angle in the world (flags of the Pythagoras symbol)', () => {
  it('follows its insert when rotatable', () => {
    expect(symbolAngle({ rotatable: true, north: false }, 0.7, 1.2)).toBe(0.7);
  });

  it('is upright on screen when not rotatable: it turns against the view', () => {
    // A view turned by θ shows the world's angle φ at φ - θ: upright (0) needs φ = θ.
    expect(symbolAngle({ rotatable: false, north: false }, 0.7, 1.2)).toBe(1.2);
    expect(symbolAngle({ rotatable: false, north: false }, 0.7, 0)).toBe(0);
  });

  it('points to the world\'s north when "always north", whatever the insert and the view', () => {
    expect(symbolAngle({ rotatable: true, north: true }, 0.7, 1.2)).toBe(0);
    expect(symbolAngle({ rotatable: false, north: true }, 0.7, 1.2)).toBe(0);
  });
});

describe('the symbol\'s geometry on the GPU', () => {
  it('lays out the fills first, a vertex per corner, then the lines as two triangles each', () => {
    const packed = packSymbolGeometry(SQUARE);
    expect(packed.fillVertices).toBe(3);
    expect(packed.lineVertices).toBe(4 * 6);
    // Five floats a vertex: a segment's two ends and which corner of its quad (0–3), or 4 for a fill's corner.
    expect(packed.vertices.length).toBe((3 + 24) * 5);
    expect(Array.from(packed.vertices.slice(0, 5))).toEqual([0, 0, 0, 0, 4]);
    expect(Array.from(packed.vertices.slice(5, 10))).toEqual([1, 0, 0, 0, 4]);
    expect(Array.from(packed.vertices.slice(10, 15))).toEqual([0, 1, 0, 0, 4]);
    // The first segment's six vertices cover its quad's four corners: both ends, both sides.
    const kinds = [];
    for (let i = 0; i < 6; i++) kinds.push(packed.vertices[(3 + i) * 5 + 4]);
    expect(new Set(kinds)).toEqual(new Set([0, 1, 2, 3]));
    expect(Array.from(packed.vertices.slice(15, 19))).toEqual([-1, -1, 1, -1]);
  });

  it('is empty for an empty symbol', () => {
    const packed = packSymbolGeometry({ lines: [], triangles: [] });
    expect(packed.vertices.length).toBe(0);
    expect(packed.fillVertices + packed.lineVertices).toBe(0);
  });
});

describe('the instance buffer (styles PRD D31)', () => {
  it('holds 28 bytes an instance, so 100,000 are 2.8 MB', () => {
    expect(SYMBOL_INSTANCE_BYTES).toBe(28);
    const packed = packSymbolInstances([instance(), instance()]);
    expect(packed.count).toBe(2);
    expect(packed.data.byteLength).toBe(56);
  });

  it('keeps the position as Float32 from a Float64 origin, so a Lambert magnitude loses nothing', () => {
    const packed = packSymbolInstances([instance({ x: 150_000.123456, y: 200_000.654321 }), instance({ x: 150_100, y: 199_900 })]);
    expect(packed.origin).toEqual([150_000.123456, 200_000.654321]);
    const floats = new Float32Array(packed.data, 0, 7);
    expect(floats[0]).toBe(0);
    expect(floats[1]).toBe(0);
    const second = new Float32Array(packed.data, 28, 7);
    expect(second[0]).toBeCloseTo(99.876544, 3);
    expect(second[1]).toBeCloseTo(-100.654321, 3);
  });

  it('packs rotation and scale, then the colour, the layers and the selection as the vector passes read them', () => {
    const packed = packSymbolInstances([instance({ rotation: 1.5, scale: 2, selected: true })]);
    const floats = new Float32Array(packed.data, 0, 4);
    expect(floats[2]).toBeCloseTo(1.5, 6);
    expect(floats[3]).toBe(2);
    const bytes = new Uint8Array(packed.data);
    // Colour, alpha 255.
    expect(Array.from(bytes.slice(16, 20))).toEqual([10, 20, 30, 255]);
    // The layer's index in two bytes with ByLayer in the high bit of the second, then no top-level layer.
    expect(Array.from(bytes.slice(20, 24))).toEqual([3, 0x80, NO_LAYER & 0xff, NO_LAYER >> 8]);
    // The selection state.
    expect(bytes[24]).toBe(1);
  });

  it('gives an instance with no layer, or one that sets its own colour, the flags the shader expects', () => {
    const none = new Uint8Array(packSymbolInstances([instance({ layer: -1, byLayer: false })]).data);
    expect(Array.from(none.slice(20, 24))).toEqual([NO_LAYER & 0xff, NO_LAYER >> 8, NO_LAYER & 0xff, NO_LAYER >> 8]);
    const own = new Uint8Array(packSymbolInstances([instance({ byLayer: false })]).data);
    expect(Array.from(own.slice(20, 24))).toEqual([3, 0, NO_LAYER & 0xff, NO_LAYER >> 8]);
    expect(own[24]).toBe(0);
  });

  it('packs nothing for no instances', () => {
    const packed = packSymbolInstances([]);
    expect(packed.count).toBe(0);
    expect(packed.data.byteLength).toBe(0);
  });
});
