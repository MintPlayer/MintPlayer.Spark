import { describe, expect, it } from 'vitest';
import {
  divideEqual,
  divideParallel,
  divideParcel,
  divideRings,
  divideTurning,
  lineAround,
  lineThrough,
  ringMeasure,
  sideDirection,
  type DivisionResult,
  type ParcelCorner,
} from './parcel-division';

// Invented coordinates, at the size of Lambert 72 ones, so that every test also proves the arithmetic keeps its digits.
const X0 = 150000.123;
const Y0 = 170000.456;
const parcel = (...corners: readonly (readonly [number, number, number?])[]): ParcelCorner[] => corners.map(([x, y, bulge]) => ({ x: X0 + x, y: Y0 + y, bulge: bulge ?? 0 }));

const SQUARE = parcel([0, 0], [10, 0], [10, 10], [0, 10]);
// A U: 10 by 10 with a slot 4 wide and 7 deep from the top, so a line across the prongs cuts two rings. Area 72.
const U = parcel([0, 0], [10, 0], [10, 10], [7, 10], [7, 3], [3, 3], [3, 10], [0, 10]);
// The square with a half circle on top (the arc runs from the top right corner to the top left one).
const ARCHED = parcel([0, 0], [10, 0], [10, 10, 1], [0, 10]);
const ARCHED_AREA = 100 + (25 * Math.PI) / 2;
// A circle of radius 5 from two arcs.
const CIRCLE = parcel([0, 0, 1], [10, 0, 1]);

const solutions = (result: DivisionResult) => {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result.solutions;
};

describe('the area of a parcel (surveying PRD D23)', () => {
  it('measures straight sides, and arcs by their circular segment', () => {
    expect(ringMeasure(SQUARE).area).toBeCloseTo(100, 9);
    expect(ringMeasure(SQUARE).perimeter).toBeCloseTo(40, 9);
    expect(ringMeasure(U).area).toBeCloseTo(72, 9);
    expect(ringMeasure(ARCHED).area).toBeCloseTo(ARCHED_AREA, 9);
    expect(ringMeasure(ARCHED).perimeter).toBeCloseTo(30 + 5 * Math.PI, 9);
    expect(ringMeasure(CIRCLE).area).toBeCloseTo(25 * Math.PI, 9);
  });

  it('does not depend on the direction the ring runs', () => {
    expect(ringMeasure([...SQUARE].reverse()).area).toBeCloseTo(100, 9);
  });
});

