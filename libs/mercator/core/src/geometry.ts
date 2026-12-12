/** A point or a vector in drawing units, as a pair. */
export type Vec2 = readonly [number, number];

/** A vertex of a polyline: x, y and the bulge of the segment that starts here (0 is straight, tan(sweep / 4)). */
export type PolylineVertex = readonly [x: number, y: number, bulge: number];

/** Lengths below this are treated as zero, in drawing units (a micrometre at metres). */
export const EPSILON = 1e-9;
export const TAU = Math.PI * 2;

export type Point = readonly [number, number];

export const add = (a: Point, b: Point): Vec2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: Point, b: Point): Vec2 => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Point, s: number): Vec2 => [a[0] * s, a[1] * s];
export const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
/** The z of the 3D cross product: positive when `b` turns counter-clockwise from `a`. */
export const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
// `Math.sqrt` of the sum of squares, not `Math.hypot`: V8's hypot (which guards against overflow no drawing reaches)
// was an eighth of a 10⁵-vertex offset's time on its own (PRD §5.47).
export const length = (a: Point): number => Math.sqrt(a[0] * a[0] + a[1] * a[1]);
export const distance = (a: Point, b: Point): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return Math.sqrt(dx * dx + dy * dy);
};
export const midpoint = (a: Point, b: Point): Vec2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
/** The left normal: `a` turned a quarter counter-clockwise. */
export const perp = (a: Point): Vec2 => [-a[1], a[0]];
export const angleOf = (a: Point): number => Math.atan2(a[1], a[0]);
export const polar = (origin: Point, angle: number, r: number): Vec2 => [origin[0] + r * Math.cos(angle), origin[1] + r * Math.sin(angle)];

export function normalize(a: Point): Vec2 {
  const l = length(a);
  return l < EPSILON ? [0, 0] : [a[0] / l, a[1] / l];
}

/** An angle in [0, 2π). */
export function normalizeAngle(a: number): number {
  const r = a % TAU;
  return r < 0 ? r + TAU : r;
}

/** The counter-clockwise sweep from `start` to `end`, in (0, 2π]: equal angles make a full circle. */
export function ccwSweep(start: number, end: number): number {
  const s = normalizeAngle(end - start);
  return s < EPSILON ? TAU : s;
}

/** Whether `angle` lies on the counter-clockwise arc from `start` to `end`. */
export function angleOnArc(angle: number, start: number, end: number): boolean {
  return normalizeAngle(angle - start) <= ccwSweep(start, end) + EPSILON;
}

/** A circular arc, counter-clockwise from `start` to `end`, as DXF stores one. */
export interface Arc {
  center: Vec2;
  radius: number;
  start: number;
  end: number;
}

/** An arc traversed in a direction: a polyline's bulge segment runs clockwise when its bulge is negative. */
export interface DirectedArc extends Arc {
  /** Whether the segment runs from `start` to `end` (counter-clockwise) or from `end` to `start`. */
  ccw: boolean;
}

/** The arc of a polyline segment from `a` to `b` with `bulge` = tan(sweep / 4); null when the segment is straight. */
export function bulgeToArc(a: Point, b: Point, bulge: number): DirectedArc | null {
  if (Math.abs(bulge) < EPSILON) return null;
  const chord = distance(a, b);
  if (chord < EPSILON) return null;
  const unit = normalize(sub(b, a));
  // The centre lies on the chord's perpendicular bisector, left of a→b for a counter-clockwise (positive) bulge.
  const offset = ((1 - bulge * bulge) / (4 * bulge)) * chord;
  const center = add(midpoint(a, b), scale(perp(unit), offset));
  const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge));
  const angleA = normalizeAngle(angleOf(sub(a, center)));
  const angleB = normalizeAngle(angleOf(sub(b, center)));
  return bulge > 0
    ? { center, radius, start: angleA, end: angleB, ccw: true }
    : { center, radius, start: angleB, end: angleA, ccw: false };
}

/** The bulge of an arc segment that sweeps `sweep` radians, negative for clockwise. */
export function bulgeOf(sweep: number, ccw = true): number {
  const b = Math.tan(sweep / 4);
  return ccw ? b : -b;
}

/** The arc through three points, directed from `a` through `b` to `c`; null when they are collinear. */
export function arcThrough(a: Point, b: Point, c: Point): DirectedArc | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < EPSILON) return null;
  const a2 = dot(a, a);
  const b2 = dot(b, b);
  const c2 = dot(c, c);
  const center: Vec2 = [
    (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d,
    (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d,
  ];
  const radius = distance(center, a);
  const ccw = cross(sub(b, a), sub(c, b)) > 0;
  const angleA = normalizeAngle(angleOf(sub(a, center)));
  const angleC = normalizeAngle(angleOf(sub(c, center)));
  return ccw ? { center, radius, start: angleA, end: angleC, ccw } : { center, radius, start: angleC, end: angleA, ccw };
}

/**
 * The arc that leaves `from` along `tangent` and ends at `to`: the tangent arc of AutoCAD's ARC continue and of a
 * polyline's arc mode. Null when `to` lies on the tangent line (the continuation is straight).
 */
export function tangentArc(from: Point, tangent: Point, to: Point): DirectedArc | null {
  const t = normalize(tangent);
  const n = perp(t);
  const chord = sub(to, from);
  const h = dot(chord, n);
  if (Math.abs(h) < EPSILON) return null;
  // The centre is on the normal at `from`, equally far from `from` and `to`: |c - to|² = r², c = from + n·r.
  const r = dot(chord, chord) / (2 * h);
  const center = add(from, scale(n, r));
  const ccw = r > 0;
  const angleFrom = normalizeAngle(angleOf(sub(from, center)));
  const angleTo = normalizeAngle(angleOf(sub(to, center)));
  return ccw
    ? { center, radius: r, start: angleFrom, end: angleTo, ccw }
    : { center, radius: -r, start: angleTo, end: angleFrom, ccw };
}

/** The point of the infinite line through `a` and `b` closest to `p`. */
export function projectOnLine(p: Point, a: Point, b: Point): Vec2 {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < EPSILON * EPSILON) return [a[0], a[1]];
  return add(a, scale(ab, dot(sub(p, a), ab) / l2));
}

