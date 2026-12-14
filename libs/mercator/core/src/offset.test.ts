import { areaPaths, EndType, inflatePaths, JoinType, type Paths64 } from 'clipper2-ts';
import { arcOf, distanceToSegment, pointAt, reversePolyline, segmentLength, segmentsOf, type Polyline } from './curves';
import { closestOnSegment, distance, polylineArea, polylineLength, type PolylineVertex, type Vec2 } from './geometry';
import { offsetPolyline } from './offset';

/** Lambert 72 coordinates near Brussels: every case runs 10⁵ m from the origin, as survey drawings do. */
const E = 152_000;
const N = 168_000;
const at = (points: readonly (readonly [number, number, number?])[], closed: boolean): Polyline => ({
  vertices: points.map(([x, y, bulge]) => [E + x, N + y, bulge ?? 0] as PolylineVertex),
  closed,
});
/** The area in local coordinates (the shoelace at 10⁵ m loses digits we want to check). */
const area = (p: Polyline) => polylineArea(p.vertices.map(([x, y, b]) => [x - E, y - N, b] as PolylineVertex));
const length = (p: Polyline) => polylineLength(p.vertices, p.closed);
const arcs = (p: Polyline) => segmentsOf(p.vertices, p.closed).filter((s) => arcOf(s)).length;

/** Every point of every result keeps `d` from the source: sampled along each segment. */
function expectAtDistance(results: Polyline[], source: Polyline, d: number) {
  const sourceSegments = segmentsOf(source.vertices, source.closed);
  for (const r of results) {
    for (const s of segmentsOf(r.vertices, r.closed)) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const p = pointAt(s, t);
        const nearest = Math.min(...sourceSegments.map((x) => distanceToSegment(x, p)));
        expect(nearest).toBeCloseTo(Math.abs(d), 6);
      }
    }
  }
}

const square = at([[0, 0], [10, 0], [10, 10], [0, 10]], true);
/** The bulge of a quarter circle. */
const B = Math.tan(Math.PI / 8);

