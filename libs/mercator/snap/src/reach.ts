import {
  arcOf,
  arcSegment,
  circleIntersections,
  distance,
  GEOMETRY_TOLERANCE,
  lineCircleIntersections,
  lineIntersection,
  normalizeAngle,
  polylineOf,
  segmentLength,
  segmentsOf,
  TAU,
  type Segment,
  type Polyline,
  type TangentCurve,
  type Vec2,
} from '@mintplayer/mercator-core';

// Where a line or an arc reaches a boundary's line or circle, extended (styles PRD D44): the geometry of Pythagoras'
// "Verleng/Verkort geselecteerde lijnen" and "Verbind/Verkort/Projecteer". Pure, on the curve alone; `more-modify.ts`
// puts it on entities.

/** An open line or arc: the shapes these commands change. An arc sweeps `sweep` from `start`, counter-clockwise when positive. */
export type OpenCurve =
  | { readonly kind: 'line'; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: 'arc'; readonly center: Vec2; readonly radius: number; readonly start: number; readonly sweep: number };

const SAME = GEOMETRY_TOLERANCE * 10;

/** The line or arc a polyline is: one straight segment, or arc segments of one circle end to end; null for anything else. */
export function openCurveOf(polyline: Polyline): OpenCurve | null {
  if (polyline.closed) return null;
  const segments = segmentsOf(polyline.vertices, false).filter((s) => segmentLength(s) > GEOMETRY_TOLERANCE);
  if (segments.length === 0) return null;
  const first = arcOf(segments[0]);
  if (first === null) return segments.length === 1 ? { kind: 'line', a: segments[0].a, b: segments[0].b } : null;
  let sweep = 0;
  for (let i = 0; i < segments.length; i++) {
    const arc = arcOf(segments[i]);
    if (arc === null || Math.sign(arc.sweep) !== Math.sign(first.sweep)) return null;
    if (distance(arc.center, first.center) > SAME || Math.abs(arc.radius - first.radius) > SAME) return null;
    if (i > 0 && distance(segments[i - 1].b, segments[i].a) > SAME) return null;
    sweep += arc.sweep;
  }
  return Math.abs(sweep) < TAU - 1e-6 ? { kind: 'arc', center: first.center, radius: first.radius, start: first.startAngle, sweep } : null;
}

/** The curve as a polyline: an arc over half a turn in two segments, as a bulge cannot hold more. */
export function curvePolyline(curve: OpenCurve): Polyline {
  if (curve.kind === 'line') return polylineOf([{ a: curve.a, b: curve.b, bulge: 0 }], false);
  const { center, radius, start, sweep } = curve;
  return polylineOf(
    Math.abs(sweep) > Math.PI
      ? [arcSegment(center, radius, start, sweep / 2), arcSegment(center, radius, start + sweep / 2, sweep / 2)]
      : [arcSegment(center, radius, start, sweep)],
    false,
  );
}

/** The infinite line or the whole circle the curve lies on. */
export function carrierOf(curve: OpenCurve): TangentCurve {
  return curve.kind === 'line' ? { kind: 'line', a: curve.a, b: curve.b } : { kind: 'circle', center: curve.center, radius: curve.radius };
}

/** The points where the curve's carrier meets the boundary's, past the curve's ends too. */
export function crossings(curve: OpenCurve, boundary: TangentCurve): Vec2[] {
  if (curve.kind === 'line') {
    if (boundary.kind === 'line') {
      const point = lineIntersection(curve.a, curve.b, boundary.a, boundary.b);
      return point === null ? [] : [point];
    }
    return lineCircleIntersections(curve.a, curve.b, boundary.center, boundary.radius);
  }
  return boundary.kind === 'line'
    ? lineCircleIntersections(boundary.a, boundary.b, curve.center, curve.radius)
    : circleIntersections(curve.center, curve.radius, boundary.center, boundary.radius);
}

// A point's place along the curve, `s`: from 0 at its start to `lengthOf` at its end, in length for a line and in turned
// angle for an arc. A point on the carrier past the end has s above the length, one before the start has s below 0; on
// an arc's gap the point belongs to the nearer end.
export const lengthOf = (curve: OpenCurve): number => (curve.kind === 'line' ? distance(curve.a, curve.b) : Math.abs(curve.sweep));
export const toleranceOf = (curve: OpenCurve): number => (curve.kind === 'line' ? GEOMETRY_TOLERANCE : GEOMETRY_TOLERANCE / curve.radius);

export function placeOf(curve: OpenCurve, p: Vec2): number {
  if (curve.kind === 'line') {
    const length = distance(curve.a, curve.b);
    return ((p[0] - curve.a[0]) * (curve.b[0] - curve.a[0]) + (p[1] - curve.a[1]) * (curve.b[1] - curve.a[1])) / length;
  }
  const angle = Math.atan2(p[1] - curve.center[1], p[0] - curve.center[0]);
  const u = normalizeAngle(Math.sign(curve.sweep) * (angle - curve.start));
  const length = Math.abs(curve.sweep);
  return u > length + (TAU - length) / 2 ? u - TAU : u;
}

