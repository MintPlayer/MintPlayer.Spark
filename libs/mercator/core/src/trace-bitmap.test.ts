import { describe, expect, it } from 'vitest';
import { traceBitmap, type TraceBitmapInput, type TraceRing, type TracedPolygon } from './trace-bitmap';

/** An image from rows of text: '#' is black, anything else white. */
function image(rows: string[]): TraceBitmapInput {
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  rows.forEach((row, r) => {
    for (let c = 0; c < width; c++) {
      const v = row[c] === '#' ? 0 : 255;
      data.set([v, v, v, 255], (r * width + c) * 4);
    }
  });
  return { width, height, data };
}

const signedArea = (ring: TraceRing) => {
  let s = 0;
  for (let k = 0; k < ring.length; k++) {
    const [x1, y1] = ring[k];
    const [x2, y2] = ring[(k + 1) % ring.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
};
/** Even-odd area: outers add, holes subtract. */
const totalArea = (polys: TracedPolygon[]) =>
  polys.reduce((a, p) => a + signedArea(p.outer) + p.holes.reduce((b, h) => b + signedArea(h), 0), 0);

describe('traceBitmap', () => {
  it('traces a single dark square as one counter-clockwise ring of four corners', () => {
    const polys = traceBitmap(image(['....', '.##.', '.##.', '....']));
    expect(polys).toHaveLength(1);
    expect(polys[0].holes).toHaveLength(0);
    expect(polys[0].outer).toHaveLength(4);
    expect(signedArea(polys[0].outer)).toBe(4);
    const xs = polys[0].outer.map((p) => p[0]);
    const ys = polys[0].outer.map((p) => p[1]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([1, 3, 1, 3]);
  });

  it('puts the image top at the top (y up) and honours pixel size and origin', () => {
    // One dark pixel in the top-left of a 2 x 2 image.
    const [p] = traceBitmap(image(['#.', '..']), { pixelSize: 0.5, origin: [10, 20] });
    const xs = p.outer.map((q) => q[0]);
    const ys = p.outer.map((q) => q[1]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([10, 10.5]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([20.5, 21]);
  });

  it('with y down, the origin is the top-left corner and outers keep a positive area', () => {
    const [p] = traceBitmap(image(['#.', '..']), { yUp: false, origin: [0, 0] });
    const ys = p.outer.map((q) => q[1]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, 1]);
    expect(signedArea(p.outer)).toBe(1);
  });

  it('traces a ring as an outer counter-clockwise and a hole clockwise', () => {
    const polys = traceBitmap(image(['#####', '#...#', '#...#', '#...#', '#####']));
    expect(polys).toHaveLength(1);
    expect(polys[0].holes).toHaveLength(1);
    expect(signedArea(polys[0].outer)).toBe(25);
    expect(signedArea(polys[0].holes[0])).toBe(-9);
    expect(totalArea(polys)).toBe(16);
  });

  it('makes an island inside a hole a new outer polygon, at any depth', () => {
    const polys = traceBitmap(
      image([
        '#########',
        '#.......#',
        '#.#####.#',
        '#.#...#.#',
        '#.#.#.#.#',
        '#.#...#.#',
        '#.#####.#',
        '#.......#',
        '#########',
      ]),
    );
    // frame, ring, dot: three outers; the first two have one hole each.
    expect(polys).toHaveLength(3);
    expect(polys.map((p) => p.holes.length).sort()).toEqual([0, 1, 1]);
    const dot = polys.find((p) => p.holes.length === 0)!;
    expect(signedArea(dot.outer)).toBe(1);
    expect(totalArea(polys)).toBe(81 - 49 + 25 - 9 + 1);
  });

  it('keeps two diagonal touching pixels as two separate rings that share only the corner', () => {
    // The saddle rule: dark is 4-connected, so the corner touch does not join them.
    const polys = traceBitmap(image(['#.', '.#']));
    expect(polys).toHaveLength(2);
    for (const p of polys) {
      expect(p.outer).toHaveLength(4);
      expect(signedArea(p.outer)).toBe(1);
    }
    const other = traceBitmap(image(['.#', '#.']));
    expect(other).toHaveLength(2);
  });

  it('keeps a saddle inside a larger shape from crossing', () => {
    // Light pixels touching at a corner inside dark: light is 8-connected, so it is one hole whose ring touches
    // itself at that corner (a pinch), without crossing.
    const polys = traceBitmap(image(['####', '#.##', '##.#', '####']));
    expect(polys).toHaveLength(1);
    expect(polys[0].holes).toHaveLength(1);
    expect(polys[0].holes[0]).toHaveLength(8);
    expect(totalArea(polys)).toBe(14);
  });

  it('applies the threshold on Rec. 709 luminance and treats transparency as light', () => {
    const data = new Uint8ClampedArray([
      100, 100, 100, 255, // dark at 128, light at 100
      200, 200, 200, 255, // light
      0, 0, 0, 0, // transparent black: light
      255, 0, 0, 255, // red: luminance 54
    ]);
    const img = { width: 4, height: 1, data };
    expect(totalArea(traceBitmap(img, { threshold: 128 }))).toBe(2);
    expect(totalArea(traceBitmap(img, { threshold: 60 }))).toBe(1);
    expect(totalArea(traceBitmap(img, { threshold: 255 }))).toBe(3);
  });

  it('inverts to trace the light pixels', () => {
    const img = image(['##..', '##..']);
    expect(totalArea(traceBitmap(img, { invert: true }))).toBe(4);
    const [p] = traceBitmap(img, { invert: true });
    expect(Math.min(...p.outer.map((q) => q[0]))).toBe(2);
  });

  it('without simplification, the area is the pixel count times the pixel size squared', () => {
    const rows: string[] = [];
    let seed = 7;
    let count = 0;
    for (let r = 0; r < 40; r++) {
      let row = '';
      for (let c = 0; c < 40; c++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const on = (seed >> 16) % 3 === 0;
        count += on ? 1 : 0;
        row += on ? '#' : '.';
      }
      rows.push(row);
    }
    const polys = traceBitmap(image(rows), { pixelSize: 0.25 });
    expect(totalArea(polys)).toBeCloseTo(count * 0.0625, 9);
    for (const p of polys) {
      expect(signedArea(p.outer)).toBeGreaterThan(0);
      for (const h of p.holes) expect(signedArea(h)).toBeLessThan(0);
    }
  });

  it('simplifies a staircase diagonal to a few points within the tolerance', () => {
    const n = 30;
    const rows = Array.from({ length: n }, (_, r) => '#'.repeat(r + 1) + '.'.repeat(n - r - 1));
    const exact = traceBitmap(image(rows))[0].outer;
    const simple = traceBitmap(image(rows), { tolerance: 0.8 })[0].outer;
    expect(exact.length).toBeGreaterThan(50);
    expect(simple.length).toBeLessThanOrEqual(5);
    expect(signedArea(simple)).toBeGreaterThan(0);
    // Every exact corner lies within the tolerance of the simplified ring.
    for (const [x, y] of exact) {
      let best = Infinity;
      for (let k = 0; k < simple.length; k++) {
        const [ax, ay] = simple[k];
        const [bx, by] = simple[(k + 1) % simple.length];
        const dx = bx - ax;
        const dy = by - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
        best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
      }
      expect(best).toBeLessThanOrEqual(0.8 + 1e-9);
    }
  });

  it('despeckle drops single pixels, and small holes', () => {
    const img = image(['#.......', '...###..', '...#.#..', '...###..']);
    expect(traceBitmap(img)).toHaveLength(2);
    const polys = traceBitmap(img, { minArea: 2 });
    expect(polys).toHaveLength(1);
    expect(polys[0].holes).toHaveLength(0); // the 1-pixel hole is filled
    expect(signedArea(polys[0].outer)).toBe(9);
  });

  it('returns nothing for an empty or all-light image', () => {
    expect(traceBitmap(image(['....', '....']))).toEqual([]);
    expect(traceBitmap({ width: 0, height: 0, data: new Uint8Array(0) })).toEqual([]);
  });

  it('traces a 1000 x 1000 image with many shapes quickly', () => {
    const size = 1000;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    // Rings and dots on a 10-pixel pitch: about 10000 shapes, 10000 holes.
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const lr = r % 10;
        const lc = c % 10;
        const ring = lr >= 1 && lr <= 7 && lc >= 1 && lc <= 7 && !(lr >= 3 && lr <= 5 && lc >= 3 && lc <= 5);
        const dot = lr === 4 && lc === 4 && (r + c) % 20 === 8;
        if (ring || dot) data.set([0, 0, 0, 255], (r * size + c) * 4);
      }
    }
    const t0 = performance.now();
    const polys = traceBitmap({ width: size, height: size, data }, { tolerance: 0.5 });
    const ms = performance.now() - t0;
    expect(polys.length).toBeGreaterThan(10000);
    console.log(`traceBitmap 1000x1000, ${polys.length} polygons: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(5000);
  });
});
