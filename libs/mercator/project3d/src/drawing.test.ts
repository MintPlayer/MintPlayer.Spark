import { describe, expect, it } from 'vitest';
import { NONE, type Body, type Vec3 } from './body';
import { type RoundShape, type ViewShape, viewShapes } from './drawing';
import { type Feature, featuresOf } from './features';
import type { Facing } from './lines';
import { viewLines } from './lines';
import { seeded } from './test-judge';
import { FRONT, ISO, TOP, bodyOf, boxBody, facing, placedAt, tubeBody } from './test-scenes';

const arcs = (body: Body) => featuresOf(body).list.filter((f): f is Extract<Feature, { kind: 'arc' }> => f.kind === 'arc');
const rounds = (shapes: readonly ViewShape[], hidden = false) => shapes.filter((s): s is RoundShape => s.shape === 'arc' && s.hidden === hidden);

/** A prism over a ring that runs counter-clockwise and bulges everywhere. */
function prism(name: string, ring: readonly (readonly [number, number])[], z0: number, z1: number): Body {
  const triangles: Vec3[][] = [];
  ring.forEach(([x, y], i) => {
    const [p, q] = ring[(i + 1) % ring.length];
    triangles.push([[x, y, z0], [p, q, z0], [p, q, z1]], [[x, y, z0], [p, q, z1], [x, y, z1]]);
    if (i > 0 && i < ring.length - 1) triangles.push([[...ring[0], z1], [x, y, z1], [p, q, z1]], [[...ring[0], z0], [p, q, z0], [x, y, z0]]);
  });
  return bodyOf(name, triangles);
}
const round = (cx: number, cy: number, r: number, from: number, to: number, steps: number): [number, number][] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  });

/** Where a shape is at a part of its length. */
const placeOn = ({ cx, cy, mx, my, ratio, from, to }: RoundShape, t: number): [number, number] => {
  const a = from + t * (to - from);
  return [cx + mx * Math.cos(a) - my * ratio * Math.sin(a), cy + my * Math.cos(a) + mx * ratio * Math.sin(a)];
};

