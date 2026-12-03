import { describe, expect, it } from 'vitest';
import { distance, type Vec2 } from './geometry';
import { ellipseOutline, evaluateSpline, interpolateSpline, splineOutline } from './splines';

// Spline interpolation (PRD §5.37 M5d): the curve goes through every fit point.

const points: Vec2[] = [[0, 0], [2, 3], [5, 3.5], [7, 1], [10, 2], [11, -2]];

/** The parameter of each fit point: chord length, from the first knot of the curve's domain. */
function parametersOf(list: Vec2[], closed: boolean, lo: number, hi: number): number[] {
  const t = [0];
  for (let i = 1; i < list.length; i++) t.push(t[i - 1] + distance(list[i - 1], list[i]));
  const total = closed ? t[t.length - 1] + distance(list[list.length - 1], list[0]) : t[t.length - 1];
  return t.map((value) => lo + ((hi - lo) * value) / total);
}

describe('interpolateSpline (M5d)', () => {
  it('open: cubic, clamped, non-decreasing knots, through every fit point', () => {
    const spline = interpolateSpline(points, false);
    expect(spline.degree).toBe(3);
    expect(spline.controlPoints).toHaveLength(points.length);
    expect(spline.knots).toHaveLength(points.length + 4);
    expect(spline.knots.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(spline.knots.slice(-4)).toEqual([1, 1, 1, 1]);
    for (let i = 1; i < spline.knots.length; i++) expect(spline.knots[i]).toBeGreaterThanOrEqual(spline.knots[i - 1]);
    parametersOf(points, false, 0, 1).forEach((u, i) => {
      const at = evaluateSpline(spline, u);
      expect(at[0]).toBeCloseTo(points[i][0], 9);
      expect(at[1]).toBeCloseTo(points[i][1], 9);
    });
  });

  it('two points are a line, three a parabola', () => {
    const line = interpolateSpline([[0, 0], [4, 2]], false);
    expect(line.degree).toBe(1);
    expect(line.controlPoints).toEqual([[0, 0], [4, 2]]);
    expect(evaluateSpline(line, 0.5)).toEqual([2, 1]);
    const three: Vec2[] = [[0, 0], [2, 2], [4, 0]];
    const parabola = interpolateSpline(three, false);
    expect(parabola.degree).toBe(2);
    parametersOf(three, false, 0, 1).forEach((u, i) => {
      const at = evaluateSpline(parabola, u);
      expect(at[0]).toBeCloseTo(three[i][0], 9);
      expect(at[1]).toBeCloseTo(three[i][1], 9);
    });
  });

  it('closed: periodic, through every fit point, its ends meeting with one tangent', () => {
    const ring: Vec2[] = [[0, 0], [4, -1], [6, 3], [2, 5], [-2, 3]];
    const spline = interpolateSpline(ring, true);
    expect(spline.degree).toBe(3);
    expect(spline.controlPoints).toHaveLength(ring.length + 3);
    expect(spline.knots).toHaveLength(ring.length + 7);
    for (let i = 1; i < spline.knots.length; i++) expect(spline.knots[i]).toBeGreaterThan(spline.knots[i - 1]);
    const lo = spline.knots[3];
    const hi = spline.knots[spline.controlPoints.length];
    parametersOf(ring, true, lo, hi).forEach((u, i) => {
      const at = evaluateSpline(spline, u);
      expect(at[0]).toBeCloseTo(ring[i][0], 9);
      expect(at[1]).toBeCloseTo(ring[i][1], 9);
    });
    // The ends meet: the curve's first and last point are the same, and so is the tangent across the join.
    const h = 1e-6;
    const start = evaluateSpline(spline, lo);
    const end = evaluateSpline(spline, hi);
    expect(distance(start, end)).toBeLessThan(1e-9);
    const after = evaluateSpline(spline, lo + h);
    const before = evaluateSpline(spline, hi - h);
    expect((after[0] - start[0]) / h).toBeCloseTo((end[0] - before[0]) / h, 3);
    expect((after[1] - start[1]) / h).toBeCloseTo((end[1] - before[1]) / h, 3);
  });

  it('closed with three points works, and with two is an open spline', () => {
    const triangle: Vec2[] = [[0, 0], [4, 0], [2, 3]];
    const spline = interpolateSpline(triangle, true);
    parametersOf(triangle, true, spline.knots[3], spline.knots[6]).forEach((u, i) => {
      const at = evaluateSpline(spline, u);
      expect(at[0]).toBeCloseTo(triangle[i][0], 9);
      expect(at[1]).toBeCloseTo(triangle[i][1], 9);
    });
    expect(interpolateSpline([[0, 0], [1, 1]], true).degree).toBe(1);
  });

  it('refuses a point repeated, or a single point', () => {
    expect(() => interpolateSpline([[0, 0], [0, 0], [1, 1]], false)).toThrow();
    expect(() => interpolateSpline([[0, 0]], false)).toThrow();
  });

  it('survey coordinates, far from the origin, keep the fit points', () => {
    const far = points.map((p): Vec2 => [p[0] + 150_000, p[1] + 170_000]);
    const spline = interpolateSpline(far, false);
    parametersOf(far, false, 0, 1).forEach((u, i) => expect(distance(evaluateSpline(spline, u), far[i])).toBeLessThan(1e-6));
  });
});

describe('outlines for a preview (M5d)', () => {
  it('a spline outline starts and ends on its fit points; a closed one comes back', () => {
    const open = splineOutline(points, false);
    expect(distance(open[0], points[0])).toBeLessThan(1e-9);
    expect(distance(open[open.length - 1], points[points.length - 1])).toBeLessThan(1e-9);
    const ring = splineOutline([[0, 0], [4, 0], [2, 3]], true);
    expect(distance(ring[0], ring[ring.length - 1])).toBeLessThan(1e-9);
  });

  it('an ellipse outline: 64 chords round, on the ellipse', () => {
    const outline = ellipseOutline([1, 2], [4, 0], 0.5, 0, 2 * Math.PI);
    expect(outline).toHaveLength(65);
    for (const [x, y] of outline) expect(((x - 1) / 4) ** 2 + ((y - 2) / 2) ** 2).toBeCloseTo(1, 9);
  });

  it('an elliptical arc runs counter-clockwise from its start to its end', () => {
    const outline = ellipseOutline([0, 0], [2, 0], 0.5, 0, Math.PI / 2);
    expect(outline[0]).toEqual([2, 0]);
    expect(outline[outline.length - 1][0]).toBeCloseTo(0, 9);
    expect(outline[outline.length - 1][1]).toBeCloseTo(1, 9);
  });
});
