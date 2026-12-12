import {
  add,
  angleOf,
  angleOnArc,
  circleIntersections,
  cross,
  distance,
  dot,
  GEOMETRY_TOLERANCE,
  lineCircleIntersections,
  normalize,
  perp,
  polar,
  scale,
  sub,
  type TangentCurve,
  type Vec2,
} from '@mintplayer/mercator-core';
import type { Primitive } from './primitives';

// A point on a shape, placed by its distances (docs/mercator_point_on_shape_PRD.md), and the geometry behind PAR and PERP,
// Pythagoras' way (styles PRD D40). A shape is a `Track`, a curve measured along itself; a `Station` is a track with two
// neighbouring points (D7), the two distances running between them along the curve (D8).

const TWO_PI = Math.PI * 2;
/** Steps a full turn takes in a leg drawn on a curve. */
const STEPS_PER_TURN = 64;

const mod = (a: number, m: number): number => ((a % m) + m) % m;

/** The carrier a track runs on, for the tests whether it is PERP's reference or parallel to it. */
export type Carrier =
  | { readonly kind: 'line'; readonly a: Vec2; readonly b: Vec2 }
  | { readonly kind: 'circle'; readonly center: Vec2; readonly radius: number }
  | null;

/**
 * A curve measured along itself, by its arc length `s`. An open curve runs from 0 to `length`; a closed one (a circle, a
 * whole ellipse) has no ends, its `s` wraps by `length`. A line continues past its ends on its extension, an arc round its
 * circle.
 */
export interface Track {
  readonly kind: 'segment' | 'arc' | 'circle' | 'chain';
  /** From the first end to the other (open), or all the way round (closed). */
  readonly length: number;
  readonly closed: boolean;
  /** How far past a neighbour a distance may run: a line's extension has no end, a curve goes up to a full turn. */
  readonly reach: number;
  /** After this many `s` the carrier repeats; infinite for a line and an open chain. */
  readonly period: number;
  readonly carrier: Carrier;
  /** The point at `s`; null where the curve does not go (an open chain beyond its ends). */
  at(s: number): Vec2 | null;
  /** The `s` of the point of the curve nearest to `point`, within the curve's own run. */
  param(point: Vec2): number;
  /** The curve from `from` to `to` as a polyline, either way round. */
  path(from: number, to: number): Vec2[];
  /** The `s` where the carrier meets the infinite line through `a` and `b`. */
  line(a: Vec2, b: Vec2): number[];
  /** The `s` where the carrier meets a circle. */
  circle(center: Vec2, radius: number): number[];
}

/** A line segment, or a polyline's straight piece: its two ends, with the line's extension beyond them. */
export function segmentTrack(a: Vec2, b: Vec2): Track | null {
  const length = distance(a, b);
  if (!(length > GEOMETRY_TOLERANCE)) return null;
  const u = normalize(sub(b, a));
  return {
    kind: 'segment',
    length,
    closed: false,
    reach: Infinity,
    period: Infinity,
    carrier: { kind: 'line', a, b },
    at: (s) => (Number.isFinite(s) ? add(a, scale(u, s)) : null),
    param: (p) => Math.min(length, Math.max(0, dot(sub(p, a), u))),
    path: (from, to) => [add(a, scale(u, from)), add(a, scale(u, to))],
    line: (p, q) => {
      const d = normalize(sub(q, p));
      const k = cross(u, d);
      return Math.abs(k) <= 1e-12 ? [] : [cross(sub(p, a), d) / k];
    },
    circle: (c, r) => lineCircleIntersections(a, b, c, r).map((point) => dot(sub(point, a), u)),
  };
}

/** An arc (counter-clockwise from `start` to `end`, from its first end) or a whole circle (`full`, from angle 0). */
export function circleTrack(center: Vec2, radius: number, start: number, end: number, full: boolean): Track | null {
  if (!(radius > GEOMETRY_TOLERANCE)) return null;
  const from = full ? 0 : start;
  const sweep = full ? TWO_PI : mod(end - start, TWO_PI);
  const length = sweep * radius;
  const around = TWO_PI * radius;
  const paramOf = (point: Vec2): number => mod(angleOf(sub(point, center)) - from, TWO_PI) * radius;
  return {
    kind: full ? 'circle' : 'arc',
    length,
    closed: full,
    reach: around,
    period: around,
    carrier: { kind: 'circle', center, radius },
    at: (s) => (Number.isFinite(s) ? polar(center, from + s / radius, radius) : null),
    param: (p) => {
      const s = paramOf(p);
      if (full || s <= length) return s;
      // Past the arc's end: the nearer end, round either way.
      return s - length < around - s ? length : 0;
    },
    path: (a, b) => {
      const steps = Math.max(1, Math.ceil((STEPS_PER_TURN * Math.abs(b - a)) / around));
      const points: Vec2[] = [];
      for (let i = 0; i <= steps; i++) points.push(polar(center, from + (a + ((b - a) * i) / steps) / radius, radius));
      return points;
    },
    line: (p, q) => lineCircleIntersections(p, q, center, radius).map(paramOf),
    circle: (c, r) => circleIntersections(center, radius, c, r).map(paramOf),
  };
}

