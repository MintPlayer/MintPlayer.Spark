import {
  arcOf,
  arcSegment,
  distanceToSegment,
  GEOMETRY_TOLERANCE,
  parameterOf,
  pointAt,
  polylineOf,
  segmentLength,
  segmentsOf,
  subSegment,
  type Polyline,
  type Segment,
} from './curves';
import { BoxGrid, segmentBox } from './box-index';
import { add, angleOf, cross, distance, dot, lineIntersection, normalize, normalizeAngle, perp, scale, sub, TAU, type Vec2 } from './geometry';
import { intersectSegments } from './intersect';
import { meetOnlyAtJoint } from './joint';

/**
 * How OFFSET fills the gap at an outside corner: `round` with an arc around the corner (Clipper2's round join, and
 * AutoCAD's OFFSETGAPTYPE 1); `sharp` by extending two lines to meet (OFFSETGAPTYPE 0). A corner where an arc meets
 * is always round, and so is one sharper than {@link SHARP_LIMIT} allows: a hairpin's lines meet kilometres away.
 * A round join that would depart from the sharp corner by no more than the tolerance is that corner (PRD §5.47).
 */
export type OffsetJoin = 'round' | 'sharp';

export interface OffsetOptions {
  readonly join?: OffsetJoin;
  readonly tolerance?: number;
  /**
   * From how many path pieces on the searches go through a box index instead of comparing every pair (default 64).
   * `Infinity` forces the quadratic search, which the tests compare the index against.
   */
  readonly boxIndexFrom?: number;
}

const BOX_INDEX_FROM = 64;
/** How far a sharp corner may lie from the polyline's own, in offsets: 4, as SVG's miter limit, which is a corner of 29°. */
const SHARP_LIMIT = 4;

/** A stretch of the offset path, and where it came from: raw segment `source` from `t0` to `t1`, or -1 for a join. */
interface Piece {
  readonly segment: Segment;
  readonly source: number;
  readonly t0: number;
  readonly t1: number;
  /** Whether the path is cut (at a self-intersection) where this piece ends. */
  cut: boolean;
}

/**
 * The polyline moved `offset` to its left (negative: to its right), arcs kept as arcs (S8, PRD §5.32). The result is
 * every part of the curve at that distance from the polyline, so it can be several polylines, or none.
 *
 * The method is the raw offset and its clean-up, as in cavalier_contours:
 * 1. each segment moved sideways (an arc keeps its centre; one whose radius would reach zero collapses to a line);
 * 2. neighbours trimmed where they cross (an inside corner), or joined (an outside corner);
 * 3. the path cut at every point where it crosses itself (and, when open, where it crosses the circles around the
 *    polyline's ends);
 * 4. every slice between cuts that comes closer to the polyline than `offset` dropped;
 * 5. the rest stitched end to start.
 * The self-intersection search and the distance check go through a box grid (`BoxGrid`), so a contour line of 10⁵
 * vertices offsets in seconds, not hours (M12, PRD §5.45); a short path compares every pair, as before.
 */
export function offsetPolyline(polyline: Polyline, offset: number, options: OffsetOptions = {}): Polyline[] {
  const tolerance = options.tolerance ?? GEOMETRY_TOLERANCE;
  const source = segmentsOf(polyline.vertices, polyline.closed).filter((s) => segmentLength(s) > tolerance);
  if (source.length === 0) return [];
  if (Math.abs(offset) <= tolerance) return [polylineOf(source, polyline.closed)];
  const closed = polyline.closed && source.length > 1;

  const raw = source.map((s) => rawOffset(s, offset, tolerance));
  const path = joined(source, raw, closed, offset, options.join ?? 'round', tolerance);
  const indexFrom = options.boxIndexFrom ?? BOX_INDEX_FROM;
  const pieces = cutAtCrossings(path, closed, source, offset, tolerance, indexFrom);
  const slices = sliced(pieces, closed);
  const limit = Math.abs(offset) - tolerance;
  const closeTo = source.length >= indexFrom ? nearSource(source, limit) : (p: Vec2) => nearest(source, p) < limit;
  const kept = slices.filter((slice) => slice.every((piece) => !closeTo(pointAt(piece.segment, 0.5))));
  return stitched(kept, closed, raw, tolerance * 10).map((chain) => polylineOf(chain.segments, chain.closed));
}

