import { arcOf, closestParameter, GEOMETRY_TOLERANCE, parameterOf, pointAt, segmentLength, type Segment, type SegmentArc } from './curves';
import { add, cross, distance, dot, normalizeAngle, perp, scale, sub, type Vec2 } from './geometry';

/** A point where two segments meet: its parameter on each (in [0, 1]) and the point. */
export interface Crossing {
  readonly t1: number;
  readonly t2: number;
  readonly point: Vec2;
}

/** A stretch two segments share: from `t1[0]` to `t1[1]` on the first (ascending), the same points on the second. */
export interface Overlap {
  readonly t1: readonly [number, number];
  readonly t2: readonly [number, number];
}

export interface Intersections {
  readonly points: Crossing[];
  readonly overlaps: Overlap[];
}

/** No meeting (a fresh object each time: callers may add to it). */
const none = (): Intersections => ({ points: [], overlaps: [] });

/**
 * Where two segments (lines or arcs) meet, at the kernel's tolerance (S8, PRD §5.32):
 * - an end of one within `tolerance` of the other is a crossing at that end exactly (a T-junction drawn a hair short
 *   still meets);
 * - segments parallel within `tolerance` over their length, and on one line, overlap; arcs on one circle overlap;
 * - a line or circle that comes within `tolerance` of touching another circle touches it once, at the foot (two roots
 *   a few centimetres apart on a 100 m circle are one tangent point to a surveyor);
 * - a segment shorter than `tolerance` is a point.
 * Crossings come sorted along the first segment; an overlap's ends are not repeated as crossings.
 */
export function intersectSegments(s1: Segment, s2: Segment, tolerance = GEOMETRY_TOLERANCE): Intersections {
  // Each arc once: every step below needs it (PRD §5.47).
  const arc1 = arcOf(s1);
  const arc2 = arcOf(s2);
  const l1 = segmentLength(s1, arc1);
  const l2 = segmentLength(s2, arc2);
  if (l1 <= tolerance || l2 <= tolerance) return pointHits(s1, arc1, s2, arc2, l1, l2, tolerance);

  const points: Crossing[] = [];

  // The ends first, so a crossing at an end is that end exactly.
  endOn(points, s1.a, 0, s2, arc2, l2, true, tolerance);
  endOn(points, s1.b, 1, s2, arc2, l2, true, tolerance);
  endOn(points, s2.a, 0, s1, arc1, l1, false, tolerance);
  endOn(points, s2.b, 1, s1, arc1, l1, false, tolerance);

  let found: Intersections;
  if (!arc1 && !arc2) found = lineLine(s1, s2, l1, l2, tolerance);
  else if (!arc1) found = lineArc(s1, s2, arc2!, l1, l2, tolerance);
  else if (!arc2) found = swap(lineArc(s2, s1, arc1, l2, l1, tolerance));
  else found = arcArc(s1, arc1, s2, arc2, l1, l2, tolerance);

  for (const c of found.points) pushDistinct(points, c, tolerance);
  const overlaps = found.overlaps;
  if (overlaps.length === 0) return { points: points.length > 1 ? points.sort((x, y) => x.t1 - y.t1) : points, overlaps };
  const inside = (c: Crossing) => overlaps.some((o) => (c.t1 - o.t1[0]) * l1 >= -tolerance && (o.t1[1] - c.t1) * l1 >= -tolerance);
  return { points: points.filter((c) => !inside(c)).sort((x, y) => x.t1 - y.t1), overlaps };
}

/** A crossing, unless one already found lies within the tolerance of it. */
function pushDistinct(points: Crossing[], c: Crossing, tolerance: number): void {
  for (const p of points) if (distance(p.point, c.point) <= tolerance) return;
  points.push(c);
}

/**
 * End `p` (parameter `t` of its own segment) where it lies on `other`, as a crossing at that end exactly. `first`: the
 * end belongs to the first segment, so `t` is the crossing's t1.
 */
function endOn(points: Crossing[], p: Vec2, t: number, other: Segment, arc: SegmentArc | null, length: number, first: boolean, tolerance: number): void {
  const u = closestParameter(other, p, arc);
  if (distance(p, pointAt(other, u, arc)) > tolerance) return;
  const snapped = snap(u, length, tolerance);
  pushDistinct(points, first ? { t1: t, t2: snapped, point: p } : { t1: snapped, t2: t, point: p }, tolerance);
}