describe('the two parts at a given place', () => {
  it('splits a square at a line and the parts add up to the whole', () => {
    const { left, right } = divideParcel(SQUARE, lineThrough([X0, Y0 + 4], [1, 0])!);
    expect(left.area).toBeCloseTo(60, 9);
    expect(right.area).toBeCloseTo(40, 9);
    expect(left.rings).toHaveLength(1);
  });

  it('marks the corners it makes as new and keeps a reference to the others', () => {
    const { left } = divideParcel(SQUARE, lineThrough([X0, Y0 + 4], [1, 0])!);
    const origins = left.rings[0].map((c) => c.origin);
    expect(origins.filter((o) => o === 'new')).toHaveLength(2);
    expect(origins.filter((o) => o !== 'new').sort()).toEqual([2, 3]);
    // The new corners lie on the original sides, at Lambert coordinates.
    const created = left.rings[0].filter((c) => c.origin === 'new');
    expect(created.map((c) => c.y)).toEqual([Y0 + 4, Y0 + 4]);
    expect(created.map((c) => c.x).sort()).toEqual([X0, X0 + 10]);
  });

  it('makes no new corner when the line goes through corners', () => {
    const { left, right } = divideParcel(SQUARE, lineAround([X0, Y0], [X0 + 10, Y0 + 10])!);
    expect(left.area).toBeCloseTo(50, 9);
    expect(right.area).toBeCloseTo(50, 9);
    expect(left.rings[0].map((c) => c.origin).sort()).toEqual([0, 2, 3]);
    expect(right.rings[0].map((c) => c.origin).sort()).toEqual([0, 1, 2]);
  });

  it('gives a part of two rings when the parcel is concave', () => {
    const { left, right } = divideParcel(U, lineThrough([X0, Y0 + 6], [1, 0])!);
    expect(left.rings).toHaveLength(2);
    expect(left.area).toBeCloseTo(24, 9);
    expect(right.rings).toHaveLength(1);
    expect(right.area).toBeCloseTo(48, 9);
    for (const ring of left.rings) expect(ringMeasure(ring).area).toBeCloseTo(12, 9);
  });

  it('gives all of the parcel to one side when the line misses it, or runs along a side', () => {
    const miss = divideParcel(SQUARE, lineThrough([X0, Y0 - 3], [1, 0])!);
    expect(miss.left.area).toBeCloseTo(100, 9);
    expect(miss.right.area).toBe(0);
    const along = divideParcel(SQUARE, lineThrough([X0, Y0], [1, 0])!);
    expect(along.left.area).toBeCloseTo(100, 9);
    expect(along.right.rings).toHaveLength(0);
    const alongTop = divideParcel(SQUARE, lineThrough([X0, Y0 + 10], [1, 0])!);
    expect(alongTop.right.area).toBeCloseTo(100, 9);
  });

  it('keeps a side that lies along the line in its part when the parcel is concave', () => {
    // The slot's bottom (y = 3) lies on the line: the prongs stand above it, the base below it.
    const { left, right } = divideParcel(U, lineThrough([X0, Y0 + 3], [1, 0])!);
    expect(left.area).toBeCloseTo(2 * 3 * 7, 9);
    expect(right.area).toBeCloseTo(30, 9);
    expect(left.area + right.area).toBeCloseTo(72, 9);
  });

  it('cuts an arc: the parts add up, and the arc keeps its curvature', () => {
    for (const x of [2, 5, 7.5]) {
      const { left, right } = divideParcel(ARCHED, lineThrough([X0 + x, Y0], [0, 1])!);
      expect(left.area + right.area).toBeCloseTo(ARCHED_AREA, 9);
    }
    const half = divideParcel(ARCHED, lineThrough([X0 + 5, Y0], [0, 1])!);
    expect(half.left.area).toBeCloseTo(ARCHED_AREA / 2, 9);
    const curved = half.left.rings[0].filter((c) => c.bulge !== 0);
    expect(curved).toHaveLength(1);
    // A quarter of a circle: sweep 90 degrees, bulge tan(22.5 degrees).
    expect(curved[0].bulge).toBeCloseTo(Math.tan(Math.PI / 8), 9);
    expect(curved[0].origin).toBe('new');
  });

  it('divides a parcel of two arcs', () => {
    const { left, right } = divideParcel(CIRCLE, lineThrough([X0, Y0 + 3], [1, 0])!);
    expect(left.area + right.area).toBeCloseTo(25 * Math.PI, 9);
    expect(left.area).toBeLessThan(right.area);
  });

  it('divides rings that came from an earlier division', () => {
    const first = divideParcel(U, lineThrough([X0, Y0 + 6], [1, 0])!).left;
    const again = divideRings(first.rings, lineThrough([X0 + 5, Y0], [0, 1])!);
    expect(again.left.area + again.right.area).toBeCloseTo(24, 9);
    expect(again.left.area).toBeCloseTo(12, 9);
  });

  it('reads a direction from a side', () => {
    expect(sideDirection(SQUARE, 1)).toEqual([0, 1]);
    expect(lineThrough([0, 0], [0, 0])).toBeNull();
  });
});