describe('S8 corpus: offset', () => {
  describe('a square, counter-clockwise (left is inside)', () => {
    it('grows outward with round corners: 10² + 4·10·1 + π', () => {
      const out = offsetPolyline(square, -1);
      expect(out).toHaveLength(1);
      expect(out[0].closed).toBe(true);
      expect(area(out[0])).toBeCloseTo(100 + 40 + Math.PI, 9);
      expect(out[0].vertices).toHaveLength(8);
      expect(arcs(out[0])).toBe(4);
      expectAtDistance(out, square, 1);
    });

    it('grows outward with sharp corners: 12²', () => {
      const out = offsetPolyline(square, -1, { join: 'sharp' });
      expect(out).toHaveLength(1);
      expect(area(out[0])).toBeCloseTo(144, 9);
      expect(out[0].vertices).toHaveLength(4);
    });

    it('rounds a hairpin even with sharp corners: its lines meet kilometres away', () => {
      const hairpin = at([[0, 0], [10, 0], [0, 0.001]], false);
      const [out] = offsetPolyline(hairpin, -1, { join: 'sharp' });
      expect(out.vertices.filter(([, , bulge]) => bulge !== 0)).toHaveLength(1);
      expect(Math.max(...out.vertices.map(([x]) => x - E))).toBeLessThan(11.001);
    });

    it('shrinks inward: 8², the corners trimmed where the sides cross', () => {
      const out = offsetPolyline(square, 1);
      expect(out).toHaveLength(1);
      expect(area(out[0])).toBeCloseTo(64, 9);
      expect(out[0].vertices).toHaveLength(4);
      expectAtDistance(out, square, 1);
    });

    it('leaves nothing inward past half its width', () => {
      expect(offsetPolyline(square, 6)).toEqual([]);
    });
  });

  describe('arcs', () => {
    const circle = at([[5, 0, 1], [-5, 0, 1]], true);

    it('keeps a circle a circle: two half arcs, radius 5 − 2 inward and 5 + 2 outward', () => {
      const inward = offsetPolyline(circle, 2);
      expect(inward).toHaveLength(1);
      expect(inward[0].vertices).toHaveLength(2);
      expect(area(inward[0])).toBeCloseTo(9 * Math.PI, 9);
      const outward = offsetPolyline(circle, -2);
      expect(area(outward[0])).toBeCloseTo(49 * Math.PI, 9);
    });

    it('leaves nothing inside a circle offset past its radius (the arcs collapse)', () => {
      expect(offsetPolyline(circle, 6)).toEqual([]);
    });

    it('collapses rounded corners smaller than the offset into sharp ones: 8 × 4', () => {
      const rounded = at([[0.5, 0], [9.5, 0, B], [10, 0.5], [10, 5.5, B], [9.5, 6], [0.5, 6, B], [0, 5.5], [0, 0.5, B]], true);
      const out = offsetPolyline(rounded, 1);
      expect(out).toHaveLength(1);
      expect(area(out[0])).toBeCloseTo(32, 9);
      expect(out[0].vertices).toHaveLength(4);
      expectAtDistance(out, rounded, 1);
    });
  });

  describe('self-intersecting offsets', () => {
    // Two 10 m squares joined by a neck 2 m wide and 4 m long.
    const dumbbell = at(
      [[0, 0], [10, 0], [10, 4], [14, 4], [14, 0], [24, 0], [24, 10], [14, 10], [14, 6], [10, 6], [10, 10], [0, 10]],
      true,
    );

    it('splits in two where the offset is wider than the neck', () => {
      const out = offsetPolyline(dumbbell, 1.5);
      expect(out).toHaveLength(2);
      expect(out.every((p) => p.closed)).toBe(true);
      expect(area(out[0])).toBeCloseTo(area(out[1]), 9);
      expectAtDistance(out, dumbbell, 1.5);
    });

    it('stays one loop where the neck is wider than the offset', () => {
      const out = offsetPolyline(dumbbell, 0.5);
      expect(out).toHaveLength(1);
      expectAtDistance(out, dumbbell, 0.5);
    });

    it('leaves nothing inside a U narrower than twice the offset', () => {
      const u = at([[0, 10], [0, 0], [4, 0], [4, 10]], false);
      expect(offsetPolyline(u, 3)).toEqual([]);
      const inside = offsetPolyline(u, 1.5);
      expect(inside).toHaveLength(1);
      expect(length(inside[0])).toBeCloseTo(8.5 + 1 + 8.5, 9);
    });
  });

  describe('open polylines', () => {
    const l = at([[0, 0], [10, 0], [10, 10]], false);

    it('trims the inside of a corner and rounds the outside', () => {
      const inside = offsetPolyline(l, 1);
      expect(inside).toHaveLength(1);
      expect(inside[0].closed).toBe(false);
      expect(length(inside[0])).toBeCloseTo(18, 9);
      const outside = offsetPolyline(l, -1);
      expect(outside).toHaveLength(1);
      expect(length(outside[0])).toBeCloseTo(20 + Math.PI / 2, 9);
      expectAtDistance([...inside, ...outside], l, 1);
    });

    it('turns around a spike (a 180° reversal) with a half circle', () => {
      const spike = at([[0, 0], [10, 0], [0, 0]], false);
      const out = offsetPolyline(spike, 1);
      expect(out).toHaveLength(1);
      expect(length(out[0])).toBeCloseTo(20 + Math.PI, 9);
      expectAtDistance(out, spike, 1);
    });
  });

  describe('degenerate input', () => {
    it('ignores zero-length segments and repeated vertices', () => {
      // A zero-length arc segment (a bulge between two equal vertices), a repeated vertex, a closing vertex.
      const messy = at([[0, 0], [10, 0, 0.5], [10, 0], [10, 10], [0, 10], [0, 10], [0, 0]], true);
      for (const d of [-1, 1]) {
        const clean = offsetPolyline(square, d);
        const out = offsetPolyline(messy, d);
        expect(out).toHaveLength(1);
        expect(area(out[0])).toBeCloseTo(area(clean[0]), 9);
      }
    });

    it('runs straight through a vertex between collinear segments', () => {
      const straight = at([[0, 0], [5, 0], [10, 0], [10, 10], [0, 10]], true);
      const out = offsetPolyline(straight, 1);
      expect(area(out[0])).toBeCloseTo(64, 9);
    });

    it('returns the polyline itself for a zero offset, and nothing for nothing', () => {
      expect(area(offsetPolyline(square, 0)[0])).toBeCloseTo(100, 9);
      expect(offsetPolyline(at([[3, 3], [3, 3]], false), 1)).toEqual([]);
    });
  });

  describe('flat corners: a round join within the tolerance of its corner is the corner (PRD §5.47)', () => {
    /**
     * A regular polygon of 4000 vertices, radius 50 m: each corner turns σ = 2π/4000. A round join of radius r departs
     * r (1/cos(σ/2) − 1) from the sharp corner: 1.2·10⁻⁷ m at 0.4 m, under the tolerance; 3.1·10⁻⁶ m at 10 m, over it.
     */
    const n = 4000;
    const polygon: Polyline = at(
      Array.from({ length: n }, (_, i) => [50 * Math.cos((2 * Math.PI * i) / n), 50 * Math.sin((2 * Math.PI * i) / n)] as [number, number]),
      true,
    );
    const edges = segmentsOf(polygon.vertices, true);

    it('grows a fine polygon with sharp corners, one per vertex, each within the tolerance of the distance', () => {
      const out = offsetPolyline(polygon, -0.4);
      expect(out).toHaveLength(1);
      expect(out[0].vertices).toHaveLength(n);
      expect(arcs(out[0])).toBe(0);
      // Each corner lies r / cos(σ/2) from its vertex, past both of the vertex's edges: within the tolerance of r.
      for (const [x, y] of out[0].vertices) {
        const i = (Math.round(Math.atan2(y - N, x - E) / ((2 * Math.PI) / n)) + n) % n;
        const nearest = Math.min(distanceToSegment(edges[(i + n - 1) % n], [x, y]), distanceToSegment(edges[i], [x, y]));
        expect(Math.abs(nearest - 0.4)).toBeLessThanOrEqual(1e-6);
      }
    });

    // 4000 round joins: 7.6 s on a CI runner, past vitest's default 5 s.
    it('keeps the round joins where they would depart further than the tolerance', () => {
      expect(arcs(offsetPolyline(polygon, -10)[0])).toBe(n);
    }, 60_000);

    it('gives the same corners for the polyline run the other way', () => {
      const fine = polygon;
      const forward = offsetPolyline(fine, -0.4)[0];
      const backward = offsetPolyline(reversePolyline(fine), 0.4)[0];
      const key = (v: readonly number[]) => `${v[0]},${v[1]}`;
      expect(new Set(backward.vertices.map(key))).toEqual(new Set(forward.vertices.map(key)));
    });

    it('leaves the round joins of a square as they were', () => {
      expect(arcs(offsetPolyline(square, -1)[0])).toBe(4);
    });
  });
});

