import { describe, expect, it } from 'vitest';
import {
  arcStartCenterEnd,
  arcStartEndRadius,
  bisector,
  circle2Points,
  circle3Points,
  circleTtr,
  circleTtt,
  polygonFromEdge,
  rectangle,
  regularPolygon,
  type Circle,
  type TangentCurve,
} from './constructions';
import type { Vec2 } from './geometry';

// The drawing tools' constructions (PRD §5.35), at Lambert coordinates: the solvers work in local coordinates.
const O: Vec2 = [152000, 168000];
const at = (x: number, y: number): Vec2 => [O[0] + x, O[1] + y];
const line = (a: Vec2, b: Vec2): TangentCurve => ({ kind: 'line', a, b });
const circle = (center: Vec2, radius: number): TangentCurve => ({ kind: 'circle', center, radius });

function expectPoint(actual: readonly number[] | undefined, expected: readonly number[], digits = 7): void {
  expect(actual).toBeDefined();
  expect(actual![0]).toBeCloseTo(expected[0], digits);
  expect(actual![1]).toBeCloseTo(expected[1], digits);
}

function expectCircle(actual: Circle | null, center: Vec2, radius: number, digits = 7): void {
  expect(actual).not.toBeNull();
  expectPoint(actual!.center, center, digits);
  expect(actual!.radius).toBeCloseTo(radius, digits);
}

describe('circles (PRD §5.35)', () => {
  it('through two points: the diameter', () => {
    expectCircle(circle2Points(at(0, 0), at(6, 8)), at(3, 4), 5);
  });

  it('through three points, and none through collinear ones', () => {
    expectCircle(circle3Points(at(5, 0), at(0, 5), at(-5, 0)), at(0, 0), 5);
    expect(circle3Points(at(0, 0), at(1, 1), at(2, 2))).toBeNull();
  });

  it('tangent to two lines with a radius: the corner the picks are in', () => {
    const x = line(at(-10, 0), at(10, 0));
    const y = line(at(0, -10), at(0, 10));
    expectCircle(circleTtr(x, at(3, 0.1), y, at(0.1, 3), 2), at(2, 2), 2);
    expectCircle(circleTtr(x, at(-3, -0.1), y, at(-0.1, 3), 2), at(-2, 2), 2);
  });

  it('tangent to a line and a circle with a radius, outside or around the circle', () => {
    const ground = line(at(-20, 0), at(20, 0));
    const c = circle(at(0, 5), 3);
    // Outside: centre at height 1, 4 from the circle's centre: (±√(16 - 16), …) is (0, 1) touching at (0, 2).
    expectCircle(circleTtr(ground, at(0.2, 0), c, at(0.1, 2), 1), at(0, 1), 1);
    // Beside it: radius 2, centre at height 2, 5 from (0, 5): x = ±4.
    expectCircle(circleTtr(ground, at(4, 0), c, at(2.4, 3.2), 2), at(4, 2), 2);
  });

  it('no tangent circle with a radius too small to reach both', () => {
    const a = line(at(-10, 0), at(10, 0));
    const b = line(at(-10, 10), at(10, 10));
    expect(circleTtr(a, at(0, 0), b, at(0, 10), 2)).toBeNull();
  });

  it('tangent to three lines: the incircle, or the excircle the picks point to', () => {
    // The right triangle (0, 0), (4, 0), (0, 3): incircle (1, 1) r 1; the excircle beyond the hypotenuse (6, 6) r 6.
    const a = line(at(0, 0), at(4, 0));
    const b = line(at(0, 0), at(0, 3));
    const c = line(at(4, 0), at(0, 3));
    expectCircle(circleTtt(a, at(1, 0), b, at(0, 1), c, at(1.6, 1.8)), at(1, 1), 1);
    expectCircle(circleTtt(a, at(6, 0), b, at(0, 6), c, at(2.4, 1.2)), at(6, 6), 6);
  });

  it('tangent to three circles: the inner and the outer Soddy circles', () => {
    // Three unit circles on an equilateral triangle of side 4: their centres are 4/√3 from the centroid.
    const h = 2 * Math.sqrt(3);
    const centroid = at(2, h / 3);
    const d = 4 / Math.sqrt(3);
    const c1 = circle(at(0, 0), 1);
    const c2 = circle(at(4, 0), 1);
    const c3 = circle(at(2, h), 1);
    const towards = (c: Vec2, sign: number): Vec2 => {
      const u = [(centroid[0] - c[0]) / d, (centroid[1] - c[1]) / d];
      return [c[0] + sign * u[0], c[1] + sign * u[1]];
    };
    const inner = circleTtt(c1, towards(at(0, 0), 1), c2, towards(at(4, 0), 1), c3, towards(at(2, h), 1));
    expectCircle(inner, centroid, d - 1);
    const outer = circleTtt(c1, towards(at(0, 0), -1), c2, towards(at(4, 0), -1), c3, towards(at(2, h), -1));
    expectCircle(outer, centroid, d + 1);
  });

  it('tangent to a line and two circles', () => {
    const ground = line(at(-20, 0), at(20, 0));
    // Two unit circles on the ground, 4 apart: the circle between them touches the ground at (0, 0).
    expectCircle(circleTtt(ground, at(0, 0), circle(at(-2, 1), 1), at(-1, 1), circle(at(2, 1), 1), at(1, 1)), at(0, 1), 1);
  });
});

