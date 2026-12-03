import { GEOMETRY_TOLERANCE } from './curves';
import {
  add,
  angleOf,
  arcThrough,
  circleIntersections,
  distance,
  dot,
  EPSILON,
  length,
  lineCircleIntersections,
  lineIntersection,
  midpoint,
  normalize,
  normalizeAngle,
  perp,
  polar,
  projectOnLine,
  scale,
  sub,
  TAU,
  type DirectedArc,
  type Point,
  type Vec2,
} from './geometry';

// The drawing tools' constructions (PRD §5.35): pure geometry, worked in coordinates local to the first point given, so
// a drawing at Lambert magnitudes (x up to 300 km) loses no precision to them (S8, §5.32).

/** A curve a circle can be tangent to: a picked segment's (infinite) line, or an arc's or a circle's circle. */
export type TangentCurve =
  | { readonly kind: 'line'; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: 'circle'; readonly center: Vec2; readonly radius: number };

export interface Circle {
  readonly center: Vec2;
  readonly radius: number;
}

/** The circle with `a`-`b` as its diameter (CIRCLE 2P); null when they coincide. */
export function circle2Points(a: Point, b: Point): Circle | null {
  const radius = distance(a, b) / 2;
  return radius < EPSILON ? null : { center: midpoint(a, b), radius };
}

/** The circle through three points (CIRCLE 3P); null when they are collinear. */
export function circle3Points(a: Point, b: Point, c: Point): Circle | null {
  const arc = arcThrough([0, 0], sub(b, a), sub(c, a));
  return arc === null ? null : { center: add(a, arc.center), radius: arc.radius };
}

/**
 * The circle of radius `r` tangent to two curves (CIRCLE Ttr), on the side of each the picks say: its centre lies on
 * both curves' offsets by `r`, and of the offsets' meetings the one whose tangent points come nearest the picks wins.
 * Null when there is none.
 */
export function circleTtr(c1: TangentCurve, p1: Point, c2: TangentCurve, p2: Point, r: number): Circle | null {
  if (!(r > 0)) return null;
  const origin: Vec2 = [p1[0], p1[1]];
  const curves = [moved(c1, origin), moved(c2, origin)];
  const picks = [sub(p1, origin), sub(p2, origin)];
  const tolerance = toleranceOf(curves, picks);
  let best: Circle | null = null;
  let bestScore = Infinity;
  for (const o1 of offsets(curves[0], r)) {
    for (const o2 of offsets(curves[1], r)) {
      for (const center of meet(o1, o2)) {
        if (!curves.every((curve) => touches(curve, center, r, tolerance))) continue;
        const s = score(curves, picks, center, r);
        if (s < bestScore) {
          bestScore = s;
          best = { center, radius: r };
        }
      }
    }
  }
  return best === null ? null : { center: add(best.center, origin), radius: best.radius };
}

/**
 * The circle tangent to three curves (Apollonius' problem; AutoCAD's tan, tan, tan). Each curve gives one equation in
 * the centre and the radius: a line's signed distance is ±r, a circle's centre distance is r₀ ± r. Every sign choice
 * is solved by Newton's method from the circle through the picks; of the circles that touch all three, the one whose
 * tangent points come nearest the picks wins. Null when none does.
 */
export function circleTtt(c1: TangentCurve, p1: Point, c2: TangentCurve, p2: Point, c3: TangentCurve, p3: Point): Circle | null {
  const origin: Vec2 = [p1[0], p1[1]];
  const curves = [moved(c1, origin), moved(c2, origin), moved(c3, origin)];
  const picks = [sub(p1, origin), sub(p2, origin), sub(p3, origin)];
  const tolerance = toleranceOf(curves, picks);
  const starts: [number, number, number][] = [];
  const through = arcThrough(picks[0], picks[1], picks[2]);
  if (through !== null) starts.push([through.center[0], through.center[1], through.radius]);
  const centroid: Vec2 = [(picks[0][0] + picks[1][0] + picks[2][0]) / 3, (picks[0][1] + picks[1][1] + picks[2][1]) / 3];
  const reach = curves.reduce((sum, curve) => sum + distanceTo(curve, centroid), 0) / 3;
  starts.push([centroid[0], centroid[1], Math.max(reach, tolerance)]);

  let best: Circle | null = null;
  let bestScore = Infinity;
  for (let signs = 0; signs < 8; signs++) {
    const s = [signs & 1 ? -1 : 1, signs & 2 ? -1 : 1, signs & 4 ? -1 : 1];
    for (const start of starts) {
      const solved = newton(curves, s, start, tolerance);
      if (solved === null) continue;
      const center: Vec2 = [solved[0], solved[1]];
      const r = Math.abs(solved[2]);
      if (r <= tolerance || !curves.every((curve) => touches(curve, center, r, tolerance))) continue;
      const sc = score(curves, picks, center, r);
      if (sc < bestScore) {
        bestScore = sc;
        best = { center, radius: r };
      }
    }
  }
  return best === null ? null : { center: add(best.center, origin), radius: best.radius };
}