describe('the round edges of a body', () => {
  it.each([12, 16, 24, 32, 48, 96])('are four circles of a tube with %i sides', (sides) => {
    const found = arcs(tubeBody('pin', 5, 7, 1.5, 0.5, 0, 1.6, sides));
    expect(found.map(({ radius, whole }) => [+radius.toFixed(4), whole]).sort()).toEqual([[0.5, true], [0.5, true], [1.5, true], [1.5, true]]);
    for (const { center } of found) expect(Math.hypot(center[0] - 5, center[1] - 7)).toBeLessThan(0.0001);
  });

  it('are found on small holes far from the origin, where positions are rounded', () => {
    const random = seeded(8);
    for (let i = 0; i < 200; i++) {
      const [x, y, r] = [random() * 300, random() * 300, 0.1 + random() * 3];
      const found = arcs(tubeBody('via', x, y, r + 0.1, r, 0, 1.6, Math.max(16, Math.min(96, Math.ceil(r * 40)))));
      expect(found).toHaveLength(4);
      for (const { center, radius } of found) {
        expect(Math.hypot(center[0] - x, center[1] - y)).toBeLessThan(0.005);
        expect(Math.min(Math.abs(radius - r), Math.abs(radius - r - 0.1))).toBeLessThan(0.005);
      }
    }
  });

  it('are four quarters of a plate with rounded corners, with four straight lines between', () => {
    const ring = [...round(37, 3, 3, -90, 0, 12), ...round(37, 17, 3, 0, 90, 12), ...round(3, 17, 3, 90, 180, 12), ...round(3, 3, 3, 180, 270, 12)];
    const { list, ofEdge } = featuresOf(prism('plate', ring, 0, 2));
    const found = list.filter((f) => f.kind === 'arc');
    expect(found).toHaveLength(8);
    for (const arc of found) if (arc.kind === 'arc') expect([+arc.radius.toFixed(3), +((arc.to * 180) / Math.PI).toFixed(2), arc.whole]).toEqual([3, 90, false]);
    expect(list.filter((f) => f.kind === 'line')).toHaveLength(8);
    // The seams of the round walls aren't edges.
    expect(ofEdge.filter((f) => f === NONE).length).toBeGreaterThan(0);
  });

  it('are none of a nut, of a shape of eight sides, or of a box', () => {
    for (const sides of [6, 8]) expect(arcs(tubeBody('nut', 0, 0, 4, 0, 0, 2, sides))).toEqual([]);
    expect(arcs(boxBody('box', [0, 0, 0], [3, 3, 3]))).toEqual([]);
  });

  it('are none of an ellipse', () => {
    const ring = Array.from({ length: 64 }, (_, i): [number, number] => [5 * Math.cos((i * Math.PI) / 32), 3 * Math.sin((i * Math.PI) / 32)]);
    expect(arcs(prism('egg', ring, 0, 1))).toEqual([]);
  });

  it('are two arcs of a lead that bends down and out again', () => {
    // A strip of 0.2 thick: its middle goes round to one side, and at once back to the other.
    const middle = (offset: number): [number, number][] => [...round(0, 1, 1 + offset, -90, 0, 8), ...round(2, 1, 1 - offset, 180, 90, 8).slice(1)];
    const [low, high] = [middle(0.1), middle(-0.1)];
    const at = (row: [number, number][], i: number, z: number): Vec3 => [row[i][0], row[i][1], z];
    const triangles: Vec3[][] = [];
    for (let i = 0; i + 1 < low.length; i++) {
      for (const [row, out] of [[low, 1], [high, 0]] as const) {
        const quad: Vec3[] = [at(row, i, 0), at(row, i + 1, 0), at(row, i + 1, 3), at(row, i, 3)];
        if (out === 0) quad.reverse();
        triangles.push([quad[0], quad[1], quad[2]], [quad[0], quad[2], quad[3]]);
      }
      for (const z of [3, 0]) {
        const quad: Vec3[] = [at(low, i, z), at(low, i + 1, z), at(high, i + 1, z), at(high, i, z)];
        if (z === 0) quad.reverse();
        triangles.push([quad[0], quad[1], quad[2]], [quad[0], quad[2], quad[3]]);
      }
    }
    const found = arcs(bodyOf('lead', triangles));
    expect(found.map(({ radius, to }) => [+radius.toFixed(3), +((to * 180) / Math.PI).toFixed(1)]).sort((p, q) => p[0] - q[0])).toEqual([[0.9, 90], [0.9, 90], [0.9, 90], [0.9, 90], [1.1, 90], [1.1, 90], [1.1, 90], [1.1, 90]]);
  });

  it('have a straight edge that is cut into pieces as one line', () => {
    const ring: [number, number][] = [[0, 0], [1, 0], [2.5, 0], [4, 0], [4, 3], [0, 3]];
    const { list } = featuresOf(prism('bar', ring, 0, 1));
    // Twelve edges of a box.
    expect(list).toHaveLength(12);
    expect(list.every((f) => f.kind === 'line')).toBe(true);
  });
});

