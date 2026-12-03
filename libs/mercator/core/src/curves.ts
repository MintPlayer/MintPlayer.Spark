import { angleOf, distance, dot, EPSILON, normalize, normalizeAngle, perp, scale, sub, TAU, type Point, type PolylineVertex, type Vec2 } from './geometry';

/**
 * The geometry kernel's tolerance, in drawing units: two points closer than this are one point, and a curve that keeps
 * within this of another over its length lies on it. A micrometre for a drawing in metres (S8, PRD §5.32).
 *
 * Every decision of the kernel (does it cross, touch, overlap, is it parallel) is taken at this tolerance, in local
 * coordinates, never by the sign of a determinant alone: survey coordinates are 10⁵ m from their origin, and a point
 * a nanometre off a line is on it for a surveyor.
 */
export const GEOMETRY_TOLERANCE = 1e-6;

/** A piece of a polyline from `a` to `b`: straight when `bulge` is 0, else an arc with bulge = tan(sweep / 4). */
export interface Segment {
  readonly a: Vec2;
  readonly b: Vec2;
  readonly bulge: number;
}

/** A polyline: its vertices with the bulge of the segment that starts at each, open or closed. */
export interface Polyline {
  readonly vertices: readonly PolylineVertex[];
  readonly closed: boolean;
}

/** The arc a segment follows: its centre, radius, the angle of `a` and the signed sweep (positive counter-clockwise). */
export interface SegmentArc {
  readonly center: Vec2;
  readonly radius: number;
  readonly startAngle: number;
  readonly sweep: number;
}

/** The arc of a segment; null when it is straight (or so short it has no direction). */
export function arcOf(s: Segment): SegmentArc | null {
  if (Math.abs(s.bulge) < EPSILON) return null;
  const chord = distance(s.a, s.b);
  if (chord < EPSILON) return null;
  // Written out, without the vector helpers' arrays (the hot loops call this a great deal, PRD §5.47); the operations
  // are theirs, in their order: the unit chord, its left normal scaled, added to the midpoint.
  const inverse = 1 / chord;
  const ux = (s.b[0] - s.a[0]) * inverse;
  const uy = (s.b[1] - s.a[1]) * inverse;
  // The centre lies on the chord's perpendicular bisector, left of a→b for a counter-clockwise (positive) bulge.
  const k = ((1 - s.bulge * s.bulge) / (4 * s.bulge)) * chord;
  const center: Vec2 = [(s.a[0] + s.b[0]) / 2 + -uy * k, (s.a[1] + s.b[1]) / 2 + ux * k];
  const radius = (chord * (1 + s.bulge * s.bulge)) / (4 * Math.abs(s.bulge));
  return { center, radius, startAngle: Math.atan2(s.a[1] - center[1], s.a[0] - center[0]), sweep: 4 * Math.atan(s.bulge) };
}

/** The arc segment around `center` from `startAngle`, sweeping `sweep` (positive counter-clockwise, under a full turn). */
export function arcSegment(center: Point, radius: number, startAngle: number, sweep: number): Segment {
  return {
    a: [center[0] + radius * Math.cos(startAngle), center[1] + radius * Math.sin(startAngle)],
    b: [center[0] + radius * Math.cos(startAngle + sweep), center[1] + radius * Math.sin(startAngle + sweep)],
    bulge: Math.tan(sweep / 4),
  };
}

/** A segment's length, along the arc for an arc segment. */
//
// `arc`, where a function takes it, is the segment's own `arcOf(s)`, for a caller that has it already: the hot loops
// (intersections, the offset) would otherwise compute one arc a dozen times. Left out, it is computed.

export function segmentLength(s: Segment, arc: SegmentArc | null = arcOf(s)): number {
  return arc ? arc.radius * Math.abs(arc.sweep) : distance(s.a, s.b);
}