/** The arc counter-clockwise from `start` about `center` to the direction of `end` (ARC start, centre, end). */
export function arcStartCenterEnd(start: Point, center: Point, end: Point): DirectedArc | null {
  const radius = distance(start, center);
  if (radius < EPSILON || distance(end, center) < EPSILON) return null;
  return {
    center: [center[0], center[1]],
    radius,
    start: normalizeAngle(angleOf(sub(start, center))),
    end: normalizeAngle(angleOf(sub(end, center))),
    ccw: true,
  };
}

/**
 * The arc counter-clockwise from `start` to `end` with `radius` (ARC start, end, radius): the minor arc, or with a
 * negative radius the major one, as AutoCAD does. Null when the radius is shorter than half the chord.
 */
export function arcStartEndRadius(start: Point, end: Point, radius: number): DirectedArc | null {
  const chord = distance(start, end);
  const half = chord / 2;
  const r = Math.abs(radius);
  if (chord < EPSILON || r < half - GEOMETRY_TOLERANCE) return null;
  const h = Math.sqrt(Math.max(0, r * r - half * half));
  // The minor arc runs counter-clockwise about a centre left of start→end.
  const center = add(midpoint(start, end), scale(perp(normalize(sub(end, start))), radius > 0 ? h : -h));
  return {
    center,
    radius: r,
    start: normalizeAngle(angleOf(sub(start, center))),
    end: normalizeAngle(angleOf(sub(end, center))),
    ccw: true,
  };
}

/** The direction halving the angle at `vertex` from `a` to `b` (a unit vector); a straight angle's is its normal. */
export function bisector(vertex: Point, a: Point, b: Point): Vec2 {
  const u = normalize(sub(a, vertex));
  const w = normalize(sub(b, vertex));
  const sum = add(u, w);
  return length(sum) < 1e-12 ? perp(u) : normalize(sum);
}

/**
 * A regular polygon's vertices, counter-clockwise (POLYGON): inscribed in the circle through `at`, with a vertex there,
 * or circumscribed about it, with an edge's middle there.
 */
export function regularPolygon(center: Point, at: Point, sides: number, inscribed: boolean): Vec2[] {
  const d = sub(at, center);
  const step = TAU / sides;
  const radius = inscribed ? length(d) : length(d) / Math.cos(Math.PI / sides);
  const first = angleOf(d) - (inscribed ? 0 : Math.PI / sides);
  return Array.from({ length: sides }, (_, i) => polar(center, first + i * step, radius));
}

/** A regular polygon on the edge `a`-`b`, to its left: its vertices counter-clockwise from `a` (POLYGON Edge). */
export function polygonFromEdge(a: Point, b: Point, sides: number): Vec2[] {
  const edge = sub(b, a);
  const apothem = length(edge) / 2 / Math.tan(Math.PI / sides);
  const center = add(midpoint(a, b), scale(perp(normalize(edge)), apothem));
  const radius = distance(center, a);
  const first = angleOf(sub(a, center));
  return Array.from({ length: sides }, (_, i) => (i === 0 ? [a[0], a[1]] : polar(center, first + (i * TAU) / sides, radius)));
}

/** A rectangle's corners from two opposite ones, `a` first (RECTANG). */
export function rectangle(a: Point, b: Point): Vec2[] {
  return [
    [a[0], a[1]],
    [b[0], a[1]],
    [b[0], b[1]],
    [a[0], b[1]],
  ];
}

/** Where a circle touches a curve: a line's foot, or the point of the curve's circle at the circle's distance. */
export function tangentPoint(curve: TangentCurve, center: Point, radius: number): Vec2 {
  if (curve.kind === 'line') return projectOnLine(center, curve.a, curve.b);
  const u = normalize(sub(center, curve.center));
  const near = add(curve.center, scale(u, curve.radius));
  const far = add(curve.center, scale(u, -curve.radius));
  return Math.abs(distance(near, center) - radius) <= Math.abs(distance(far, center) - radius) ? near : far;
}

function moved(curve: TangentCurve, origin: Vec2): TangentCurve {
  return curve.kind === 'line'
    ? { kind: 'line', a: sub(curve.a, origin), b: sub(curve.b, origin) }
    : { kind: 'circle', center: sub(curve.center, origin), radius: curve.radius };
}

