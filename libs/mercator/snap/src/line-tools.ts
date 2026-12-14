import { Point, XYZ, type Entity } from '@mintplayer/mercator-cad';
import {
  closestParameter,
  distance,
  distanceToSegment,
  GEOMETRY_TOLERANCE,
  intersectSegments,
  pointAt,
  polylineOf,
  projectOnLine,
  reverseSegment,
  segmentLength,
  segmentsOf,
  subSegment,
  type Polyline,
  type Segment,
  type TangentCurve,
  type Vec2,
} from '@mintplayer/mercator-core';
import { entityPolyline } from './entity-polyline';
import { heightAt, heightsOf, heightsWith, missesHeight } from './heights';
import { none, polylineEntities, saying, type KernelOutcome } from './kernel-edits';
import { connectCurve, crossings, curveSegments, lengthOf, openCurveOf, openCurveOfSegment, placeOf, toleranceOf, withEnd, type OpenCurve } from './reach';

// Pythagoras' four line tools on real entities (docs/mercator_line_tools_PRD.md, #804): Connect, Remove slice and Split.
// (Extend is LENGTHEN's kernel, `more-modify.ts`.) They share one picture of a shape: a chain of segments measured by its
// arc length, whatever the entity is (D7), and one crossing function: `intersectSegments` over the segments, with the
// extended carriers (`crossings`) where the shapes do not meet.

const TOLERANCE = GEOMETRY_TOLERANCE;
/** How far a point may lie from a carrier and still be on it: the meeting of two carriers is computed, not measured. */
const ON_CARRIER = GEOMETRY_TOLERANCE * 10;

/**
 * A place on an object (D5, D8), as the page's point request answered it:
 * - `point`: a spot on the object, a well-known point, a typed coordinate, or a point off it. It is taken at the nearest
 *   point of the object (the foot of the perpendicular).
 * - `curve`: another shape's carrier (the line or circle of the segment that was clicked, which extends it). The place is
 *   where the object crosses it, nearest `pick`, the click on that shape.
 */
export type Place = { readonly kind: 'point'; readonly point: Vec2 } | { readonly kind: 'curve'; readonly curve: TangentCurve; readonly pick: Vec2 };

/** A shape's segments measured end to end by arc length `s`, from 0 to `total` (all the way round when closed). */
export class KernelChain {
  readonly segments: readonly Segment[];
  readonly lengths: readonly number[];
  readonly starts: readonly number[];
  readonly total: number;

  constructor(
    segments: readonly Segment[],
    readonly closed: boolean,
  ) {
    this.segments = segments.filter((s) => segmentLength(s) > TOLERANCE);
    this.lengths = this.segments.map((s) => segmentLength(s));
    const starts: number[] = [];
    let total = 0;
    for (const l of this.lengths) {
      starts.push(total);
      total += l;
    }
    this.starts = starts;
    this.total = total;
  }

  static of(polyline: Polyline): KernelChain {
    return new KernelChain(segmentsOf(polyline.vertices, polyline.closed), polyline.closed);
  }

  /** The chain run the other way. */
  reversed(): KernelChain {
    return new KernelChain(this.segments.map(reverseSegment).reverse(), this.closed);
  }

  /** The place of the chain's point nearest `p`. */
  positionOf(p: Vec2): number {
    let best = Infinity;
    let at = 0;
    this.segments.forEach((s, i) => {
      const d = distanceToSegment(s, p);
      if (d < best) {
        best = d;
        at = this.starts[i] + closestParameter(s, p) * this.lengths[i];
      }
    });
    return at;
  }

  /** The point at place `s`. */
  pointAt(s: number): Vec2 {
    let i = this.segments.length - 1;
    for (let k = 0; k < this.segments.length; k++) {
      if (s <= this.starts[k] + this.lengths[k]) {
        i = k;
        break;
      }
    }
    return pointAt(this.segments[i], Math.min(1, Math.max(0, (s - this.starts[i]) / this.lengths[i])));
  }

  /** The stretch from place `from` to place `to` (`from` below `to`). */
  slice(from: number, to: number): Segment[] {
    const out: Segment[] = [];
    this.segments.forEach((s, i) => {
      const t0 = Math.max(0, (from - this.starts[i]) / this.lengths[i]);
      const t1 = Math.min(1, (to - this.starts[i]) / this.lengths[i]);
      if ((t1 - t0) * this.lengths[i] <= TOLERANCE) return;
      out.push(t0 === 0 && t1 === 1 ? s : subSegment(s, t0, t1));
    });
    return out;
  }