describe('arcs (PRD §5.35)', () => {
  it('from start, centre and end: counter-clockwise from the start to the end\'s direction', () => {
    const arc = arcStartCenterEnd(at(1, 0), at(0, 0), at(0, 5));
    expect(arc).not.toBeNull();
    expectPoint(arc!.center, at(0, 0));
    expect(arc!.radius).toBeCloseTo(1, 9);
    expect(arc!.start).toBeCloseTo(0, 9);
    expect(arc!.end).toBeCloseTo(Math.PI / 2, 9);
  });

  it('from start, end and radius: the minor arc counter-clockwise, the major one with a negative radius', () => {
    const minor = arcStartEndRadius(at(1, 0), at(-1, 0), Math.SQRT2);
    expectPoint(minor!.center, at(0, -1));
    expect(minor!.start).toBeCloseTo(Math.PI / 4, 9);
    expect(minor!.end).toBeCloseTo((3 * Math.PI) / 4, 9);
    const major = arcStartEndRadius(at(1, 0), at(-1, 0), -Math.SQRT2);
    expectPoint(major!.center, at(0, 1));
    expect(major!.start).toBeCloseTo((7 * Math.PI) / 4, 9);
    expect(major!.end).toBeCloseTo((5 * Math.PI) / 4, 9);
    expect(arcStartEndRadius(at(1, 0), at(-1, 0), 0.5)).toBeNull();
  });
});

describe('the bisector, polygons and rectangles (PRD §5.35)', () => {
  it('bisects an angle, and a straight angle by its perpendicular', () => {
    expectPoint(bisector(at(0, 0), at(3, 0), at(0, 7)), [Math.SQRT1_2, Math.SQRT1_2], 12);
    expectPoint(bisector(at(0, 0), at(1, 0), at(-1, 0)), [0, 1], 12);
  });

  it('a regular polygon inscribed with a vertex at the point, or circumscribed with an edge\'s middle there', () => {
    const inscribed = regularPolygon(at(0, 0), at(1, 0), 4, true);
    [at(1, 0), at(0, 1), at(-1, 0), at(0, -1)].forEach((p, i) => expectPoint(inscribed[i], p));
    const circumscribed = regularPolygon(at(0, 0), at(1, 0), 4, false);
    [at(1, -1), at(1, 1), at(-1, 1), at(-1, -1)].forEach((p, i) => expectPoint(circumscribed[i], p));
  });

  it('a regular polygon on an edge, to its left', () => {
    const square = polygonFromEdge(at(0, 0), at(1, 0), 4);
    [at(0, 0), at(1, 0), at(1, 1), at(0, 1)].forEach((p, i) => expectPoint(square[i], p));
    const hexagon = polygonFromEdge(at(0, 0), at(1, 0), 6);
    expect(hexagon).toHaveLength(6);
    expectPoint(hexagon[3], at(1, 2 * Math.sin(Math.PI / 3)));
  });

  it('a rectangle from two corners', () => {
    const corners = rectangle(at(0, 0), at(4, 3));
    [at(0, 0), at(4, 0), at(4, 3), at(0, 3)].forEach((p, i) => expectPoint(corners[i], p));
  });
});