/** One part in 10⁹ of the problem's size, and never under the kernel's tolerance. */
function toleranceOf(curves: readonly TangentCurve[], picks: readonly Vec2[]): number {
  let size = 1;
  for (const p of picks) size = Math.max(size, length(p));
  for (const curve of curves) if (curve.kind === 'circle') size = Math.max(size, curve.radius, length(curve.center));
  return Math.max(GEOMETRY_TOLERANCE, size * 1e-9);
}

function unitNormal(curve: { a: Vec2; b: Vec2 }): Vec2 {
  return perp(normalize(sub(curve.b, curve.a)));
}

function distanceTo(curve: TangentCurve, p: Vec2): number {
  if (curve.kind === 'line') return Math.abs(dot(unitNormal(curve), sub(p, curve.a)));
  return Math.abs(distance(p, curve.center) - curve.radius);
}

function touches(curve: TangentCurve, center: Vec2, r: number, tolerance: number): boolean {
  if (curve.kind === 'line') return Math.abs(distanceTo(curve, center) - r) <= tolerance;
  const d = distance(center, curve.center);
  return Math.abs(d - (curve.radius + r)) <= tolerance || Math.abs(d - Math.abs(curve.radius - r)) <= tolerance;
}

/** How far a circle's tangent points lie from the picks: the smallest is the circle the picks meant. */
function score(curves: readonly TangentCurve[], picks: readonly Vec2[], center: Vec2, r: number): number {
  return curves.reduce((sum, curve, i) => sum + distance(tangentPoint(curve, center, r), picks[i]), 0);
}

/** The curves a centre at `r` from a curve lies on: a line's two parallels, a circle's two concentric circles. */
function offsets(curve: TangentCurve, r: number): TangentCurve[] {
  if (curve.kind === 'line') {
    const n = scale(unitNormal(curve), r);
    return [
      { kind: 'line', a: add(curve.a, n), b: add(curve.b, n) },
      { kind: 'line', a: sub(curve.a, n), b: sub(curve.b, n) },
    ];
  }
  const found: TangentCurve[] = [{ kind: 'circle', center: curve.center, radius: curve.radius + r }];
  if (Math.abs(curve.radius - r) > EPSILON) found.push({ kind: 'circle', center: curve.center, radius: Math.abs(curve.radius - r) });
  return found;
}

function meet(a: TangentCurve, b: TangentCurve): Vec2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const p = lineIntersection(a.a, a.b, b.a, b.b);
    return p === null ? [] : [p];
  }
  if (a.kind === 'line' && b.kind === 'circle') return lineCircleIntersections(a.a, a.b, b.center, b.radius);
  if (a.kind === 'circle' && b.kind === 'line') return lineCircleIntersections(b.a, b.b, a.center, a.radius);
  if (a.kind === 'circle' && b.kind === 'circle') return circleIntersections(a.center, a.radius, b.center, b.radius);
  return [];
}

/** Newton's method on the three tangency equations, for one choice of signs; null when it does not converge. */
function newton(curves: readonly TangentCurve[], signs: readonly number[], start: readonly number[], tolerance: number): [number, number, number] | null {
  let x: [number, number, number] = [start[0], start[1], start[2]];
  for (let iteration = 0; iteration < 64; iteration++) {
    const f: number[] = [];
    const jacobian: number[][] = [];
    curves.forEach((curve, i) => {
      const s = signs[i];
      if (curve.kind === 'line') {
        const n = unitNormal(curve);
        f.push(dot(n, sub([x[0], x[1]], curve.a)) - s * x[2]);
        jacobian.push([n[0], n[1], -s]);
      } else {
        const dx = x[0] - curve.center[0];
        const dy = x[1] - curve.center[1];
        const reach = curve.radius + s * x[2];
        f.push(dx * dx + dy * dy - reach * reach);
        jacobian.push([2 * dx, 2 * dy, -2 * s * reach]);
      }
    });
    const step = solve3(jacobian, f.map((v) => -v));
    if (step === null) return null;
    x = [x[0] + step[0], x[1] + step[1], x[2] + step[2]];
    if (Math.hypot(step[0], step[1], step[2]) <= tolerance * 1e-3) return x;
  }
  return null;
}

/** The 3 × 3 system's solution by Cramer's rule; null when it is singular. */
function solve3(m: readonly number[][], v: readonly number[]): [number, number, number] | null {
  const det3 = (a: readonly number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det3(m);
  if (Math.abs(d) < 1e-300 || !Number.isFinite(d)) return null;
  const column = (k: number) => m.map((row, i) => row.map((value, j) => (j === k ? v[i] : value)));
  return [det3(column(0)) / d, det3(column(1)) / d, det3(column(2)) / d];
}