/**
 * A chain of chords, an ellipse's (D7, D8): its length is the sum of the chords, which is the curve's to within the
 * tessellation. `points` run from the first end to the other; a `closed` chain does not repeat its first point.
 */
export function chainTrack(points: readonly Vec2[], closed: boolean): Track | null {
  const count = closed ? points.length : points.length - 1;
  if (count < 1) return null;
  const starts: number[] = [];
  const lengths: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const length = distance(points[i], points[(i + 1) % points.length]);
    starts.push(total);
    lengths.push(length);
    total += length;
  }
  if (!(total > GEOMETRY_TOLERANCE)) return null;
  const whole = total;
  const pointAt = (s: number): Vec2 => {
    // The last chord whose start is not past `s`.
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = points[lo];
    const b = points[(lo + 1) % points.length];
    const t = lengths[lo] > 0 ? (s - starts[lo]) / lengths[lo] : 0;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const slack = GEOMETRY_TOLERANCE;
  const chord = (i: number): { a: Vec2; b: Vec2; u: Vec2 } => {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    return { a, b, u: normalize(sub(b, a)) };
  };
  return {
    kind: 'chain',
    length: whole,
    closed,
    reach: closed ? whole : Infinity,
    period: closed ? whole : Infinity,
    carrier: null,
    at: (s) => {
      if (!Number.isFinite(s)) return null;
      if (closed) return pointAt(mod(s, whole));
      return s < -slack || s > whole + slack ? null : pointAt(Math.min(whole, Math.max(0, s)));
    },
    param: (p) => {
      let best = Infinity;
      let at = 0;
      for (let i = 0; i < count; i++) {
        const { a, u } = chord(i);
        const t = Math.min(lengths[i], Math.max(0, dot(sub(p, a), u)));
        const d = distance(p, add(a, scale(u, t)));
        if (d < best) {
          best = d;
          at = starts[i] + t;
        }
      }
      return closed ? mod(at, whole) : at;
    },
    path: (from, to) => {
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const out: Vec2[] = [];
      if (closed) {
        for (let turn = Math.floor(lo / whole); turn <= Math.floor(hi / whole); turn++) {
          for (let i = 0; i < count; i++) {
            const position = starts[i] + turn * whole;
            if (position > lo + slack && position < hi - slack) out.push(points[i]);
          }
        }
      } else {
        for (let i = 1; i < count; i++) if (starts[i] > lo + slack && starts[i] < hi - slack) out.push(points[i]);
      }
      const ends = [pointAt(closed ? mod(lo, whole) : Math.min(whole, Math.max(0, lo))), pointAt(closed ? mod(hi, whole) : Math.min(whole, Math.max(0, hi)))];
      const run = [ends[0], ...out, ends[1]];
      return from <= to ? run : run.reverse();
    },
    line: (p, q) => {
      const d = normalize(sub(q, p));
      const found: number[] = [];
      for (let i = 0; i < count; i++) {
        const { a, u } = chord(i);
        const k = cross(u, d);
        if (Math.abs(k) <= 1e-12) continue;
        const t = cross(sub(p, a), d) / k;
        if (t >= -slack && t <= lengths[i] + slack) found.push(starts[i] + Math.min(lengths[i], Math.max(0, t)));
      }
      return found;
    },
    circle: (c, r) => {
      const found: number[] = [];
      for (let i = 0; i < count; i++) {
        const { a, b, u } = chord(i);
        for (const point of lineCircleIntersections(a, b, c, r)) {
          const t = dot(sub(point, a), u);
          if (t >= -slack && t <= lengths[i] + slack) found.push(starts[i] + Math.min(lengths[i], Math.max(0, t)));
        }
      }
      return found;
    },
  };
}