/** One segment (or both) is a point: it meets the other where it lies on it. */
function pointHits(s1: Segment, arc1: SegmentArc | null, s2: Segment, arc2: SegmentArc | null, l1: number, l2: number, tolerance: number): Intersections {
  if (l1 <= tolerance && l2 <= tolerance) return distance(s1.a, s2.a) <= tolerance ? { points: [{ t1: 0, t2: 0, point: s1.a }], overlaps: [] } : none();
  if (l1 <= tolerance) {
    const t2 = closestParameter(s2, s1.a, arc2);
    return distance(s1.a, pointAt(s2, t2, arc2)) <= tolerance ? { points: [{ t1: 0, t2: snap(t2, l2, tolerance), point: s1.a }], overlaps: [] } : none();
  }
  const t1 = closestParameter(s1, s2.a, arc1);
  return distance(s2.a, pointAt(s1, t1, arc1)) <= tolerance ? { points: [{ t1: snap(t1, l1, tolerance), t2: 0, point: s2.a }], overlaps: [] } : none();
}

function lineLine(s1: Segment, s2: Segment, l1: number, l2: number, tolerance: number): Intersections {
  const r = sub(s1.b, s1.a);
  const s = sub(s2.b, s2.a);
  const q = sub(s2.a, s1.a);
  const d = cross(r, s);
  // Parallel when they diverge by less than the tolerance over their length.
  if ((Math.abs(d) / (l1 * l2)) * Math.max(l1, l2) <= tolerance) {
    const offA = Math.abs(cross(r, q)) / l1;
    const offB = Math.abs(cross(r, sub(s2.b, s1.a))) / l1;
    if (offA > tolerance || offB > tolerance) return none();
    const u0 = dot(q, r) / (l1 * l1);
    const u1 = dot(sub(s2.b, s1.a), r) / (l1 * l1);
    const lo = Math.max(0, Math.min(u0, u1));
    const hi = Math.min(1, Math.max(u0, u1));
    // A touch at the ends is a crossing the ends already found.
    if ((hi - lo) * l1 <= tolerance) return none();
    return { points: [], overlaps: [overlap(s1, s2, lo, hi)] };
  }
  const t = cross(q, s) / d;
  const u = cross(q, r) / d;
  if (!within(t, l1, tolerance) || !within(u, l2, tolerance)) return none();
  const t1 = clamp01(t);
  return { points: [{ t1, t2: clamp01(u), point: pointAt(s1, t1, null) }], overlaps: [] };
}

function lineArc(line: Segment, s2: Segment, arc: SegmentArc, l1: number, l2: number, tolerance: number): Intersections {
  const dir = scale(sub(line.b, line.a), 1 / l1);
  const foot = add(line.a, scale(dir, dot(sub(arc.center, line.a), dir)));
  const h = distance(foot, arc.center);
  if (h > arc.radius + tolerance) return none();
  let candidates: Vec2[];
  if (arc.radius - h <= tolerance) candidates = [foot];
  else {
    const half = Math.sqrt((arc.radius - h) * (arc.radius + h));
    candidates = [add(foot, scale(dir, -half)), add(foot, scale(dir, half))];
  }
  return { points: onBoth(candidates, line, null, s2, arc, l1, l2, tolerance), overlaps: [] };
}

function arcArc(s1: Segment, a1: SegmentArc, s2: Segment, a2: SegmentArc, l1: number, l2: number, tolerance: number): Intersections {
  const d = distance(a1.center, a2.center);
  const r1 = a1.radius;
  const r2 = a2.radius;
  if (d <= tolerance) return Math.abs(r1 - r2) <= tolerance ? sameCircle(s1, a1, s2, a2, l1, tolerance) : none();
  if (d > r1 + r2 + tolerance || d < Math.abs(r1 - r2) - tolerance) return none();
  const u = scale(sub(a2.center, a1.center), 1 / d);
  // Along the line of centres, the chord through the crossings is `x` from the first centre.
  const x = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const base = add(a1.center, scale(u, x));
  let candidates: Vec2[];
  if (Math.abs(d - (r1 + r2)) <= tolerance || Math.abs(d - Math.abs(r1 - r2)) <= tolerance) candidates = [base];
  else {
    const h = Math.sqrt(Math.max(0, (r1 - x) * (r1 + x)));
    const n = perp(u);
    candidates = [add(base, scale(n, h)), add(base, scale(n, -h))];
  }
  return { points: onBoth(candidates, s1, a1, s2, a2, l1, l2, tolerance), overlaps: [] };
}

