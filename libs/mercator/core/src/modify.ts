import {
  arcOf,
  arcSegment,
  closestParameter,
  distanceToSegment,
  GEOMETRY_TOLERANCE,
  pointAt,
  polylineOf,
  reversePolyline,
  segmentLength,
  segmentsOf,
  subSegment,
  tangentAt,
  type Polyline,
  type Segment,
} from './curves';
import {
  add,
  angleOf,
  circleIntersections,
  cross,
  distance,
  dot,
  lineCircleIntersections,
  lineIntersection,
  normalize,
  normalizeAngle,
  perp,
  scale,
  sub,
  TAU,
  type Point,
  type Vec2,
} from './geometry';
import { intersectSegments } from './intersect';

/**
 * TRIM: the polyline with the stretch around `pick` removed, between the nearest cutting points on either side
 * (S8, PRD §5.32). A cutting point is where the polyline crosses or touches an edge (a tangent touch cuts too), or
 * an end of a stretch it shares with one. An open polyline keeps up to two pieces; a closed one becomes one open
 * piece, and needs two cuts. Null when nothing cuts the picked stretch.
 */
export function trimPolyline(polyline: Polyline, edges: readonly Segment[], pick: Point, tolerance = GEOMETRY_TOLERANCE): Polyline[] | null {
  const along = measured(polyline, tolerance);
  if (along.segments.length === 0) return null;
  const { segments, starts, lengths, total } = along;
  const closed = polyline.closed;

  let cuts: number[] = [];
  segments.forEach((s, i) => {
    for (const edge of edges) {
      const found = intersectSegments(s, edge, tolerance);
      for (const c of found.points) cuts.push(starts[i] + c.t1 * lengths[i]);
      for (const o of found.overlaps) cuts.push(starts[i] + o.t1[0] * lengths[i], starts[i] + o.t1[1] * lengths[i]);
    }
  });
  cuts.sort((x, y) => x - y);
  cuts = cuts.filter((c, k) => k === 0 || c - cuts[k - 1] > tolerance);
  if (closed) {
    // The start and the end of a closed polyline are one point.
    if (cuts.length > 1 && cuts[0] + total - cuts[cuts.length - 1] <= tolerance) cuts.pop();
  } else cuts = cuts.filter((c) => c > tolerance && c < total - tolerance);

  const at = positionOf(along, pick);
  if (!closed) {
    const before = cuts.filter((c) => c < at - tolerance);
    const after = cuts.filter((c) => c > at + tolerance);
    if (before.length === 0 && after.length === 0) return null;
    const parts: Segment[][] = [];
    if (before.length > 0) parts.push(between(along, 0, before[before.length - 1], tolerance));
    if (after.length > 0) parts.push(between(along, after[0], total, tolerance));
    return parts.filter((p) => p.length > 0).map((p) => polylineOf(p, false));
  }
  if (cuts.length < 2) return null;
  const lo = cuts.filter((c) => c < at).pop() ?? cuts[cuts.length - 1];
  const hi = cuts.find((c) => c > at) ?? cuts[0];
  const kept = hi < lo ? between(along, hi, lo, tolerance) : [...between(along, hi, total, tolerance), ...between(along, 0, lo, tolerance)];
  return [polylineOf(kept, false)];
}

/**
 * EXTEND: the open polyline with its `end` carried on (a line along its direction, an arc around its circle) to the
 * first boundary it meets; null when it meets none. A boundary that lies along the extension stops it at its near end.
 */
export function extendPolyline(polyline: Polyline, end: 'start' | 'end', boundaries: readonly Segment[], tolerance = GEOMETRY_TOLERANCE): Polyline | null {
  if (polyline.closed) return null;
  if (end === 'start') {
    const extended = extendPolyline(reversePolyline(polyline), 'end', boundaries, tolerance);
    return extended && reversePolyline(extended);
  }
  const segments = segmentsOf(polyline.vertices, false).filter((s) => segmentLength(s) > tolerance);
  if (segments.length === 0) return null;
  const last = segments[segments.length - 1];
  const arc = arcOf(last);

  if (!arc) {
    const reach = boundaries.reduce((r, e) => Math.max(r, distance(last.b, e.a) + segmentLength(e)), 0) + 1;
    const ray: Segment = { a: last.b, b: add(last.b, scale(tangentAt(last, 1), reach)), bulge: 0 };
    const t = firstHit(ray, boundaries, reach, tolerance);
    if (t === null) return null;
    segments[segments.length - 1] = { a: last.a, b: pointAt(ray, t), bulge: 0 };
    return polylineOf(segments, false);
  }

  // Around the circle from the end, in two halves (a bulge cannot hold a full turn), short of closing on itself.
  const direction = Math.sign(arc.sweep);
  const left = TAU - Math.abs(arc.sweep) - 1e-9;
  const endAngle = arc.startAngle + arc.sweep;
  let turned: number | null = null;
  for (let h = 0; h < 2 && turned === null; h++) {
    const half = arcSegment(arc.center, arc.radius, endAngle + (direction * left * h) / 2, (direction * left) / 2);
    const t = firstHit(half, boundaries, (arc.radius * left) / 2, tolerance);
    if (t !== null) turned = (left * h) / 2 + (t * left) / 2;
  }
  if (turned === null) return null;
  const sweep = arc.sweep + direction * turned;
  segments.splice(segments.length - 1, 1, ...arcPieces(arc.center, arc.radius, arc.startAngle, sweep));
  return polylineOf(segments, false);
}