/** The track of a snappable curve: a straight segment, an arc or a circle. A chord belongs to a chain, which the session gathers. */
export function trackOf(p: Extract<Primitive, { k: 'segment' | 'arc' }>): Track | null {
  if (p.k === 'segment') return p.chord === true ? null : segmentTrack(p.a, p.b);
  return circleTrack(p.c, p.r, p.start, p.end, p.full);
}

/**
 * Two neighbouring points on a track, and the stretch between them (D7, D8). The point of the click lies between them. The
 * `near` neighbour is the one nearer the click along the curve, fixed at the click (D17); a distance counts from it, or
 * from the `far` one, and the two add up to the `span`.
 */
export class Station {
  /** The stretch between the neighbours, along the curve. */
  readonly span: number;
  /** The neighbour nearer the click, and the other. */
  readonly sNear: number;
  readonly sFar: number;
  /** +1 where `near` is the first neighbour (distances run up the curve), -1 where it is the second. */
  readonly dir: 1 | -1;
  readonly near: Vec2;
  readonly far: Vec2;

  /** `s0` and `s1` are the neighbours' places, `click` where the click or the cursor is, between them. */
  constructor(
    readonly track: Track,
    readonly s0: number,
    readonly s1: number,
    click: number,
  ) {
    this.span = s1 - s0;
    const nearFirst = click - s0 <= s1 - click;
    this.dir = nearFirst ? 1 : -1;
    this.sNear = nearFirst ? s0 : s1;
    this.sFar = nearFirst ? s1 : s0;
    this.near = track.at(this.sNear) ?? [0, 0];
    this.far = track.at(this.sFar) ?? [0, 0];
  }

  /** The place of a point on the curve, taken the way round that lies nearest the stretch. */
  sOfPoint(point: Vec2): number {
    return this.reduce(this.track.param(point), (this.s0 + this.s1) / 2);
  }

  /** `s` moved by whole periods to lie nearest `around`. */
  reduce(s: number, around: number): number {
    const period = this.track.period;
    return Number.isFinite(period) ? s + period * Math.round((around - s) / period) : s;
  }

  /** The distance from the `near` neighbour towards the other, at `s`: negative before it, more than the span past the other. */
  nearValue(s: number): number {
    return this.dir * (s - this.sNear);
  }

  /** The distance from the `far` neighbour towards the other: the span less `nearValue`. */
  farValue(s: number): number {
    return this.span - this.nearValue(s);
  }

  sOfNear(value: number): number {
    return this.sNear + this.dir * value;
  }

  sOfFar(value: number): number {
    return this.sFar - this.dir * value;
  }

  /** Whether `s` is within the curve's reach of both neighbours: a line goes on for ever, a curve up to a full turn. */
  reachable(s: number): boolean {
    const reach = this.track.reach + GEOMETRY_TOLERANCE;
    return Math.abs(s - this.sNear) <= reach && Math.abs(s - this.sFar) <= reach;
  }

  /** The point at `s`, null where the curve does not reach. */
  pointAt(s: number): Vec2 | null {
    return Number.isFinite(s) && this.reachable(s) ? this.track.at(s) : null;
  }

  /** The legs for the canvas (D19): from the `near` neighbour to `s`, and from `s` to the `far` one, along the curve. */
  legs(s: number): readonly [readonly Vec2[], readonly Vec2[]] {
    return [this.track.path(this.sNear, s), this.track.path(s, this.sFar)];
  }

  /** The points at each nth of the stretch between the neighbours (D16): n - 1 of them. */
  divisions(n: number): Vec2[] {
    const points: Vec2[] = [];
    for (let k = 1; k < n; k++) {
      const point = this.track.at(this.s0 + (this.span * k) / n);
      if (point !== null) points.push(point);
    }
    return points;
  }

  /**
   * Of the places `candidates` (the carrier's meetings with a line or a circle) the one whose point is nearest `near`, among
   * those the curve reaches. Null when there is none.
   */
  nearest(candidates: readonly number[], near: Vec2, around: number): number | null {
    let best: number | null = null;
    let bestDistance = Infinity;
    for (const candidate of candidates) {
      const s = this.reduce(candidate, around);
      const point = this.pointAt(s);
      if (point === null) continue;
      const d = distance(point, near);
      if (d < bestDistance) {
        bestDistance = d;
        best = s;
      }
    }
    return best;
  }
}

/**
 * The station a click on a track has (D7). An open curve measures between its own ends. A closed one (a circle, a whole
 * ellipse) measures between the nearest `crossings` (their places on the track) either side of the click: crossed once, the
 * one crossing is both neighbours, a full turn apart; crossed by nothing, there is no station.
 */