/** Two arcs on one circle: the stretches both cover (one or two). */
function sameCircle(s1: Segment, a1: SegmentArc, s2: Segment, a2: SegmentArc, l1: number, tolerance: number): Intersections {
  // Each arc as a counter-clockwise interval of angles.
  const ccw = (a: SegmentArc) => (a.sweep > 0 ? { start: a.startAngle, span: a.sweep } : { start: a.startAngle + a.sweep, span: -a.sweep });
  const i1 = ccw(a1);
  const i2 = ccw(a2);
  const offset = normalizeAngle(i2.start - i1.start);
  const minimum = tolerance / a1.radius;
  const overlaps: Overlap[] = [];
  for (const shift of [offset, offset - 2 * Math.PI]) {
    const lo = Math.max(0, shift);
    const hi = Math.min(i1.span, shift + i2.span);
    if (hi - lo <= minimum) continue;
    const at = (angle: number): Vec2 => [a1.center[0] + a1.radius * Math.cos(i1.start + angle), a1.center[1] + a1.radius * Math.sin(i1.start + angle)];
    const p = at(lo);
    const q = at(hi);
    let t1: [number, number] = [clamp01(parameterOf(s1, p, a1)), clamp01(parameterOf(s1, q, a1))];
    let t2: [number, number] = [clamp01(parameterOf(s2, p, a2)), clamp01(parameterOf(s2, q, a2))];
    if (t1[0] > t1[1]) {
      t1 = [t1[1], t1[0]];
      t2 = [t2[1], t2[0]];
    }
    overlaps.push({ t1, t2 });
  }
  // A shared stretch shorter than the tolerance is a touch, which the ends found.
  return { points: [], overlaps: overlaps.filter((o) => (o.t1[1] - o.t1[0]) * l1 > tolerance) };
}

/** The candidates that lie on both segments, with their parameters. */
function onBoth(
  candidates: Vec2[],
  s1: Segment,
  arc1: SegmentArc | null,
  s2: Segment,
  arc2: SegmentArc | null,
  l1: number,
  l2: number,
  tolerance: number,
): Crossing[] {
  const crossings: Crossing[] = [];
  for (const p of candidates) {
    const t1 = parameterOf(s1, p, arc1);
    const t2 = parameterOf(s2, p, arc2);
    if (within(t1, l1, tolerance) && within(t2, l2, tolerance)) crossings.push({ t1: clamp01(t1), t2: clamp01(t2), point: p });
  }
  return crossings;
}

function overlap(s1: Segment, s2: Segment, lo: number, hi: number): Overlap {
  return {
    t1: [lo, hi],
    // Only lineLine overlaps through here: both are lines.
    t2: [clamp01(parameterOf(s2, pointAt(s1, lo, null), null)), clamp01(parameterOf(s2, pointAt(s1, hi, null), null))],
  };
}

function swap(found: Intersections): Intersections {
  return {
    points: found.points.map((c) => ({ t1: c.t2, t2: c.t1, point: c.point })),
    overlaps: found.overlaps.map((o) => (o.t2[0] <= o.t2[1] ? { t1: o.t2, t2: o.t1 } : { t1: [o.t2[1], o.t2[0]], t2: [o.t1[1], o.t1[0]] })),
  };
}

/** Whether parameter `t` of a segment `length` long lies on it, give or take the tolerance. */
function within(t: number, length: number, tolerance: number): boolean {
  const slack = tolerance / length;
  return t >= -slack && t <= 1 + slack;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** A parameter within the tolerance of an end is that end. */
function snap(t: number, length: number, tolerance: number): number {
  if (t * length <= tolerance) return 0;
  if ((1 - t) * length <= tolerance) return 1;
  return t;
}