export type FilletOutcome =
  | { readonly ok: true; readonly first: Segment; readonly arc: Segment | null; readonly second: Segment }
  | { readonly ok: false; readonly reason: 'parallel' | 'too-large' | 'no-solution' };

/**
 * FILLET: an arc of `radius` tangent to two segments (lines or arcs), on the side of each that was picked
 * (S8, PRD §5.32). `first` runs from its kept end to the first tangent point, then the arc, then `second` from the
 * second tangent point to its kept end; each is trimmed or extended to its tangent point. Radius 0 meets them at a
 * corner. Lines parallel within the tolerance over their length have no fillet here ('parallel'; AutoCAD draws a
 * half circle); a radius whose tangent point falls past a segment's kept end is 'too-large'.
 *
 * Each centre at `radius` from both carriers gives a fillet: the minor arc between its tangent points. That arc
 * leaves the first segment and joins the second, which says which part of each is kept. A candidate whose kept
 * part is empty is impossible; of the rest, the one whose kept parts pass nearest the picks wins, and between equals
 * (two arcs crossing twice, a line through a circle) the one whose tangent points are nearest the picks.
 */
export function filletSegments(first: Segment, pick1: Point, second: Segment, pick2: Point, radius: number, tolerance = GEOMETRY_TOLERANCE): FilletOutcome {
  if (!arcOf(first) && !arcOf(second)) {
    const u = normalize(sub(first.b, first.a));
    const v = normalize(sub(second.b, second.a));
    if (Math.abs(cross(u, v)) * Math.max(segmentLength(first), segmentLength(second)) <= tolerance) return { ok: false, reason: 'parallel' };
  }

  const corner = radius <= tolerance;
  const candidates = carrierCrossings(first, second, corner ? 0 : radius);
  if (candidates.length === 0) return { ok: false, reason: 'no-solution' };

  let best: { first: Segment; arc: Segment | null; second: Segment; cost: number; reach: number } | null = null;
  let blocked = false;
  for (const center of candidates) {
    const t1 = footOn(first, center);
    const t2 = footOn(second, center);
    let k1: Vec2 | null;
    let k2: Vec2 | null;
    let fillet: Segment | null = null;
    let sweep = 0;
    if (corner) {
      // Meeting at a corner: each keeps the side of the corner that was picked.
      k1 = keptDirection(first, t1, pick1);
      k2 = keptDirection(second, t2, pick2);
    } else {
      const r1 = normalize(sub(t1, center));
      const r2 = normalize(sub(t2, center));
      const ccw = cross(r1, r2) > 0;
      const departure = ccw ? perp(r1) : scale(perp(r1), -1);
      k1 = scale(departure, -1);
      k2 = ccw ? perp(r2) : scale(perp(r2), -1);
      const a = angleOf(r1);
      const b = angleOf(r2);
      sweep = ccw ? normalizeAngle(b - a) : -normalizeAngle(a - b);
      fillet = { a: t1, b: t2, bulge: Math.tan(sweep / 4) };
    }
    if (!k1 || !k2) continue;

    const kept1 = keptPart(first, t1, k1, tolerance);
    const kept2 = keptPart(second, t2, k2, tolerance);
    if (!kept1 || !kept2) {
      blocked = true;
      continue;
    }
    // Kept parts through the picks first; between those, the fillet nearest the picks.
    const cost = distanceToSegment(kept1, pick1) + distanceToSegment(kept2, pick2);
    const reach = distance(t1, pick1) + distance(t2, pick2);
    const better = !best || cost < best.cost - tolerance || (Math.abs(cost - best.cost) <= tolerance && reach < best.reach);
    if (better) best = { first: kept1, arc: fillet, second: reverse(kept2), cost, reach };
  }
  if (!best) return { ok: false, reason: blocked ? 'too-large' : 'no-solution' };
  return { ok: true, first: best.first, arc: best.arc, second: best.second };
}

export type ChamferOutcome =
  | { readonly ok: true; readonly first: Segment; readonly chamfer: Segment | null; readonly second: Segment }
  | { readonly ok: false; readonly reason: 'parallel' | 'too-large' | 'no-solution' };