export function stationOf(track: Track, click: Vec2, crossings: readonly number[] | null): Station | null {
  const p = track.param(click);
  if (!track.closed) return new Station(track, 0, track.length, p);
  if (crossings === null || crossings.length === 0) return null;
  const length = track.length;
  // Where two shapes cross at one point (a polyline's vertex) it is found twice, a hair apart: one crossing.
  const places = crossings
    .map((c) => mod(c, length))
    .sort((a, b) => a - b)
    .filter((c, i, all) => i === 0 || c - all[i - 1] > GEOMETRY_TOLERANCE);
  if (places.length > 1 && places[places.length - 1] - places[0] > length - GEOMETRY_TOLERANCE) places.pop();
  const behind = places.filter((c) => c <= p);
  const ahead = places.filter((c) => c > p);
  const before = behind.length > 0 ? behind[behind.length - 1] : places[places.length - 1] - length;
  const after = ahead.length > 0 ? ahead[0] : places[0] + length;
  return after - before > GEOMETRY_TOLERANCE ? new Station(track, before, after, p) : null;
}

/** The perpendicular distance of a point to a line or a circle (PERP's and PAR's reference). */
export function perpendicularDistance(reference: TangentCurve, point: Vec2): number {
  if (reference.kind === 'line') {
    const u = normalize(sub(reference.b, reference.a));
    return Math.abs(cross(u, sub(point, reference.a)));
  }
  return Math.abs(distance(point, reference.center) - reference.radius);
}

/** Whether a track lies along the reference itself (D10): the same line, the same circle. */
export function isReference(track: Track, reference: TangentCurve): boolean {
  const carrier = track.carrier;
  if (carrier === null) return false;
  if (reference.kind === 'line' && carrier.kind === 'line') {
    return perpendicularDistance(reference, carrier.a) <= GEOMETRY_TOLERANCE && perpendicularDistance(reference, carrier.b) <= GEOMETRY_TOLERANCE;
  }
  if (reference.kind === 'circle' && carrier.kind === 'circle') {
    return distance(reference.center, carrier.center) <= GEOMETRY_TOLERANCE && Math.abs(reference.radius - carrier.radius) <= GEOMETRY_TOLERANCE;
  }
  return false;
}

/** Whether a perpendicular distance to the reference can place a point on this track: not on the reference, not parallel to it. */
export function canSetPerpendicular(track: Track, reference: TangentCurve): boolean {
  if (isReference(track, reference)) return false;
  const carrier = track.carrier;
  if (reference.kind === 'line' && carrier?.kind === 'line') {
    const r = normalize(sub(reference.b, reference.a));
    const u = normalize(sub(carrier.b, carrier.a));
    return Math.abs(cross(r, u)) > 1e-9;
  }
  if (reference.kind === 'circle' && carrier?.kind === 'circle') return distance(reference.center, carrier.center) > GEOMETRY_TOLERANCE || Math.abs(reference.radius - carrier.radius) > GEOMETRY_TOLERANCE;
  return true;
}

/**
 * The place on the station's track at a perpendicular distance `value` from the reference (D10): of the two sides, the
 * point nearer `near`; null when there is none (parallel, or the track never gets that far from it).
 */
export function solvePerpendicular(station: Station, reference: TangentCurve, value: number, near: Vec2, around: number): number | null {
  if (!Number.isFinite(value) || value < 0 || !canSetPerpendicular(station.track, reference)) return null;
  const places: number[] = [];
  if (reference.kind === 'line') {
    const n = perp(normalize(sub(reference.b, reference.a)));
    for (const sign of [1, -1]) {
      const shift = scale(n, sign * value);
      places.push(...station.track.line(add(reference.a, shift), add(reference.b, shift)));
    }
  } else {
    for (const radius of [reference.radius + value, reference.radius - value]) if (radius > GEOMETRY_TOLERANCE) places.push(...station.track.circle(reference.center, radius));
  }
  return station.nearest(places, near, around);
}

/**
 * The place on the station's track where a circle of radius `value` round `from` meets it (D10, Pythagoras' L): of the
 * meetings the one nearer `near`. Null when it never does.
 */
export function solveLength(station: Station, from: Vec2, value: number, near: Vec2, around: number): number | null {
  if (!Number.isFinite(value) || !(value > 0)) return null;
  return station.nearest(station.track.circle(from, value), near, around);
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