  /** The stretch from `from` on to `to`, running round the end of a closed chain when `to` lies below `from`. */
  stretch(from: number, to: number): Segment[] {
    return from <= to ? this.slice(from, to) : [...this.slice(from, this.total), ...this.slice(0, to)];
  }
}

const polylinesOf = (pieces: readonly (readonly Segment[])[]): Polyline[] => pieces.filter((p) => p.length > 0).map((p) => polylineOf(p, false));

// ---------------------------------------------------------------------------------------------------------------------
// The meeting of two shapes

interface Meeting {
  readonly point: Vec2;
  /** Its place on each shape. */
  readonly sA: number;
  readonly sB: number;
}

/** Where the two chains truly meet (D7), by the kernel's own segment intersections. */
function meetings(a: KernelChain, b: KernelChain): Meeting[] {
  const found: Meeting[] = [];
  a.segments.forEach((sa, i) => {
    b.segments.forEach((sb, j) => {
      for (const c of intersectSegments(sa, sb).points) found.push({ point: c.point, sA: a.starts[i] + c.t1 * a.lengths[i], sB: b.starts[j] + c.t2 * b.lengths[j] });
    });
  });
  return found;
}

/** Whether `p` lies on the curve's carrier. */
function onCarrier(curve: OpenCurve, p: Vec2): boolean {
  return curve.kind === 'line'
    ? distance(p, projectOnLine(p, curve.a, curve.b)) <= ON_CARRIER
    : Math.abs(distance(p, curve.center) - curve.radius) <= ON_CARRIER;
}

/**
 * A chain changed to meet `to` (D2): a curve (a line, an arc, or arcs of one circle end to end) by `connectCurve`; any
 * other polyline at its end segment, which runs on, or is cut where `to` lies inside it. `onChain`, the place of `to` on the
 * chain when it truly lies on it, cuts the chain there. In every cut the part that holds `pick` stays. Null when nothing
 * changes: a closed chain, `to` an end already, or `to` off the carrier of the end segment.
 */
function connectChain(chain: KernelChain, pick: Vec2, to: Vec2, onChain: number | null): Segment[] | null {
  if (chain.closed || chain.segments.length === 0) return null;
  if (onChain !== null) {
    if (onChain <= TOLERANCE || onChain >= chain.total - TOLERANCE) return null;
    return chain.positionOf(pick) < onChain ? chain.slice(0, onChain) : chain.slice(onChain, chain.total);
  }
  const whole = openCurveOf(polylineOf(chain.segments, false));
  if (whole !== null) {
    if (!onCarrier(whole, to)) return null;
    const moved = connectCurve(whole, pick, to);
    return moved === null ? null : curveSegments(moved);
  }
  // A polyline: its end nearest the pick moves.
  const first = chain.segments[0].a;
  const last = chain.segments[chain.segments.length - 1].b;
  const atStart = distance(pick, first) < distance(pick, last);
  const working = atStart ? chain.reversed() : chain;
  const index = working.segments.length - 1;
  const curve = openCurveOfSegment(working.segments[index]);
  if (!onCarrier(curve, to)) return null;
  const s = placeOf(curve, to);
  const length = lengthOf(curve);
  const tolerance = toleranceOf(curve);
  let result: Segment[];
  if (s > length + tolerance) {
    const extended = withEnd(curve, 'end', s);
    if (extended === null) return null;
    result = [...working.segments.slice(0, index), ...curveSegments(extended)];
  } else if (s > tolerance && s < length - tolerance) {
    // Cut inside the end segment: the part that holds the pick stays.
    const place = working.starts[index] + (curve.kind === 'arc' ? s * curve.radius : s);
    result = working.positionOf(pick) < place ? working.slice(0, place) : working.slice(place, working.total);
  } else return null;
  return atStart ? new KernelChain(result, false).reversed().segments.slice() : result;
}