/**
 * CHAMFER (M5e, PRD §5.40): two straight segments cut at `d1` along the first and `d2` along the second, measured from
 * the point where their lines meet, on the side of each that was picked, joined by a straight segment. `first` runs from
 * its kept end to its cut, `chamfer` from the first cut to the second, `second` from the second cut to its kept end.
 * Distances 0 and 0 meet them at a corner (no chamfer). Lines parallel within the tolerance over their length have no
 * chamfer; a cut that falls past a segment's kept end is 'too-large'. Arcs are not chamfered (AutoCAD's rule too).
 */
export function chamferSegments(first: Segment, pick1: Point, second: Segment, pick2: Point, d1: number, d2: number, tolerance = GEOMETRY_TOLERANCE): ChamferOutcome {
  if (arcOf(first) || arcOf(second)) return { ok: false, reason: 'no-solution' };
  const u = normalize(sub(first.b, first.a));
  const v = normalize(sub(second.b, second.a));
  if (Math.abs(cross(u, v)) * Math.max(segmentLength(first), segmentLength(second)) <= tolerance) return { ok: false, reason: 'parallel' };
  const corner = lineIntersection(first.a, first.b, second.a, second.b);
  if (!corner) return { ok: false, reason: 'parallel' };

  // Each line's direction from the corner toward its pick.
  const toward = (line: Segment, pick: Point): Vec2 | null => {
    const along = normalize(sub(line.b, line.a));
    const side = dot(sub(pick, corner), along);
    return Math.abs(side) < 1e-12 ? null : side > 0 ? along : scale(along, -1);
  };
  const k1 = toward(first, pick1);
  const k2 = toward(second, pick2);
  if (!k1 || !k2) return { ok: false, reason: 'no-solution' };

  const cut1 = add(corner, scale(k1, d1));
  const cut2 = add(corner, scale(k2, d2));
  const farEnd = (line: Segment, k: Vec2): Vec2 => (dot(sub(line.a, corner), k) > dot(sub(line.b, corner), k) ? line.a : line.b);
  const far1 = farEnd(first, k1);
  const far2 = farEnd(second, k2);
  // The kept part must reach past its cut; the corner itself is enough for a distance of 0.
  if (dot(sub(far1, cut1), k1) < -tolerance || dot(sub(far2, cut2), k2) < -tolerance) return { ok: false, reason: 'too-large' };
  const joined = d1 <= tolerance && d2 <= tolerance;
  return {
    ok: true,
    first: { a: far1, b: cut1, bulge: 0 },
    chamfer: joined ? null : { a: cut1, b: cut2, bulge: 0 },
    second: { a: cut2, b: far2, bulge: 0 },
  };
}

interface Measured {
  segments: Segment[];
  starts: number[];
  lengths: number[];
  total: number;
}

function measured(polyline: Polyline, tolerance: number): Measured {
  const segments = segmentsOf(polyline.vertices, polyline.closed).filter((s) => segmentLength(s) > tolerance);
  const lengths = segments.map((s) => segmentLength(s));
  const starts: number[] = [];
  let total = 0;
  for (const l of lengths) {
    starts.push(total);
    total += l;
  }
  return { segments, starts, lengths, total };
}

/** How far along the polyline its point nearest `p` lies. */
function positionOf(along: Measured, p: Point): number {
  let best = Infinity;
  let at = 0;
  along.segments.forEach((s, i) => {
    const d = distanceToSegment(s, p);
    if (d < best) {
      best = d;
      at = along.starts[i] + closestParameter(s, p) * along.lengths[i];
    }
  });
  return at;
}

/** The stretch of the polyline from `from` to `to` along it. */
function between(along: Measured, from: number, to: number, tolerance: number): Segment[] {
  const out: Segment[] = [];
  along.segments.forEach((s, i) => {
    const s0 = along.starts[i];
    const l = along.lengths[i];
    const t0 = Math.max(0, (from - s0) / l);
    const t1 = Math.min(1, (to - s0) / l);
    if ((t1 - t0) * l <= tolerance) return;
    out.push(t0 === 0 && t1 === 1 ? s : subSegment(s, t0, t1));
  });
  return out;
}

/** The parameter on `probe` of the first boundary it meets past its start; null when none. */
function firstHit(probe: Segment, boundaries: readonly Segment[], length: number, tolerance: number): number | null {
  let best: number | null = null;
  for (const edge of boundaries) {
    const found = intersectSegments(probe, edge, tolerance);
    const ts = [...found.points.map((c) => c.t1), ...found.overlaps.map((o) => o.t1[0])];
    for (const t of ts) if (t * length > tolerance && (best === null || t < best)) best = t;
  }
  return best;
}