/** A segment moved sideways: a line along its normal, an arc to a concentric radius. */
function rawOffset(s: Segment, offset: number, tolerance: number): Segment {
  const arc = arcOf(s);
  if (!arc) {
    const n = scale(perp(normalize(sub(s.b, s.a))), offset);
    return { a: add(s.a, n), b: add(s.b, n), bulge: 0 };
  }
  // Left of a counter-clockwise arc is its centre.
  const radius = arc.radius + (arc.sweep > 0 ? -offset : offset);
  const k = radius / arc.radius;
  const a = add(arc.center, scale(sub(s.a, arc.center), k));
  const b = add(arc.center, scale(sub(s.b, arc.center), k));
  // A collapsed arc becomes the line between its moved ends; the clean-up drops it.
  return radius > tolerance ? { a, b, bulge: s.bulge } : { a, b, bulge: 0 };
}

/** The raw offsets, each trimmed where it crosses its neighbour, or joined to it across an outside corner. */
function joined(source: Segment[], raw: Segment[], closed: boolean, offset: number, join: OffsetJoin, tolerance: number): Piece[] {
  const n = raw.length;
  const start = raw.map(() => 0);
  const end = raw.map(() => 1);
  const connectors: (Segment | null)[] = raw.map(() => null);
  // The point raw j and its successor share, where a flat corner joins them: both pieces end on it exactly.
  const corners: (Vec2 | null)[] = raw.map(() => null);
  for (let j = 0; j < (closed ? n : n - 1); j++) {
    const k = (j + 1) % n;
    const p = raw[j];
    const q = raw[k];
    if (distance(p.b, q.a) <= tolerance) continue;
    const crossings = intersectSegments(p, q, tolerance).points;
    if (crossings.length > 0) {
      const lp = segmentLength(p);
      const lq = segmentLength(q);
      const nearest = crossings.reduce((x, y) => ((1 - y.t1) * lp + y.t2 * lq < (1 - x.t1) * lp + x.t2 * lq ? y : x));
      end[j] = nearest.t1;
      start[k] = nearest.t2;
      continue;
    }
    const flat = join === 'round' && !arcOf(p) && !arcOf(q) ? flatCorner(p, q, offset, tolerance) : null;
    if (flat) {
      end[j] = parameterOf(p, flat);
      start[k] = parameterOf(q, flat);
      corners[j] = flat;
      continue;
    }
    if (join === 'sharp' && !arcOf(p) && !arcOf(q)) {
      const x = lineIntersection(p.a, p.b, q.a, q.b);
      if (x && distance(x, source[j].b) <= SHARP_LIMIT * Math.abs(offset) && dot(sub(x, p.b), sub(p.b, p.a)) >= 0 && dot(sub(q.a, x), sub(q.b, q.a)) >= 0) {
        end[j] = parameterOf(p, x);
        start[k] = parameterOf(q, x);
        continue;
      }
    }
    connectors[j] = roundJoin(p.b, q.a, source[j].b, offset, tolerance);
  }

  const path: Piece[] = [];
  for (let j = 0; j < n; j++) {
    let segment = subSegment(raw[j], start[j], end[j]);
    const before = j > 0 ? corners[j - 1] : closed ? corners[n - 1] : null;
    const after = corners[j];
    if (before || after) segment = { a: before ?? segment.a, b: after ?? segment.b, bulge: segment.bulge };
    if (segmentLength(segment) > tolerance) path.push({ segment, source: j, t0: start[j], t1: end[j], cut: false });
    const connector = connectors[j];
    if (connector) path.push({ segment: connector, source: -1, t0: 0, t1: 1, cut: false });
  }
  return path;
}

/**
 * The corner where two lines' raw offsets meet, extended, when the round join between them would depart from it by
 * no more than the tolerance; null otherwise, and at an inside corner (PRD §5.47). On a contour of 10⁵ vertices the
 * joins were half the path, each 25 µm long and 2·10⁻¹⁰ m off its corner: the owner's call (2026-12-03) was to draw
 * such a join sharp.
 *
 * From the half-turn σ/2, not by intersecting the lines. Two lines 6·10⁻⁵ rad apart meet badly conditioned (2.5·10⁻⁷ m
 * along them at survey coordinates), while tan(σ/2) = |u × v| / (1 + u · v) is exact to rounding. The arc around the
 * vertex, radius r, departs from the corner by r (1/cos(σ/2) − 1) = r (√(1 + tan²(σ/2)) − 1). The corner is the mean of
 * the two ends moved along their lines, so it does not depend on the direction the polyline runs.
 */
