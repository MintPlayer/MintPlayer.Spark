import type { Entity, PolylineVertex } from '@mintplayer/mercator-core';
import { arcSteps } from './renderer';
import { percentiles, withHatches } from './bench';
import { signedDistance } from './glyph-atlas';
import { triangulateHatch } from './hatch';
import { LinetypeTable } from './linetypes';
import { ARC_FLOATS, buildScene, GLYPH_FLOATS, SEGMENT_FLOATS, TILE_SIZE } from './scene';
import { layoutText, type GlyphSource } from './text';

/** Every glyph half a text height wide, cells in the order asked. */
const glyphs: GlyphSource & { asked: string[] } = {
  asked: [],
  glyph(char: string) {
    if (!this.asked.includes(char)) this.asked.push(char);
    return { index: this.asked.indexOf(char), advance: 0.5 };
  },
};

const X = 152_345.678;
const Y = 171_234.567;

describe('buildScene', () => {
  it('stores Lambert coordinates as Float32 offsets from a Float64 tile origin, exact to a tenth of a millimetre', () => {
    const scene = buildScene([{ type: 'line', layer: '0', a: [X, Y], b: [X + 3.001, Y + 0.002] }], { glyphs });
    expect(scene.tiles).toHaveLength(1);
    const tile = scene.tiles[0];
    expect(tile.ox).toBe(Math.floor(X / TILE_SIZE) * TILE_SIZE);
    expect(tile.oy).toBe(Math.floor(Y / TILE_SIZE) * TILE_SIZE);
    const s = tile.segments;
    expect(s).toBeInstanceOf(Float32Array);
    expect(s).toHaveLength(SEGMENT_FLOATS);
    expect(Math.abs(tile.ox + s[0] - X)).toBeLessThan(1e-4);
    expect(Math.abs(tile.oy + s[1] - Y)).toBeLessThan(1e-4);
    expect(Math.abs(tile.ox + s[2] - (X + 3.001))).toBeLessThan(1e-4);
    expect(Math.abs(tile.oy + s[3] - (Y + 0.002))).toBeLessThan(1e-4);
    // The approach D10 rejects: the same coordinate as an absolute Float32 is off by millimetres.
    expect(Math.abs(Math.fround(X) - X)).toBeGreaterThan(1e-3);
  });

  it('puts an entity in the tile of its first point and grows that tile over everything it draws', () => {
    const scene = buildScene(
      [
        { type: 'line', layer: '0', a: [X, Y], b: [X + 2000, Y] },
        { type: 'point', layer: 'PUNTEN', at: [X + 2000, Y] },
      ],
      { glyphs },
    );
    expect(scene.tiles).toHaveLength(2);
    const first = scene.tiles.find((t) => t.segments.length)!;
    expect(first.bounds[2]).toBeCloseTo(X + 2000, 6);
    expect(scene.bounds[0]).toBeCloseTo(X, 6);
    expect(scene.stats).toMatchObject({ entities: 2, tiles: 2, segments: 1, points: 1 });
  });

  it('carries the distance along a polyline across its segments and arcs, so dashes run on through the vertices', () => {
    const vertices: PolylineVertex[] = [
      [X, Y, 0],
      [X + 10, Y, Math.tan(Math.PI / 8)],
      [X + 15, Y + 5, 0],
      [X + 15, Y + 20, 0],
    ];
    const tile = buildScene([{ type: 'polyline', layer: '0', vertices, linetype: 'ISO02W100' }], { glyphs }).tiles[0];
    expect(tile.segments.length / SEGMENT_FLOATS).toBe(2);
    expect(tile.arcs.length / ARC_FLOATS).toBe(1);
    // The quarter arc of radius 5 adds 5π/2 to the 10 m before it.
    expect(tile.arcs[5]).toBeCloseTo(10, 4);
    expect(tile.segments[SEGMENT_FLOATS + 4]).toBeCloseTo(10 + (5 * Math.PI) / 2, 3);
    expect(tile.segmentBytes[3]).toBe(new LinetypeTable().index('ISO02W100'));
    expect(tile.segmentBytes[3]).toBeGreaterThan(0);
  });

  it('stores a clockwise bulge as a negative sweep from its far end', () => {
    const vertices: PolylineVertex[] = [
      [X, Y, -1],
      [X + 2, Y, 0],
    ];
    const tile = buildScene([{ type: 'polyline', layer: '0', vertices }], { glyphs }).tiles[0];
    expect(tile.arcs[4]).toBeCloseTo(-Math.PI, 6);
    expect(tile.arcs[2]).toBeCloseTo(1, 6);
  });

  it('sorts a tile’s arcs into radius classes, so a large bulge does not set the steps of every small circle', () => {
    const circle = (radius: number): Entity => ({ type: 'circle', layer: '0', center: [X, Y], radius });
    const tile = buildScene([circle(500), circle(3), circle(0.2), circle(3.5)], { glyphs }).tiles[0];
    expect(Array.from({ length: 4 }, (_, i) => tile.arcs[i * ARC_FLOATS + 2])).toEqual([Math.fround(0.2), 3, 3.5, 500]);
    expect(tile.arcClasses).toEqual([
      { start: 0, count: 1, maxRadius: Math.fround(0.2) },
      { start: 1, count: 2, maxRadius: 3.5 },
      { start: 3, count: 1, maxRadius: 500 },
    ]);
  });

  it('draws a circle as a full sweep and bounds it by its radius', () => {
    const tile = buildScene([{ type: 'circle', layer: '0', center: [X, Y], radius: 3 }], { glyphs }).tiles[0];
    expect(tile.arcs[4]).toBeCloseTo(2 * Math.PI, 6);
    expect(tile.bounds[0]).toBeCloseTo(X - 3, 6);
    expect(tile.bounds[3]).toBeCloseTo(Y + 3, 6);
  });

  it('places one glyph per visible character and records the tallest text', () => {
    const scene = buildScene([{ type: 'text', layer: 'TEKST', at: [X, Y], value: 'P 12', height: 0.5, rotation: Math.PI / 2 }], { glyphs });
    const tile = scene.tiles[0];
    expect(tile.glyphs.length / GLYPH_FLOATS).toBe(3);
    expect(tile.maxTextHeight).toBe(0.5);
    // Rotated a quarter turn, the line of text runs up: the third glyph sits 3 advances (0.75 m) above the first.
    const third = 2 * GLYPH_FLOATS;
    expect(tile.glyphs[third] + tile.ox).toBeCloseTo(X, 3);
    expect(tile.glyphs[third + 1] + tile.oy).toBeCloseTo(Y + 0.75, 3);
  });

  it('triangulates a hatch with islands into exactly its area', () => {
    const square = (x: number, y: number, size: number): PolylineVertex[] => [
      [x, y, 0],
      [x + size, y, 0],
      [x + size, y + size, 0],
      [x, y + size, 0],
    ];
    const hatch: Entity = { type: 'hatch', layer: 'ARCERING', pattern: 'ANSI31', loops: [square(X, Y, 100), square(X + 10, Y + 10, 20), square(X + 50, Y + 50, 10)] };
    const tile = buildScene([hatch], { glyphs }).tiles[0];
    expect(area(tile.hatchVertices, 4, tile.hatchIndices)).toBeCloseTo(10000 - 400 - 100, 2);
    expect(tile.hatchSpacing[0]).toBeGreaterThan(0);
  });
});