/** The point at parameter `t` (0 at `a`, 1 at `b`, proportional to length); a line extrapolates outside [0, 1]. */
export function pointAt(s: Segment, t: number, known?: SegmentArc | null): Vec2 {
  if (t === 0) return s.a;
  if (t === 1) return s.b;
  const arc = known === undefined ? arcOf(s) : known;
  if (!arc) return [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t];
  const angle = arc.startAngle + arc.sweep * t;
  return [arc.center[0] + arc.radius * Math.cos(angle), arc.center[1] + arc.radius * Math.sin(angle)];
}

/** The unit direction of travel at parameter `t`. */
export function tangentAt(s: Segment, t: number): Vec2 {
  const arc = arcOf(s);
  if (!arc) return normalize(sub(s.b, s.a));
  const radial = normalize(sub(pointAt(s, t), arc.center));
  return arc.sweep > 0 ? perp(radial) : scale(perp(radial), -1);
}

/** The part of a segment from parameter `t0` to `t1`; reversed when `t1` < `t0`. */
export function subSegment(s: Segment, t0: number, t1: number): Segment {
  const arc = arcOf(s);
  return {
    a: pointAt(s, t0),
    b: pointAt(s, t1),
    bulge: arc ? Math.tan((arc.sweep * (t1 - t0)) / 4) : 0,
  };
}

/** The segment run the other way. */
export function reverseSegment(s: Segment): Segment {
  return { a: s.b, b: s.a, bulge: -s.bulge };
}

/**
 * The parameter of the point of the segment's carrier nearest `p`, unclamped: on a line's infinite line, or on an
 * arc's circle measured from `a` in the arc's direction (negative when `p` lies just before the start).
 */
export function parameterOf(s: Segment, p: Point, arc: SegmentArc | null = arcOf(s)): number {
  if (!arc) {
    const ab = sub(s.b, s.a);
    const l2 = dot(ab, ab);
    return l2 < EPSILON * EPSILON ? 0 : dot(sub(p, s.a), ab) / l2;
  }
  const sweep = Math.abs(arc.sweep);
  const turned = angleOf(sub(p, arc.center)) - arc.startAngle;
  const t = normalizeAngle(arc.sweep > 0 ? turned : -turned) / sweep;
  if (t <= 1) return t;
  // Past the end: measure it from whichever end is nearer along the circle.
  const before = t - TAU / sweep;
  return t - 1 <= -before ? t : before;
}

/** The parameter in [0, 1] of the segment's point nearest `p`. */
export function closestParameter(s: Segment, p: Point, arc: SegmentArc | null = arcOf(s)): number {
  const t = parameterOf(s, p, arc);
  if (t >= 0 && t <= 1) return t;
  if (!arc) return t < 0 ? 0 : 1;
  return distance(p, s.a) <= distance(p, s.b) ? 0 : 1;
}

/** How far `p` is from the segment. */
export function distanceToSegment(s: Segment, p: Point): number {
  return distance(p, pointAt(s, closestParameter(s, p)));
}

/** A polyline's segments in order (the closing one too, when closed). */
export function segmentsOf(vertices: readonly PolylineVertex[], closed: boolean): Segment[] {
  const n = vertices.length;
  const count = closed ? n : n - 1;
  const segments: Segment[] = [];
  for (let i = 0; i < count; i++) {
    const v = vertices[i];
    const w = vertices[(i + 1) % n];
    segments.push({ a: [v[0], v[1]], b: [w[0], w[1]], bulge: v[2] });
  }
  return segments;
}

/** The polyline that runs through consecutive segments (each starting where the previous ends). */
export function polylineOf(segments: readonly Segment[], closed: boolean): Polyline {
  const vertices: PolylineVertex[] = segments.map((s) => [s.a[0], s.a[1], s.bulge]);
  if (!closed && segments.length > 0) {
    const last = segments[segments.length - 1].b;
    vertices.push([last[0], last[1], 0]);
  }
  return { vertices, closed };
}

/** The polyline run the other way. */
export function reversePolyline(polyline: Polyline): Polyline {
  const segments = segmentsOf(polyline.vertices, polyline.closed).map(reverseSegment).reverse();
  return polylineOf(segments, polyline.closed);
}