/** A POINT picked first lands on the second object (D2): the foot of the perpendicular on a line, the nearest point of a circle. */
function projectPoint(point: Point, boundary: TangentCurve): KernelOutcome {
  const at: Vec2 = [point.location.x, point.location.y];
  let foot: Vec2 | null;
  if (boundary.kind === 'line') foot = projectOnLine(at, boundary.a, boundary.b);
  else {
    const d = distance(at, boundary.center);
    foot = d <= TOLERANCE ? null : [boundary.center[0] + ((at[0] - boundary.center[0]) * boundary.radius) / d, boundary.center[1] + ((at[1] - boundary.center[1]) * boundary.radius) / d];
  }
  if (foot === null || distance(foot, at) <= TOLERANCE) return saying('connectNothing');
  point.location = new XYZ(foot[0], foot[1], point.location.z);
  return { ...none(), replaced: [{ original: point, pieces: [point] }] };
}

/**
 * Connect (Verbind/Verkort/Projecteer, D2, D26, F8). `entities[0]` is A and `entities[1]` is B, which only a polyline's real
 * crossings need; `boundary` is the carrier of the segment of B that was clicked. A comes to where the two meet:
 * - the meeting is a true crossing of A with B, nearest the click on B; A is then cut there and the clicked part stays;
 * - else the crossing of A's carrier (its end segment's, for a polyline) with `boundary`: past an end, A runs on to it, and
 *   inside A it is cut as above.
 * With `both`, B comes to the meeting too, and keeps the part that was double-clicked. A closed A is refused (Remove slice
 * is its tool).
 *
 * The corner's height is B's there, the line clicked last (docs/mercator_leftovers_PRD.md D2, as Pythagoras), or A's where B has
 * none. With `ownSlopes` (Shift) each end lies on its own line's slope.
 */