describe('triangulateHatch', () => {
  it('triangulates a 10,000-vertex boundary with a hundred islands quickly', () => {
    const n = 10_000;
    const outer: PolylineVertex[] = [];
    for (let i = 0; i < n; i++) {
      const angle = (2 * Math.PI * i) / n;
      const r = 400 + 20 * Math.sin(angle * 37);
      outer.push([X + r * Math.cos(angle), Y + r * Math.sin(angle), 0]);
    }
    const islands: PolylineVertex[][] = [];
    for (let i = 0; i < 100; i++) {
      const cx = X - 250 + (i % 10) * 50;
      const cy = Y - 250 + Math.floor(i / 10) * 50;
      islands.push([
        [cx, cy, 0],
        [cx + 10, cy, 0],
        [cx + 10, cy + 10, 0],
        [cx, cy + 10, 0],
      ]);
    }
    const started = performance.now();
    const { coords, triangles } = triangulateHatch([outer, ...islands], [X, Y]);
    const ms = performance.now() - started;
    expect(coords.length / 2).toBe(n + 400);
    // The triangles cover the boundary's area less the islands' (earcut drops vertices that add no area).
    let boundary = 0;
    for (let i = 0; i < n; i++) {
      const [a, b] = [outer[i], outer[(i + 1) % n]];
      boundary += ((a[0] - X) * (b[1] - Y) - (b[0] - X) * (a[1] - Y)) / 2;
    }
    const covered = area(Float32Array.from(coords), 2, Uint32Array.from(triangles));
    expect(Math.abs(covered - (boundary - 100 * 100)) / boundary).toBeLessThan(1e-6);
    expect(ms).toBeLessThan(1000);
  });

  it('turns bulges into chords within the tolerance', () => {
    // A circle from two half-circle bulges, radius 10.
    const loop: PolylineVertex[] = [
      [X - 10, Y, 1],
      [X + 10, Y, 1],
    ];
    const { coords, triangles } = triangulateHatch([loop], [X, Y], 0.001);
    const indices = Uint32Array.from(triangles);
    const a = area(Float32Array.from(coords), 2, indices);
    // The inscribed polygon falls short of πr² by less than its perimeter times the tolerance.
    expect(a).toBeLessThan(Math.PI * 100);
    expect(Math.PI * 100 - a).toBeLessThan(2 * Math.PI * 10 * 0.001);
  });
});