/** The point of the segment from `a` to `b` closest to `p`. */
export function closestOnSegment(p: Point, a: Point, b: Point): Vec2 {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < EPSILON * EPSILON) return [a[0], a[1]];
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return add(a, scale(ab, t));
}

/**
 * The parallel through a point (Pythagoras' "parallel through point"): the segment `a`-`b` moved sideways so its line
 * passes through `p`, its ends opposite the original ends.
 */
export function parallelThrough(a: Point, b: Point, p: Point): [Vec2, Vec2] {
  const shift = sub(p, projectOnLine(p, a, b));
  return [add(a, shift), add(b, shift)];
}

/** The segment moved `d` to its left (negative: to its right), as OFFSET does. */
export function offsetSegment(a: Point, b: Point, d: number): [Vec2, Vec2] {
  const n = scale(perp(normalize(sub(b, a))), d);
  return [add(a, n), add(b, n)];
}

/** Where the infinite lines through `a1`-`a2` and `b1`-`b2` cross; null when parallel. */
export function lineIntersection(a1: Point, a2: Point, b1: Point, b2: Point): Vec2 | null {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const d = cross(r, s);
  if (Math.abs(d) < EPSILON * length(r) * length(s)) return null;
  const t = cross(sub(b1, a1), s) / d;
  return add(a1, scale(r, t));
}

/** Where two segments cross, ends included; null when they don't. */
export function segmentIntersection(a1: Point, a2: Point, b1: Point, b2: Point): Vec2 | null {
  const r = sub(a2, a1);
  const s = sub(b2, b1);
  const d = cross(r, s);
  if (Math.abs(d) < EPSILON * length(r) * length(s)) return null;
  const q = sub(b1, a1);
  const t = cross(q, s) / d;
  const u = cross(q, r) / d;
  const e = 1e-12;
  return t >= -e && t <= 1 + e && u >= -e && u <= 1 + e ? add(a1, scale(r, t)) : null;
}

/** Where the infinite line through `a` and `b` meets the circle: zero, one (tangent) or two points. */
export function lineCircleIntersections(a: Point, b: Point, center: Point, radius: number): Vec2[] {
  const foot = projectOnLine(center, a, b);
  const h = distance(foot, center);
  if (h > radius + EPSILON) return [];
  const u = normalize(sub(b, a));
  const half = Math.sqrt(Math.max(0, radius * radius - h * h));
  if (half < EPSILON) return [foot];
  return [add(foot, scale(u, -half)), add(foot, scale(u, half))];
}

/** Where two circles meet: zero, one (touching) or two points. */
export function circleIntersections(c1: Point, r1: number, c2: Point, r2: number): Vec2[] {
  const d = distance(c1, c2);
  if (d < EPSILON || d > r1 + r2 + EPSILON || d < Math.abs(r1 - r2) - EPSILON) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const u = normalize(sub(c2, c1));
  const foot = add(c1, scale(u, a));
  if (h < EPSILON) return [foot];
  const n = perp(u);
  return [add(foot, scale(n, h)), add(foot, scale(n, -h))];
}

/** The points of a polyline's segments in order, each with the arc it follows, if any. */
export function* polylineSegments(vertices: readonly PolylineVertex[], closed = false): Generator<{ a: Vec2; b: Vec2; arc: DirectedArc | null }> {
  const n = vertices.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const v = vertices[i];
    const w = vertices[(i + 1) % n];
    const a: Vec2 = [v[0], v[1]];
    const b: Vec2 = [w[0], w[1]];
    yield { a, b, arc: bulgeToArc(a, b, v[2]) };
  }
}

/** A polyline's length, its arc segments measured along the arc. */
export function polylineLength(vertices: readonly PolylineVertex[], closed = false): number {
  let total = 0;
  for (const { a, b, arc } of polylineSegments(vertices, closed)) total += arc ? arc.radius * ccwSweep(arc.start, arc.end) : distance(a, b);
  return total;
}

/**
 * The signed area a closed polyline encloses, positive when it runs counter-clockwise: the shoelace sum of the chords
 * plus, for each arc segment, the circular segment between chord and arc.
 */
export function polylineArea(vertices: readonly PolylineVertex[]): number {
  let area = 0;
  for (const { a, b, arc } of polylineSegments(vertices, true)) {
    area += cross(a, b) / 2;
    if (arc) {
      const sweep = ccwSweep(arc.start, arc.end);
      const segment = (arc.radius * arc.radius * (sweep - Math.sin(sweep))) / 2;
      area += arc.ccw ? segment : -segment;
    }
  }
  return area;
}

/** The axis-aligned box of an arc: its ends and every quadrant point it passes. */
export function arcBounds(arc: Arc): [min: Vec2, max: Vec2] {
  const points: Vec2[] = [polar(arc.center, arc.start, arc.radius), polar(arc.center, arc.end, arc.radius)];
  for (let q = 0; q < 4; q++) {
    const angle = (q * Math.PI) / 2;
    if (angleOnArc(angle, arc.start, arc.end)) points.push(polar(arc.center, angle, arc.radius));
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return [
    [minX, minY],
    [maxX, maxY],
  ];
}