/** The curve with its `end` carried to place `s`; null when nothing would be left of it, or a whole turn. */
export function withEnd(curve: OpenCurve, end: 'start' | 'end', s: number): OpenCurve | null {
  const length = lengthOf(curve);
  const left = end === 'end' ? s : length - s;
  if (!(left > toleranceOf(curve))) return null;
  if (curve.kind === 'line') {
    const unit: Vec2 = [(curve.b[0] - curve.a[0]) / length, (curve.b[1] - curve.a[1]) / length];
    const at: Vec2 = [curve.a[0] + unit[0] * s, curve.a[1] + unit[1] * s];
    return end === 'end' ? { kind: 'line', a: curve.a, b: at } : { kind: 'line', a: at, b: curve.b };
  }
  if (left >= TAU - 1e-6) return null;
  const sign = Math.sign(curve.sweep);
  return { ...curve, start: end === 'end' ? curve.start : curve.start + sign * s, sweep: sign * left };
}

/**
 * EXTEND or TRIM at one boundary (Pythagoras' selected-lines commands): `extend` carries the nearer end past which the
 * boundary's line or circle, extended, crosses the curve's own; `trim` cuts the shorter stretch of the curve beyond a
 * crossing inside it. Null when the curve does not change: no crossing in reach, or none of the right kind.
 */
export function reachCurve(curve: OpenCurve, boundary: TangentCurve, mode: 'extend' | 'trim'): OpenCurve | null {
  const length = lengthOf(curve);
  const tolerance = toleranceOf(curve);
  let best: { cost: number; end: 'start' | 'end'; s: number } | null = null;
  for (const point of crossings(curve, boundary)) {
    const s = placeOf(curve, point);
    let candidate: { cost: number; end: 'start' | 'end'; s: number } | null = null;
    if (mode === 'extend') {
      if (s > length + tolerance) candidate = { cost: s - length, end: 'end', s };
      else if (s < -tolerance) candidate = { cost: -s, end: 'start', s };
    } else if (s > tolerance && s < length - tolerance) {
      candidate = length - s <= s ? { cost: length - s, end: 'end', s } : { cost: s, end: 'start', s };
    }
    if (candidate !== null && (best === null || candidate.cost < best.cost)) best = candidate;
  }
  return best === null ? null : withEnd(curve, best.end, best.s);
}

/**
 * The end of the curve nearest `pick` carried to `to`, which is taken along the curve's carrier (the end follows the
 * cursor). Null when `to` lies on the far side of the other end, or leaves nothing.
 */
export function moveEnd(curve: OpenCurve, pick: Vec2, to: Vec2): OpenCurve | null {
  const [first, last] = endPoints(curve);
  const end = distance(pick, first) < distance(pick, last) ? 'start' : 'end';
  return withEnd(curve, end, placeOf(curve, to));
}

/** The line or arc a single segment is. */
export function openCurveOfSegment(segment: Segment): OpenCurve {
  const arc = arcOf(segment);
  return arc === null ? { kind: 'line', a: segment.a, b: segment.b } : { kind: 'arc', center: arc.center, radius: arc.radius, start: arc.startAngle, sweep: arc.sweep };
}

/** The segments of a curve: one, or two for an arc over half a turn. */
export function curveSegments(curve: OpenCurve): Segment[] {
  return segmentsOf(curvePolyline(curve).vertices, false);
}

/**
 * Connect's change to one curve (docs/mercator_line_tools_PRD.md D2, F8): the curve meets `to`, a point on its carrier. Past
 * an end the nearer end runs on to it (an arc by as little as possible); inside the curve it is cut back, and the part that
 * holds `pick` stays. Null when `to` is already an end, or the change would leave nothing.
 */
export function connectCurve(curve: OpenCurve, pick: Vec2, to: Vec2): OpenCurve | null {
  const length = lengthOf(curve);
  const tolerance = toleranceOf(curve);
  const s = placeOf(curve, to);
  if (s > length + tolerance) return withEnd(curve, 'end', s);
  if (s < -tolerance) return withEnd(curve, 'start', s);
  if (s <= tolerance || s >= length - tolerance) return null;
  return placeOf(curve, pick) < s ? withEnd(curve, 'end', s) : withEnd(curve, 'start', s);
}

/** A curve's first and last points. */
export function endPoints(curve: OpenCurve): [Vec2, Vec2] {
  if (curve.kind === 'line') return [curve.a, curve.b];
  const at = (angle: number): Vec2 => [curve.center[0] + curve.radius * Math.cos(angle), curve.center[1] + curve.radius * Math.sin(angle)];
  return [at(curve.start), at(curve.start + curve.sweep)];
}
