import { circleIntersections, distance, EPSILON, inverse, lineCircleIntersections, lineIntersection, normalizeAngle, projectOnLine, type Inverse, type Point, type Vec2 } from '@mintplayer/mercator-core';

// The surveyor's constructions (surveying PRD D20), in drawing units and radians. A bearing is clockwise from grid north,
// in [0, 2π), as `mercator-core`'s `inverse` and `angles` have it; the page converts to and from the user's unit.
// "No solution" is null or an empty list, never a throw: the command says so and asks again.

/** The unit vector of a bearing: east is its sine, north its cosine. */
export const bearingDirection = (bearing: number): Vec2 => [Math.sin(bearing), Math.cos(bearing)];

/** The point `distance` away from `from` along `bearing` (COGO's polar point; a negative distance runs backwards). */
export function polarPoint(from: Point, bearing: number, length: number): Vec2 {
  return [from[0] + length * Math.sin(bearing), from[1] + length * Math.cos(bearing)];
}

/** The bearing that lies `angle` clockwise from the direction `from` → `reference`; null when the two are one point. */
export function bearingFromReference(from: Point, reference: Point, angle: number): number | null {
  if (distance(from, reference) < EPSILON) return null;
  return normalizeAngle(inverse(from, reference).bearing + angle);
}

/** The point on `bearing1` from `p1` and on `bearing2` from `p2` (both lines run on both ways); null for parallel bearings. */
export function intersectBearings(p1: Point, bearing1: number, p2: Point, bearing2: number): Vec2 | null {
  const a = bearingDirection(bearing1);
  const b = bearingDirection(bearing2);
  return lineIntersection(p1, [p1[0] + a[0], p1[1] + a[1]], p2, [p2[0] + b[0], p2[1] + b[1]]);
}

/** The points `d1` from `p1` and `d2` from `p2`: none when the circles do not meet, one when they touch, else two. */
export function intersectDistances(p1: Point, d1: number, p2: Point, d2: number): Vec2[] {
  if (!(d1 >= 0) || !(d2 >= 0)) return [];
  return circleIntersections(p1, d1, p2, d2);
}

/** The points on `bearing` from `p1` (the line runs on both ways) that are `length` from `p2`: none, one or two. */
export function intersectBearingDistance(p1: Point, bearing: number, p2: Point, length: number): Vec2[] {
  if (!(length >= 0)) return [];
  const along = bearingDirection(bearing);
  return lineCircleIntersections(p1, [p1[0] + along[0], p1[1] + along[1]], p2, length);
}

/** Of the solutions the one nearest `cursor`, or the other one when `other` (the option); null without solutions. */
export function chooseSolution(solutions: readonly Vec2[], cursor: Point, other = false): Vec2 | null {
  if (solutions.length === 0) return null;
  const byDistance = [...solutions].sort((a, b) => distance(a, cursor) - distance(b, cursor));
  return other && byDistance.length > 1 ? byDistance[1] : byDistance[0];
}

/** The foot of the perpendicular from `p` to the line through `a` and `b`; null when `a` and `b` are one point. */
export function perpendicularFoot(p: Point, a: Point, b: Point): Vec2 | null {
  return distance(a, b) < EPSILON ? null : projectOnLine(p, a, b);
}

/** A point on a line by its station (along it from `a` towards `b`) and its offset (beside it, positive to the right). */
export interface StationOffset {
  readonly station: number;
  readonly offset: number;
}

/** The point at `station` along the line `a` → `b` and `offset` beside it, to the right when positive; null for a null line. */
export function pointAtStation(a: Point, b: Point, station: number, offset: number): Vec2 | null {
  const length = distance(a, b);
  if (length < EPSILON) return null;
  const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  // To the right of u, looking along it: a clockwise quarter turn, as bearings run.
  return [a[0] + station * u[0] + offset * u[1], a[1] + station * u[1] - offset * u[0]];
}

/** The inverse of {@link pointAtStation}: where `p` stands along and beside the line `a` → `b`; null for a null line. */
export function stationOffsetOf(p: Point, a: Point, b: Point): StationOffset | null {
  const length = distance(a, b);
  if (length < EPSILON) return null;
  const u: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const dx = p[0] - a[0];
  const dy = p[1] - a[1];
  return { station: dx * u[0] + dy * u[1], offset: dx * u[1] - dy * u[0] };
}

/** The bearing and distance between two points (COGO's inverse), which makes no point: `mercator-core`'s. */
export const inverseOf = (from: Point, to: Point): Inverse => inverse(from, to);