describe('layoutText', () => {
  it('aligns the line left, centre or right on the insertion point', () => {
    const text = { value: 'AB', height: 2 };
    expect(layoutText(text, glyphs).map((g) => g.dx)).toEqual([0, 1]);
    expect(layoutText({ ...text, align: 'center' }, glyphs).map((g) => g.dx)).toEqual([-1, 0]);
    expect(layoutText({ ...text, align: 'right' }, glyphs).map((g) => g.dx)).toEqual([-2, -1]);
    expect(layoutText({ ...text, align: 'middle' }, glyphs)[0]).toMatchObject({ dx: -1, dy: -1 });
    expect(layoutText({ ...text, baseline: 'top' }, glyphs)[0].dy).toBe(-2);
    expect(layoutText({ ...text, widthFactor: 2 }, glyphs).map((g) => g.dx)).toEqual([0, 2]);
  });
});

describe('signedDistance', () => {
  it('is 128 on the edge, saturates inside and falls to 0 outside', () => {
    const size = 32;
    const rgba = new Uint8Array(size * size * 4);
    for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) rgba[(y * size + x) * 4 + 3] = 255;
    const sdf = signedDistance(rgba, size, size, 4);
    expect(sdf[16 * size + 16]).toBe(255);
    expect(sdf[0]).toBe(0);
    // The pixel just inside the edge and the one just outside straddle 128.
    expect(sdf[16 * size + 8]).toBeGreaterThan(128);
    expect(sdf[16 * size + 7]).toBeLessThanOrEqual(128);
    expect(sdf[16 * size + 6]).toBeLessThan(sdf[16 * size + 7]);
  });
});

describe('arcSteps', () => {
  it('keeps the chords within two pixels of the circle', () => {
    expect(arcSteps(1)).toBe(6);
    for (const r of [10, 100, 1000, 10000]) {
      const steps = arcSteps(r);
      const sagitta = r * (1 - Math.cos(Math.PI / steps));
      expect(steps === 512 || sagitta <= 2).toBe(true);
    }
    expect(arcSteps(1e9)).toBe(512);
  });
});

describe('bench helpers', () => {
  it('takes percentiles', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentiles(values)).toEqual({ p50: 51, p95: 96, max: 100 });
  });

  it('hatches every nth closed polyline', () => {
    const closed = (i: number): Entity => ({ type: 'polyline', layer: 'P', closed: true, vertices: [[i, 0, 0], [i + 1, 0, 0], [i, 1, 0]] });
    const entities = Array.from({ length: 20 }, (_, i) => closed(i));
    expect(withHatches(entities, 10).filter((e) => e.type === 'hatch')).toHaveLength(2);
  });
});

function area(vertices: Float32Array, stride: number, indices: Uint32Array): number {
  let total = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * stride, indices[i + 1] * stride, indices[i + 2] * stride];
    total += Math.abs((vertices[b] - vertices[a]) * (vertices[c + 1] - vertices[a + 1]) - (vertices[c] - vertices[a]) * (vertices[b + 1] - vertices[a + 1])) / 2;
  }
  return total;
}