export function connect(entities: readonly Entity[], picks: readonly [Vec2, Vec2], boundary: TangentCurve, both: boolean, ownSlopes = false): KernelOutcome {
  const outcome = none();
  const a = entities[0];
  if (a instanceof Point) return projectPoint(a, boundary);
  const polylineA = entityPolyline(a);
  if (polylineA === null) {
    outcome.refused.push(a.objectName());
    return outcome;
  }
  if (polylineA.closed) return saying('connectClosed');
  const chainA = KernelChain.of(polylineA);
  if (chainA.segments.length === 0) return saying('connectNothing');
  const b = entities[1];
  const polylineB = b === undefined ? null : entityPolyline(b);
  const chainB = polylineB === null ? null : KernelChain.of(polylineB);

  let meeting: Vec2 | null = null;
  let sB: number | null = null;
  let changedA: Segment[] | null = null;
  const real =
    chainB === null
      ? []
      : meetings(chainA, chainB)
          .filter((m) => m.sA > TOLERANCE && m.sA < chainA.total - TOLERANCE)
          .sort((p, q) => distance(p.point, picks[1]) - distance(q.point, picks[1]));
  if (real.length > 0) {
    meeting = real[0].point;
    sB = real[0].sB;
    changedA = connectChain(chainA, picks[0], meeting, real[0].sA);
  } else {
    // The extended carriers: A's own, or its end segment's, against the clicked carrier of B.
    const whole = openCurveOf(polylineA);
    let carrier: OpenCurve;
    if (whole !== null) carrier = whole;
    else {
      const first = chainA.segments[0].a;
      const last = chainA.segments[chainA.segments.length - 1].b;
      carrier = openCurveOfSegment(distance(picks[0], first) < distance(picks[0], last) ? chainA.segments[0] : chainA.segments[chainA.segments.length - 1]);
    }
    const nearest = crossings(carrier, boundary).sort((p, q) => distance(p, picks[1]) - distance(q, picks[1]));
    for (const point of nearest) {
      const moved = connectChain(chainA, picks[0], point, null);
      if (moved !== null) {
        meeting = point;
        changedA = moved;
        break;
      }
    }
  }
  if (changedA === null || meeting === null) return saying('connectNothing');
  const corner = meeting;
  const height = ownSlopes ? null : ((b === undefined ? null : heightAt(b, corner, picks[1])) ?? heightAt(a, corner, picks[0]));
  const bring = (entity: Entity, segments: readonly Segment[]): void => {
    const pieces = polylineEntities(entity, [polylineOf(segments, false)], heightsWith(heightsOf(entity), corner, height));
    if (missesHeight(pieces, corner, height) && !outcome.said.includes('heightFlat')) outcome.said.push('heightFlat');
    outcome.replaced.push({ original: entity, pieces });
  };
  bring(a, changedA);
  if (both && b !== undefined && chainB !== null) {
    // An object that cannot change (a circle, a closed polyline, a point on it already) stays as it is.
    const brought = connectChain(chainB, picks[1], corner, sB);
    if (brought !== null) bring(b, brought);
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// Remove slice and Split

/** The place on the chain a `Place` names; null when another shape's carrier does not cross the chain. */
function placeOn(chain: KernelChain, place: Place): number | null {
  if (place.kind === 'point') return chain.positionOf(place.point);
  let best: { s: number; d: number } | null = null;
  for (let i = 0; i < chain.segments.length; i++) {
    const segment = chain.segments[i];
    const curve = openCurveOfSegment(segment);
    const length = lengthOf(curve);
    const tolerance = toleranceOf(curve);
    for (const point of crossings(curve, place.curve)) {
      const u = placeOf(curve, point);
      if (u < -tolerance || u > length + tolerance) continue;
      const along = Math.min(length, Math.max(0, u));
      const d = distance(point, place.pick);
      if (best === null || d < best.d) best = { s: chain.starts[i] + (curve.kind === 'arc' ? along * curve.radius : along), d };
    }
  }
  return best === null ? null : best.s;
}

/**
 * Remove slice (Knip object, D5): the stretch of the object between its two places goes. A closed object has two stretches
 * between them, and the one that holds `pick`, the click on the object, goes.
 */
export function removeSlice(entity: Entity, pick: Vec2, places: readonly [Place, Place]): KernelOutcome {
  const outcome = none();
  const polyline = entityPolyline(entity);
  if (polyline === null) {
    outcome.refused.push(entity.objectName());
    return outcome;
  }
  const chain = KernelChain.of(polyline);
  const a = placeOn(chain, places[0]);
  const b = placeOn(chain, places[1]);
  if (a === null || b === null) return saying('placeNoCrossing');
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (hi - lo <= TOLERANCE || (chain.closed && chain.total - (hi - lo) <= TOLERANCE)) return saying('removeSliceNothing');
  let pieces: Segment[][];
  if (!chain.closed) pieces = [chain.slice(0, lo), chain.slice(hi, chain.total)];
  else {
    const clicked = chain.positionOf(pick);
    pieces = [clicked >= lo && clicked <= hi ? chain.stretch(hi, lo) : chain.slice(lo, hi)];
  }
  return { ...outcome, replaced: [{ original: entity, pieces: polylineEntities(entity, polylinesOf(pieces)) }] };
}

/**
 * Split (Verdeel object, D8): the object in two at its place. A closed object takes two places and becomes two open pieces.
 * The first piece keeps the handle. `junctions` names where the new ends of the pieces meet, so the page can give them a
 * node in linked mode.
 */
export function split(entity: Entity, pick: Vec2, places: readonly Place[]): KernelOutcome {
  void pick;
  const outcome = none();
  const polyline = entityPolyline(entity);
  if (polyline === null) {
    outcome.refused.push(entity.objectName());
    return outcome;
  }
  const chain = KernelChain.of(polyline);
  const a = placeOn(chain, places[0]);
  if (a === null) return saying('placeNoCrossing');
  let pieces: Segment[][];
  let junctions: Vec2[];
  if (!chain.closed) {
    if (a <= TOLERANCE || a >= chain.total - TOLERANCE) return saying('splitNothing');
    pieces = [chain.slice(0, a), chain.slice(a, chain.total)];
    junctions = [chain.pointAt(a)];
  } else {
    if (places.length < 2) return saying('splitNeedsTwo');
    const b = placeOn(chain, places[1]);
    if (b === null) return saying('placeNoCrossing');
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (hi - lo <= TOLERANCE || chain.total - (hi - lo) <= TOLERANCE) return saying('splitNothing');
    pieces = [chain.slice(lo, hi), chain.stretch(hi, lo)];
    junctions = [chain.pointAt(lo), chain.pointAt(hi)];
  }
  return { ...outcome, replaced: [{ original: entity, pieces: polylineEntities(entity, polylinesOf(pieces)) }], junctions };
}
