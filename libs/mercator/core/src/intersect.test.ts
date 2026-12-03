import { arcSegment, type Segment } from './curves';
import { intersectSegments } from './intersect';

/** Lambert 72 coordinates near Brussels: every case runs 10⁵ m from the origin, as survey drawings do. */
const E = 152_000;
const N = 168_000;
const line = (x1: number, y1: number, x2: number, y2: number): Segment => ({ a: [E + x1, N + y1], b: [E + x2, N + y2], bulge: 0 });
const arc = (cx: number, cy: number, r: number, from: number, sweep: number): Segment => arcSegment([E + cx, N + cy], r, from, sweep);
const local = (p: readonly number[]) => [p[0] - E, p[1] - N];

describe('S8 corpus: intersections', () => {
  describe('collinear overlaps', () => {
    it('shares the stretch two lines both cover', () => {
      const found = intersectSegments(line(0, 0, 10, 0), line(5, 0, 15, 0));
      expect(found.points).toEqual([]);
      expect(found.overlaps).toHaveLength(1);
      expect(found.overlaps[0].t1[0]).toBeCloseTo(0.5, 12);
      expect(found.overlaps[0].t1[1]).toBeCloseTo(1, 12);
      expect(found.overlaps[0].t2[0]).toBeCloseTo(0, 12);
      expect(found.overlaps[0].t2[1]).toBeCloseTo(0.5, 12);
    });

    it('maps the stretch onto a line that runs the other way', () => {
      const found = intersectSegments(line(0, 0, 10, 0), line(8, 0, 2, 0));
      expect(found.overlaps).toHaveLength(1);
      expect(found.overlaps[0].t1[0]).toBeCloseTo(0.2, 12);
      expect(found.overlaps[0].t1[1]).toBeCloseTo(0.8, 12);
      expect(found.overlaps[0].t2[0]).toBeCloseTo(1, 12);
      expect(found.overlaps[0].t2[1]).toBeCloseTo(0, 12);
    });

    it('meets lines that only touch end to end once, at the shared end', () => {
      const found = intersectSegments(line(0, 0, 10, 0), line(10, 0, 20, 0));
      expect(found.overlaps).toEqual([]);
      expect(found.points).toHaveLength(1);
      expect(found.points[0]).toMatchObject({ t1: 1, t2: 0 });
    });

    it('overlaps lines a nanometre apart: within the tolerance they are one line', () => {
      const found = intersectSegments(line(0, 0, 10, 0), line(3, 1e-9, 7, -1e-9));
      expect(found.overlaps).toHaveLength(1);
      expect(found.overlaps[0].t1[0]).toBeCloseTo(0.3, 9);
      expect(found.overlaps[0].t1[1]).toBeCloseTo(0.7, 9);
    });

    it('overlaps two arcs on one circle, twice when they cover both ends of each other', () => {
      // 300° from 0, and 300° from 180°: they share 0°–120° and 180°–300°.
      const found = intersectSegments(arc(0, 0, 5, 0, (300 * Math.PI) / 180), arc(0, 0, 5, Math.PI, (300 * Math.PI) / 180));
      expect(found.overlaps).toHaveLength(2);
      const spans = found.overlaps.map((o) => [o.t1[0] * 300, o.t1[1] * 300]).sort((x, y) => x[0] - y[0]);
      expect(spans[0][0]).toBeCloseTo(0, 9);
      expect(spans[0][1]).toBeCloseTo(120, 9);
      expect(spans[1][0]).toBeCloseTo(180, 9);
      expect(spans[1][1]).toBeCloseTo(300, 9);
    });

    it('overlaps a clockwise arc with a counter-clockwise one on the same circle', () => {
      const found = intersectSegments(arc(0, 0, 5, 0, Math.PI), arc(0, 0, 5, Math.PI / 2, -Math.PI));
      expect(found.overlaps).toHaveLength(1);
      expect(found.overlaps[0].t1[0]).toBeCloseTo(0, 9);
      expect(found.overlaps[0].t1[1]).toBeCloseTo(0.5, 9);
    });
  });

  describe('tangent arcs', () => {
    it('touches two externally tangent arcs once', () => {
      const found = intersectSegments(arc(0, 0, 2, -1, 2), arc(5, 0, 3, Math.PI - 1, 2));
      expect(found.points).toHaveLength(1);
      expect(local(found.points[0].point)[0]).toBeCloseTo(2, 9);
      expect(local(found.points[0].point)[1]).toBeCloseTo(0, 9);
    });

    it('touches an internally tangent arc once', () => {
      const found = intersectSegments(arc(0, 0, 5, -1, 2), arc(2, 0, 3, -1, 2));
      expect(found.points).toHaveLength(1);
      expect(local(found.points[0].point)[0]).toBeCloseTo(5, 9);
    });

    it('touches a line tangent to an arc once', () => {
      const found = intersectSegments(line(-5, 3, 5, 3), arc(0, 0, 3, 0, Math.PI));
      expect(found.points).toHaveLength(1);
      expect(local(found.points[0].point)[0]).toBeCloseTo(0, 9);
      expect(local(found.points[0].point)[1]).toBeCloseTo(3, 9);
    });

    it('touches once a line that dips a tenth of the tolerance into a 100 m circle (its roots are 2.8 cm apart)', () => {
      const found = intersectSegments(line(-50, 100 - 1e-7, 50, 100 - 1e-7), arc(0, 0, 100, 0, Math.PI));
      expect(found.points).toHaveLength(1);
      expect(local(found.points[0].point)[0]).toBeCloseTo(0, 6);
    });

    it('still crosses twice a line that cuts the circle deeper than the tolerance', () => {
      const found = intersectSegments(line(-50, 99.99, 50, 99.99), arc(0, 0, 100, 0, Math.PI));
      expect(found.points).toHaveLength(2);
    });
  });

  describe('zero-length segments', () => {
    it('meets a zero-length segment that lies on the other one', () => {
      const found = intersectSegments(line(4, 0, 4, 0), line(0, 0, 10, 0));
      expect(found.points).toEqual([{ t1: 0, t2: 0.4, point: [E + 4, N] }]);
    });

    it('does not meet a zero-length segment off the other one', () => {
      expect(intersectSegments(line(4, 1, 4, 1), arc(0, 0, 3, 0, Math.PI)).points).toEqual([]);
    });

    it('meets two zero-length segments at one point', () => {
      expect(intersectSegments(line(1, 1, 1, 1), line(1, 1 + 1e-8, 1, 1 + 1e-8)).points).toHaveLength(1);
    });
  });

  describe('nearly parallel lines', () => {
    it('does not cross parallel lines a metre apart', () => {
      expect(intersectSegments(line(0, 0, 10, 0), line(0, 1, 10, 1 + 1e-12))).toEqual({ points: [], overlaps: [] });
    });

    it('crosses lines at a microradian where they really cross, at Lambert coordinates', () => {
      // Over 1 km they part by a millimetre: not parallel at the tolerance, so they cross, at x = 500. Along the lines
      // the crossing is only as good as the coordinates' rounding (1.5·10⁻¹¹ m at 1.7·10⁵) over the angle (10⁻⁶):
      // 1.5·10⁻⁵ m. Across them it is exact.
      const found = intersectSegments(line(0, 0, 1000, 0), line(0, -5e-4, 1000, 5e-4));
      expect(found.points).toHaveLength(1);
      expect(Math.abs(local(found.points[0].point)[0] - 500)).toBeLessThan(1e-4);
      expect(local(found.points[0].point)[1]).toBeCloseTo(0, 9);
    });
  });

  describe('ends', () => {
    it('meets a T-junction drawn a hair short, at the stem’s end exactly', () => {
      const found = intersectSegments(line(5, 5, 5, 1e-8), line(0, 0, 10, 0));
      expect(found.points).toHaveLength(1);
      expect(found.points[0].t1).toBe(1);
      expect(found.points[0].point).toEqual([E + 5, N + 1e-8]);
      expect(found.points[0].t2).toBeCloseTo(0.5, 9);
    });

    it('crosses at Lambert coordinates to the nanometre', () => {
      const found = intersectSegments(line(0.123, 0.456, 10.123, 10.456), line(0.123, 10.456, 10.123, 0.456));
      expect(found.points).toHaveLength(1);
      expect(found.points[0].point[0] - (E + 5.123)).toBeCloseTo(0, 9);
      expect(found.points[0].point[1] - (N + 5.456)).toBeCloseTo(0, 9);
    });
  });
});