describe('the line that gives the wanted area, to 0.0001 m2', () => {
  it('moves parallel to a direction', () => {
    const [{ line, division }] = solutions(divideParallel(SQUARE, [1, 0], 37.5));
    expect(line.point[1] - Y0).toBeCloseTo(6.25, 9);
    expect(division.left.area).toBeCloseTo(37.5, 9);
    expect(division.left.area + division.right.area).toBeCloseTo(100, 9);
  });

  it('finds the one place across a concave parcel', () => {
    const [{ line, division }] = solutions(divideParallel(U, [1, 0], 30));
    expect(line.point[1] - Y0).toBeCloseTo(5, 9);
    expect(division.left.area).toBeCloseTo(30, 9);
    expect(division.left.rings).toHaveLength(2);
  });

  it('works on a parcel with an arc, in any direction', () => {
    for (const direction of [[1, 0], [0, 1], [1, 1], [-3, 2]] as const) {
      const [{ division }] = solutions(divideParallel(ARCHED, direction, 77.7777));
      expect(Math.abs(division.left.area - 77.7777)).toBeLessThan(1e-4);
      expect(Math.abs(division.left.area + division.right.area - ARCHED_AREA)).toBeLessThan(1e-9);
    }
  });

  it('gives the other part by turning the direction round', () => {
    const [{ division }] = solutions(divideParallel(SQUARE, [-1, 0], 20));
    expect(division.left.area).toBeCloseTo(20, 9);
    // Left of a direction towards -x is below the line.
    expect(division.left.rings[0].every((c) => c.y - Y0 < 2 + 1e-9)).toBe(true);
  });

  it('refuses an area that is too large or that no line gives', () => {
    expect(divideParallel(SQUARE, [1, 0], 100)).toEqual({ ok: false, reason: 'area-too-large', total: expect.closeTo(100, 9) });
    expect(divideParallel(SQUARE, [1, 0], 250)).toMatchObject({ ok: false, reason: 'area-too-large' });
    expect(divideParallel(SQUARE, [1, 0], 0)).toMatchObject({ ok: false, reason: 'no-solution' });
    expect(divideParallel(SQUARE, [1, 0], -4)).toMatchObject({ ok: false, reason: 'no-solution' });
    expect(divideParallel(SQUARE, [1, 0], Number.NaN)).toMatchObject({ ok: false, reason: 'no-solution' });
    expect(divideParallel(SQUARE, [0, 0], 30)).toMatchObject({ ok: false, reason: 'no-solution' });
  });

  it('turns around a point on the boundary and gives every line', () => {
    const found = solutions(divideTurning(SQUARE, [X0 + 5, Y0], 30));
    expect(found).toHaveLength(2);
    for (const { line, division } of found) {
      expect(line.point).toEqual([X0 + 5, Y0]);
      expect(Math.abs(division.left.area - 30)).toBeLessThan(1e-6);
      expect(Math.abs(division.left.area + division.right.area - 100)).toBeLessThan(1e-9);
    }
  });

  it('picks the line nearest a direction', () => {
    const all = solutions(divideTurning(SQUARE, [X0 + 5, Y0], 30));
    const angles = all.map(({ line }) => Math.atan2(line.direction[1], line.direction[0]));
    for (let i = 0; i < 2; i++) {
      const [one] = solutions(divideTurning(SQUARE, [X0 + 5, Y0], 30, angles[i] + 0.1));
      expect(Math.atan2(one.line.direction[1], one.line.direction[0])).toBeCloseTo(angles[i], 9);
    }
  });

  it('turns around a point outside the parcel and around a corner', () => {
    const outside = solutions(divideTurning(SQUARE, [X0 - 8, Y0 + 3], 40));
    expect(outside.length).toBeGreaterThan(0);
    for (const { division } of outside) expect(Math.abs(division.left.area - 40)).toBeLessThan(1e-6);
    const corner = solutions(divideTurning(SQUARE, [X0, Y0], 25));
    for (const { division } of corner) expect(Math.abs(division.left.area - 25)).toBeLessThan(1e-6);
  });

  it('counts a line and its reverse once when half is wanted', () => {
    const found = solutions(divideTurning(SQUARE, [X0 + 5, Y0 + 5], 50));
    const keys = found.map(({ line }) => Math.round((Math.atan2(line.direction[1], line.direction[0]) % Math.PI) * 1e6));
    expect(new Set(keys).size).toBe(found.length);
  });

  it('turns more than one way to the same area around a point in a concave parcel', () => {
    // Around the slot's bottom corner several lines give the same area.
    const found = solutions(divideTurning(U, [X0 + 3, Y0 + 3], 20));
    expect(found.length).toBeGreaterThan(1);
    for (const { division } of found) expect(Math.abs(division.left.area - 20)).toBeLessThan(1e-6);
  });

  it('turns on a parcel with an arc', () => {
    const found = solutions(divideTurning(ARCHED, [X0 + 5, Y0], 60));
    for (const { division } of found) {
      expect(Math.abs(division.left.area - 60)).toBeLessThan(1e-6);
      expect(Math.abs(division.left.area + division.right.area - ARCHED_AREA)).toBeLessThan(1e-9);
    }
  });

  it('refuses in the turning case too', () => {
    expect(divideTurning(SQUARE, [X0, Y0], 100)).toMatchObject({ ok: false, reason: 'area-too-large' });
    expect(divideTurning(SQUARE, [X0, Y0], 0)).toMatchObject({ ok: false, reason: 'no-solution' });
  });
});

describe('n equal parts by parallel lines', () => {
  it('cuts a square into four', () => {
    const result = divideEqual(SQUARE, [0, 1], 4);
    if (!result.ok) throw new Error('refused');
    expect(result.lines).toHaveLength(3);
    expect(result.parts.map((p) => p.area).every((a) => Math.abs(a - 25) < 1e-6)).toBe(true);
    // Direction (0, 1): the left is the west, so the parts run from the east to the west.
    expect(result.lines.map((l) => l.point[0] - X0)).toEqual([expect.closeTo(7.5, 9), expect.closeTo(5, 9), expect.closeTo(2.5, 9)]);
  });

  it('cuts a concave parcel with an arc and the parts add up', () => {
    for (const parcelOf of [U, ARCHED]) {
      const result = divideEqual(parcelOf, [1, 0.2], 3);
      if (!result.ok) throw new Error('refused');
      const whole = ringMeasure(parcelOf).area;
      expect(result.parts).toHaveLength(3);
      for (const part of result.parts) {
        expect(Math.abs(part.area - whole / 3)).toBeLessThan(1e-6);
        expect(Math.abs(part.rings.reduce((sum, ring) => sum + ringMeasure(ring).area, 0) - part.area)).toBeLessThan(1e-9);
      }
    }
  });

  it('refuses fewer than two parts', () => {
    expect(divideEqual(SQUARE, [1, 0], 1)).toMatchObject({ ok: false, reason: 'no-solution' });
    expect(divideEqual(SQUARE, [1, 0], 2.5)).toMatchObject({ ok: false, reason: 'no-solution' });
  });
});