function flatCorner(p: Segment, q: Segment, offset: number, tolerance: number): Vec2 | null {
  const u = normalize(sub(p.b, p.a));
  const v = normalize(sub(q.b, q.a));
  // The path turns away from the offset's side at an outside corner: right for a left (positive) offset.
  const turn = cross(u, v);
  const along = 1 + dot(u, v);
  if (turn * offset >= 0 || along <= 0) return null;
  const half = Math.abs(turn) / along;
  const r = Math.abs(offset);
  if (r * (Math.sqrt(1 + half * half) - 1) > tolerance) return null;
  const e = r * half;
  return scale(add(add(p.b, scale(u, e)), sub(q.a, scale(v, e))), 0.5);
}

/** The arc around `vertex` from `from` to `to`, on the outside of the corner: clockwise for a left offset. */
function roundJoin(from: Vec2, to: Vec2, vertex: Vec2, offset: number, tolerance: number): Segment {
  const a = angleOf(sub(from, vertex));
  const b = angleOf(sub(to, vertex));
  const sweep = offset > 0 ? -normalizeAngle(a - b) : normalizeAngle(b - a);
  if (Math.abs(sweep) * Math.abs(offset) <= tolerance || Math.abs(sweep) >= TAU - 1e-9) return { a: from, b: to, bulge: 0 };
  return { a: from, b: to, bulge: Math.tan(sweep / 4) };
}

/** The path split at every point where it crosses itself, each piece marked where the path is cut. */
function cutAtCrossings(
  path: Piece[],
  closed: boolean,
  source: Segment[],
  offset: number,
  tolerance: number,
  indexFrom: number,
): Piece[] {
  const m = path.length;
  const lengths = path.map((p) => segmentLength(p.segment));
  const splits: number[][] = path.map(() => []);
  const cutBefore = path.map(() => false);
  const record = (i: number, t: number) => {
    if (t * lengths[i] <= tolerance) cutBefore[i] = true;
    else if ((1 - t) * lengths[i] <= tolerance) {
      if (i + 1 < m) cutBefore[i + 1] = true;
      else if (closed) cutBefore[0] = true;
    } else splits[i].push(t);
  };
  const shared = (i: number, j: number, t1: number, t2: number) => {
    const atEndOfI = (1 - t1) * lengths[i] <= tolerance && t2 * lengths[j] <= tolerance;
    const atEndOfJ = t1 * lengths[i] <= tolerance && (1 - t2) * lengths[j] <= tolerance;
    return (j === i + 1 && atEndOfI) || (closed && i === 0 && j === m - 1 && atEndOfJ);
  };

  // Neighbours that meet only at their joint have nothing to record, and at 10⁵ vertices they are most of the pairs
  // (PRD §5.47). A closed path of two pieces has two joints, so its one pair is compared.
  const onlyAtJoint = (i: number, j: number) =>
    !(closed && m === 2) &&
    ((j === i + 1 && meetOnlyAtJoint(path[i].segment, path[j].segment, tolerance)) ||
      (closed && i === 0 && j === m - 1 && meetOnlyAtJoint(path[j].segment, path[i].segment, tolerance)));

  const compare = (i: number, j: number) => {
    if (onlyAtJoint(i, j)) return;
    const found = intersectSegments(path[i].segment, path[j].segment, tolerance);
    for (const c of found.points) {
      if (shared(i, j, c.t1, c.t2)) continue;
      record(i, c.t1);
      record(j, c.t2);
    }
    for (const o of found.overlaps) {
      record(i, o.t1[0]);
      record(i, o.t1[1]);
      record(j, o.t2[0]);
      record(j, o.t2[1]);
    }
  };
  if (m >= indexFrom) {
    // Only segments whose boxes (a tolerance apart at most) touch can cross.
    new BoxGrid(path.map((p) => segmentBox(p.segment)), tolerance).pairs(compare);
  } else {
    for (let i = 0; i < m; i++) {
      for (let j = i + 1; j < m; j++) compare(i, j);
    }
  }
  if (!closed) {
    // An open polyline's offset ends on the circles around its ends; a slice past them belongs to no segment.
    const r = Math.abs(offset);
    for (const center of [source[0].a, source[source.length - 1].b]) {
      const circle = [arcSegment(center, r, 0, Math.PI), arcSegment(center, r, Math.PI, Math.PI)];
      for (let i = 0; i < m; i++) {
        for (const half of circle) for (const c of intersectSegments(path[i].segment, half, tolerance).points) record(i, c.t1);
      }
    }
  }

  const pieces: Piece[] = [];
  for (let i = 0; i < m; i++) {
    if (cutBefore[i] && pieces.length > 0) pieces[pieces.length - 1].cut = true;
    const ts = [0, ...distinct(splits[i], lengths[i], tolerance), 1];
    const p = path[i];
    for (let k = 0; k + 1 < ts.length; k++) {
      const segment = k === 0 && ts.length === 2 ? p.segment : subSegment(p.segment, ts[k], ts[k + 1]);
      pieces.push({
        segment,
        source: p.source,
        t0: p.t0 + (p.t1 - p.t0) * ts[k],
        t1: p.t0 + (p.t1 - p.t0) * ts[k + 1],
        cut: k + 2 < ts.length,
      });
    }
  }
  if (closed && cutBefore[0] && pieces.length > 0) pieces[pieces.length - 1].cut = true;
  return pieces;
}