/**
 * Our arc-aware offset against Clipper2's (D17): Clipper2 at an integer scale of 0.1 mm, on the polyline flattened to
 * 0.01 mm, round joins to 0.01 mm. They must agree to 0.2 mm everywhere and in area to 0.1 mm times the perimeter,
 * with ours keeping its arcs as arcs.
 */
describe('S8 corpus: offset against Clipper2 at 0.1 mm', () => {
  const SCALE = 1e4;
  const CHORD = 1e-5;
  const AGREE = 2e-4;

  const flatten = (p: Polyline): Vec2[] => {
    const points: Vec2[] = [];
    for (const s of segmentsOf(p.vertices, p.closed)) {
      const arc = arcOf(s);
      const steps = arc ? Math.max(1, Math.ceil(Math.abs(arc.sweep) / (2 * Math.acos(1 - CHORD / arc.radius)))) : 1;
      for (let k = 0; k < steps; k++) points.push(pointAt(s, k / steps));
    }
    return points;
  };
  const clipper = (p: Polyline, d: number): Paths64 => {
    // Clipper2 inflates outward for a positive delta; our positive offset is to the left, inside a counter-clockwise loop.
    const delta = (area(p) > 0 ? -d : d) * SCALE;
    const path = flatten(p).map(([x, y]) => ({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) }));
    return inflatePaths([path], delta, JoinType.Round, EndType.Polygon, 2, 0.1);
  };

  const cases: { name: string; polyline: Polyline; offsets: number[] }[] = [
    {
      name: 'a parcel with an arc side and an inside corner',
      polyline: at([[0, 0], [30, 0, 0.3], [30, 20], [18, 20], [12, 8], [6, 20], [0, 20]], true),
      offsets: [-2, -0.5, 0.5, 2, 3.5],
    },
    {
      name: 'the dumbbell',
      polyline: at([[0, 0], [10, 0], [10, 4], [14, 4], [14, 0], [24, 0], [24, 10], [14, 10], [14, 6], [10, 6], [10, 10], [0, 10]], true),
      offsets: [-1, 0.5, 1.5],
    },
    {
      name: 'a rounded rectangle, clockwise',
      polyline: reversePolyline(at([[0.5, 0], [9.5, 0, B], [10, 0.5], [10, 5.5, B], [9.5, 6], [0.5, 6, B], [0, 5.5], [0, 0.5, B]], true)),
      offsets: [-1, 0.25, 1],
    },
  ];

  for (const c of cases) {
    for (const d of c.offsets) {
      it(`${c.name}, offset ${d}`, () => {
        const ours = offsetPolyline(c.polyline, d);
        const theirs = clipper(c.polyline, d).map((path) => path.map((q): Vec2 => [q.x / SCALE, q.y / SCALE]));
        expect(ours).toHaveLength(theirs.length);

        const perimeter = ours.reduce((sum, p) => sum + length(p), 0);
        const ourArea = ours.reduce((sum, p) => sum + Math.abs(area(p)), 0);
        const theirArea = Math.abs(areaPaths(clipper(c.polyline, d))) / (SCALE * SCALE);
        expect(Math.abs(ourArea - theirArea)).toBeLessThan(perimeter * 1e-4);

        // Both ways: every Clipper2 vertex lies on ours, every sample of ours on Clipper2's polygon.
        const ourSegments = ours.flatMap((p) => segmentsOf(p.vertices, p.closed));
        for (const path of theirs) {
          for (const q of path) {
            const local: Vec2 = q;
            expect(Math.min(...ourSegments.map((s) => distanceToSegment(s, local)))).toBeLessThan(AGREE);
          }
        }
        const edges = theirs.flatMap((path) => path.map((q, k): [Vec2, Vec2] => [q, path[(k + 1) % path.length]]));
        for (const s of ourSegments) {
          const samples = Math.max(2, Math.ceil(segmentLength(s) / 0.5));
          for (let k = 0; k <= samples; k++) {
            const p = pointAt(s, k / samples);
            expect(Math.min(...edges.map(([a, b]) => distance(p, closestOnSegment(p, a, b))))).toBeLessThan(AGREE);
          }
        }

        // Ours keeps arcs as arcs: where the result has any, a tenth of Clipper2's vertices or fewer.
        const ourVertices = ours.reduce((sum, p) => sum + p.vertices.length, 0);
        const theirVertices = theirs.reduce((sum, path) => sum + path.length, 0);
        if (ours.some((p) => arcs(p) > 0)) expect(ourVertices * 10).toBeLessThanOrEqual(theirVertices);
        else expect(ourVertices).toBe(theirVertices);
      });
    }
  }
});
