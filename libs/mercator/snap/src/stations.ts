import {
  add,
  angleOf,
  angleOnArc,
  cross,
  distance,
  dot,
  GEOMETRY_TOLERANCE,
  lineCircleIntersections,
  normalize,
  perp,
  scale,
  sub,
  type TangentCurve,
  type Vec2,
} from '@mintplayer/mercator-core';
import type { Primitive } from './primitives';

// The geometry behind PAR and PERP, Pythagoras' way (styles PRD D40): a start on a line has three station fields, and the
// end is held to a line through the start and takes the first curve it meets.

/** A start on a line: the perpendicular distance to the reference, then the distance from the line's nearer end, then from its other end. */
export type StationField = 'perpendicular' | 'fromNear' | 'fromFar';

/** The fields in the order Tab moves through them: the perpendicular distance blinks first (D40). */
export const STATION_FIELDS: readonly StationField[] = ['perpendicular', 'fromNear', 'fromFar'];

/** The line a start lies on, from its first end to its second. */
export interface StationLine {
  readonly a: Vec2;
  readonly b: Vec2;
}

/**
 * The start a station field gives, on `line`, or null when the field gives none (a line parallel to the reference has no
 * perpendicular distance to set, a typed distance below nothing). `near` is where the cursor is: the end the distances
 * count from is the one nearer to it, and of the two points at a perpendicular distance (either side of the reference)
 * the nearer one is taken.
 */
export function stationPoint(reference: TangentCurve, line: StationLine, field: StationField, value: number, near: Vec2): Vec2 | null {
  if (!Number.isFinite(value) || value < 0) return null;
  const length = distance(line.a, line.b);
  if (!(length > GEOMETRY_TOLERANCE)) return null;
  const nearIsA = distance(near, line.a) <= distance(near, line.b);
  const [first, second] = nearIsA ? [line.a, line.b] : [line.b, line.a];
  const u = normalize(sub(second, first));
  if (field === 'fromNear') return add(first, scale(u, value));
  if (field === 'fromFar') return add(second, scale(u, -value));

  const candidates: Vec2[] = [];
  if (reference.kind === 'line') {
    const r = normalize(sub(reference.b, reference.a));
    // The signed distance of first + t·u from the reference is s0 + t·k.
    const s0 = cross(r, sub(first, reference.a));
    const k = cross(r, u);
    if (Math.abs(k) <= GEOMETRY_TOLERANCE) return null;
    for (const sign of [1, -1]) candidates.push(add(first, scale(u, (sign * value - s0) / k)));
  } else {
    for (const radius of [reference.radius + value, reference.radius - value]) {
      if (radius > GEOMETRY_TOLERANCE) candidates.push(...lineCircleIntersections(line.a, line.b, reference.center, radius));
    }
  }
  candidates.sort((p, q) => distance(p, near) - distance(q, near));
  return candidates[0] ?? null;
}

/**
 * The line the new line is held to, through `start` (D40): parallel or perpendicular to a line. A circle or an arc has a
 * radius to be perpendicular to, and a tangent to be parallel to: of the two tangents from the start, the one nearer the
 * cursor's direction (a line runs both ways). Null when there is none (inside the circle, or the start at its centre).
 */
export function heldLine(reference: TangentCurve, start: Vec2, cursor: Vec2, mode: 'parallel' | 'perpendicular'): { point: Vec2; direction: Vec2 } | null {
  if (reference.kind === 'line') {
    const u = normalize(sub(reference.b, reference.a));
    if (u[0] === 0 && u[1] === 0) return null;
    return { point: start, direction: mode === 'parallel' ? u : perp(u) };
  }
  const toStart = sub(start, reference.center);
  const d = Math.hypot(toStart[0], toStart[1]);
  if (!(d > GEOMETRY_TOLERANCE)) return null;
  const radial = scale(toStart, 1 / d);
  if (mode === 'perpendicular') return { point: start, direction: radial };
  if (d < reference.radius - GEOMETRY_TOLERANCE) return null;
  if (d <= reference.radius + GEOMETRY_TOLERANCE) return { point: start, direction: perp(radial) };
  // The tangents leave the line to the centre by asin(r/d) either way.
  const towards = scale(radial, -1);
  const turn = Math.asin(reference.radius / d);
  const rotate = (v: Vec2, a: number): Vec2 => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  const pull = sub(cursor, start);
  const [one, other] = [rotate(towards, turn), rotate(towards, -turn)];
  return { point: start, direction: Math.abs(dot(one, pull)) >= Math.abs(dot(other, pull)) ? one : other };
}

/**
 * Where the infinite line through `point` along `direction` meets a curve: a segment within its ends, an arc within its
 * sweep or a circle; of two meetings the one nearer to `near` (the line's point by default). Null for none.
 */
export function meetsCurve(point: Vec2, direction: Vec2, curve: Primitive, near: Vec2 = point): Vec2 | null {
  if (curve.k === 'point') return null;
  const d = normalize(direction);
  if (curve.k === 'segment') {
    const e = sub(curve.b, curve.a);
    const denominator = cross(e, d);
    if (Math.abs(denominator) <= GEOMETRY_TOLERANCE * Math.hypot(e[0], e[1])) return null;
    const t = cross(sub(point, curve.a), d) / denominator;
    const slack = GEOMETRY_TOLERANCE / Math.max(Math.hypot(e[0], e[1]), GEOMETRY_TOLERANCE);
    return t >= -slack && t <= 1 + slack ? add(curve.a, scale(e, t)) : null;
  }
  const hits = lineCircleIntersections(point, add(point, d), curve.c, curve.r).filter((p) => curve.full || angleOnArc(angleOf(sub(p, curve.c)), curve.start, curve.end));
  hits.sort((p, q) => distance(p, near) - distance(q, near));
  return hits[0] ?? null;
}