/** Sorted parameters, those closer than the tolerance merged, none at the ends. */
function distinct(ts: number[], length: number, tolerance: number): number[] {
  const out: number[] = [];
  for (const t of [...ts].sort((x, y) => x - y)) {
    if (t * length <= tolerance || (1 - t) * length <= tolerance) continue;
    if (out.length === 0 || (t - out[out.length - 1]) * length > tolerance) out.push(t);
  }
  return out;
}

/** The runs of pieces between cuts; a closed path without cuts is one run. */
function sliced(pieces: Piece[], closed: boolean): Piece[][] {
  if (pieces.length === 0) return [];
  let ordered = pieces;
  if (closed) {
    const first = pieces.findIndex((p) => p.cut);
    if (first < 0) return [pieces];
    ordered = [...pieces.slice(first + 1), ...pieces.slice(0, first + 1)];
  }
  const slices: Piece[][] = [];
  let current: Piece[] = [];
  for (const piece of ordered) {
    current.push(piece);
    if (piece.cut) {
      slices.push(current);
      current = [];
    }
  }
  if (current.length > 0) slices.push(current);
  return slices;
}

/** How close `p` comes to the polyline. */
function nearest(source: Segment[], p: Vec2): number {
  let best = Infinity;
  for (const s of source) best = Math.min(best, distanceToSegment(s, p));
  return best;
}

/** Whether a point is nearer than `limit` to the polyline, asking only the segments whose boxes reach it. */
function nearSource(source: Segment[], limit: number): (p: Vec2) => boolean {
  const grid = new BoxGrid(source.map(segmentBox), limit);
  return (p) => {
    let near = false;
    grid.query([p[0], p[1], p[0], p[1]], (i) => {
      if (!near && distanceToSegment(source[i], p) < limit) near = true;
    });
    return near;
  };
}

/** The kept slices joined end to start into chains, a piece and its neighbour from one raw segment merged again. */
function stitched(slices: Piece[][], closed: boolean, raw: Segment[], join: number): { segments: Segment[]; closed: boolean }[] {
  const remaining = slices.slice();
  const chains: { segments: Segment[]; closed: boolean }[] = [];
  while (remaining.length > 0) {
    let chain = remaining.shift()!;
    for (;;) {
      const end = chain[chain.length - 1].segment.b;
      const next = remaining.findIndex((s) => distance(s[0].segment.a, end) <= join);
      if (next < 0) break;
      chain = chain.concat(remaining.splice(next, 1)[0]);
    }
    const loop = closed && distance(chain[chain.length - 1].segment.b, chain[0].segment.a) <= join;
    chains.push({ segments: merged(chain, raw), closed: loop });
  }
  return chains;
}

function merged(chain: Piece[], raw: Segment[]): Segment[] {
  const out: Piece[] = [];
  for (const piece of chain) {
    const last = out[out.length - 1];
    if (last && piece.source >= 0 && piece.source === last.source && Math.abs(piece.t0 - last.t1) < 1e-12) {
      out[out.length - 1] = { ...last, t1: piece.t1, segment: subSegment(raw[piece.source], last.t0, piece.t1) };
    } else out.push(piece);
  }
  return out.map((p) => p.segment);
}