/** An arc as one segment, or two when it sweeps more than half a turn (a bulge's precision falls apart near a turn). */
function arcPieces(center: Vec2, radius: number, startAngle: number, sweep: number): Segment[] {
  if (Math.abs(sweep) <= Math.PI) return [arcSegment(center, radius, startAngle, sweep)];
  return [arcSegment(center, radius, startAngle, sweep / 2), arcSegment(center, radius, startAngle + sweep / 2, sweep / 2)];
}

/** The centres of circles of `radius` tangent to both segments' carriers (their crossings when `radius` is 0). */
function carrierCrossings(s1: Segment, s2: Segment, radius: number): Vec2[] {
  const out: Vec2[] = [];
  for (const c1 of offsetCarriers(s1, radius)) {
    for (const c2 of offsetCarriers(s2, radius)) {
      if (c1.kind === 'line' && c2.kind === 'line') {
        const x = lineIntersection(c1.a, c1.b, c2.a, c2.b);
        if (x) out.push(x);
      } else if (c1.kind === 'line' && c2.kind === 'circle') out.push(...lineCircleIntersections(c1.a, c1.b, c2.center, c2.radius));
      else if (c1.kind === 'circle' && c2.kind === 'line') out.push(...lineCircleIntersections(c2.a, c2.b, c1.center, c1.radius));
      else if (c1.kind === 'circle' && c2.kind === 'circle') out.push(...circleIntersections(c1.center, c1.radius, c2.center, c2.radius));
    }
  }
  return out;
}

type Carrier = { kind: 'line'; a: Vec2; b: Vec2 } | { kind: 'circle'; center: Vec2; radius: number };

/** The lines or circles at `radius` from a segment's carrier, on both sides (the carrier itself when `radius` is 0). */
function offsetCarriers(s: Segment, radius: number): Carrier[] {
  const arc = arcOf(s);
  if (!arc) {
    const n = perp(normalize(sub(s.b, s.a)));
    const sides = radius === 0 ? [0] : [radius, -radius];
    return sides.map((d) => ({ kind: 'line' as const, a: add(s.a, scale(n, d)), b: add(s.b, scale(n, d)) }));
  }
  if (radius === 0) return [{ kind: 'circle', center: arc.center, radius: arc.radius }];
  const out: Carrier[] = [{ kind: 'circle', center: arc.center, radius: arc.radius + radius }];
  if (Math.abs(arc.radius - radius) > GEOMETRY_TOLERANCE) out.push({ kind: 'circle', center: arc.center, radius: Math.abs(arc.radius - radius) });
  return out;
}

/** The foot of `p` on a segment's carrier (its infinite line, or its full circle). */
function footOn(s: Segment, p: Vec2): Vec2 {
  const arc = arcOf(s);
  if (!arc) {
    const u = normalize(sub(s.b, s.a));
    return add(s.a, scale(u, dot(sub(p, s.a), u)));
  }
  return add(arc.center, scale(normalize(sub(p, arc.center)), arc.radius));
}

/** The carrier's direction at `t` that leads toward the pick (along a circle, the shorter way); null at the pick. */
function keptDirection(s: Segment, t: Vec2, pick: Point): Vec2 | null {
  const arc = arcOf(s);
  const tangent = arc ? perp(normalize(sub(t, arc.center))) : normalize(sub(s.b, s.a));
  const side = dot(sub(pick, t), tangent);
  if (Math.abs(side) < 1e-12) return null;
  return side > 0 ? tangent : scale(tangent, -1);
}

/**
 * The part of a segment a fillet keeps: from the tangent point `t` along `k` to the segment's end that way (trimmed,
 * or extended along its carrier), returned running from that end back to `t`. Null when no end lies that way: the
 * tangent point fell past the segment (the radius is too large).
 */
function keptPart(s: Segment, t: Vec2, k: Vec2, tolerance: number): Segment | null {
  const arc = arcOf(s);
  if (!arc) {
    const far = dot(sub(s.a, t), k) > dot(sub(s.b, t), k) ? s.a : s.b;
    if (dot(sub(far, t), k) <= tolerance) return null;
    return { a: far, b: t, bulge: 0 };
  }
  // Along the circle in the sense of `k`: counter-clockwise when `k` turns that way around the centre.
  const ccw = cross(sub(t, arc.center), k) > 0;
  const far = ccw === arc.sweep > 0 ? s.b : s.a;
  const from = angleOf(sub(t, arc.center));
  const to = angleOf(sub(far, arc.center));
  const reach = ccw ? normalizeAngle(to - from) : normalizeAngle(from - to);
  if (reach * arc.radius <= tolerance || reach >= TAU - 1e-9) return null;
  return { a: far, b: t, bulge: Math.tan(((ccw ? -1 : 1) * reach) / 4) };
}

function reverse(s: Segment): Segment {
  return { a: s.b, b: s.a, bulge: -s.bulge };
}