describe('a view as shapes', () => {
  it('has two circles of a tube from above', () => {
    const shapes = viewShapes([tubeBody('pad', 5, 7, 1.5, 0.5, 0, 1.6)], TOP);
    const seen = rounds(shapes);
    expect(shapes.filter((s) => !s.hidden)).toHaveLength(2);
    expect(seen.map(({ cx, cy, mx, my, ratio, from, to }) => [cx, cy, Math.hypot(mx, my), ratio, from, to].map((v) => +v.toFixed(4))).sort((p, q) => p[2] - q[2])).toEqual([
      [5, 7, 0.5, 1, 0, 6.2832],
      [5, 7, 1.5, 1, 0, 6.2832],
    ]);
  });

  it('has two outlines, a straight line for each rim, and nothing else of a rod from the front', () => {
    const shapes = viewShapes([tubeBody('rod', 0, 0, 2, 0, 0, 5)], FRONT).filter((s) => !s.hidden);
    expect(shapes.every((s) => s.shape === 'line')).toBe(true);
    expect(shapes.filter((s) => s.kind === 'outline')).toHaveLength(2);
    expect(shapes.filter((s) => s.kind === 'sharp')).toHaveLength(2);
  });

  it('has a whole ellipse for the upper rim of a rod seen at an angle, and half of the lower one', () => {
    const shapes = viewShapes([tubeBody('rod', 0, 0, 2, 0, 0, 5)], facing([0, 1, -1]));
    const seen = rounds(shapes);
    expect(seen).toHaveLength(2);
    for (const { mx, my, ratio } of seen) expect([Math.hypot(mx, my), ratio].map((v) => +v.toFixed(3))).toEqual([2, 0.707]);
    expect(seen.map(({ from, to }) => +(to - from).toFixed(3)).sort()).toEqual([3.142, 6.283]);
    const [behind] = rounds(shapes, true);
    expect(behind.to - behind.from).toBeCloseTo(Math.PI, 2);
  });

  it('cuts a circle where something stands before it', () => {
    // From above a box covers all of the disc with x over 0.
    const bodies = [tubeBody('disc', 0, 0, 3, 0, 0, 1, 96), boxBody('box', [0, -5, 2], [5, 5, 3])];
    const [seen] = rounds(viewShapes(bodies, TOP));
    const ends = [placeOn(seen, 0), placeOn(seen, 1)].sort((p, q) => p[1] - q[1]);
    expect(ends.flat().map((v) => +v.toFixed(2) + 0)).toEqual([0, -3, 0, 3]);
    expect(placeOn(seen, 0.5)[0]).toBeCloseTo(-3, 2);
  });

  it.each<[string, Facing, Float64Array | undefined]>([
    ['isometric', ISO, undefined],
    ['from behind and below', facing([0.4, -0.7, 0.6]), undefined],
    ['of a body that is turned', ISO, placedAt(4, 5, 6, 1.1)],
    ['of a body in a mirror', ISO, Float64Array.from([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1])],
  ])('lies on the pieces it was made of, %s', (_name, view, place) => {
    const bodies = [tubeBody('pin', 5, 7, 1.5, 0.5, 0, 4, 64, place), boxBody('box', [4, 3, 1], [6, 8, 3], place)];
    const pieces = viewLines(bodies, view);
    const shapes = viewShapes(bodies, view);
    for (const hidden of [false, true]) {
      const ends = pieces.filter((p) => p.hidden === hidden).flatMap(({ ax, ay, bx, by }) => [[ax, ay], [bx, by]]);
      const near = (x: number, y: number) => Math.min(...ends.map((p) => Math.hypot(p[0] - x, p[1] - y)));
      for (const shape of rounds(shapes, hidden)) {
        // Between two corners of 64 the circle is at most 0.074 from the nearest one, so a shape on the wrong side would show.
        for (let i = 0; i <= 40; i++) expect(near(...placeOn(shape, i / 40))).toBeLessThan(0.08);
      }
      // The other way round: as much length as the pieces have.
      const long = (s: ViewShape): number => {
        if (s.shape === 'line') return Math.hypot(s.bx - s.ax, s.by - s.ay);
        const at = Array.from({ length: 201 }, (_, i) => placeOn(s, i / 200));
        return at.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - at[i][0], p[1] - at[i][1]), 0);
      };
      const total = pieces.filter((p) => p.hidden === hidden).reduce((sum, p) => sum + Math.hypot(p.bx - p.ax, p.by - p.ay), 0);
      const drawn = shapes.filter((s) => s.hidden === hidden).reduce((sum, s) => sum + long(s), 0);
      expect(Math.abs(drawn - total) / total).toBeLessThan(0.002);
    }
  });
});
