import {
  Arc,
  AttributeDefinition,
  AttributeEntity,
  AttributeFlags,
  Circle,
  Insert,
  isSurveyPoint,
  Line,
  LwPolyline,
  LwPolylineVertex,
  Polyline2D,
  PolylineFlags,
  TextEntity,
  transformEntity,
  TransformRefused,
  XY,
  XYZ,
  type Entity,
  type Similarity,
} from '@mintplayer/mercator-cad';
import {
  arcOf,
  arcSegment,
  closestParameter,
  cross,
  distance,
  distanceToSegment,
  dot,
  extendPolyline,
  filletSegments,
  GEOMETRY_TOLERANCE,
  normalize,
  normalizeAngle,
  offsetPolyline,
  pointAt,
  polylineOf,
  segmentLength,
  segmentsOf,
  sub,
  subSegment,
  TAU,
  tangentAt,
  trimPolyline,
  type Polyline,
  type Segment,
  type Vec2,
} from '@mintplayer/mercator-core';
import { runMore, type MoreOp } from './more-modify';

// The kernel's tools on real entities (docs/mercator_PRD.md §5.37, M5c): an entity becomes a polyline of S8's kernel,
// the kernel's trim, extend, offset and fillet run on it, and the result becomes entities like the original. Pure
// functions: the worker gives them detached copies of the entities and takes back what replaces each and what is added.

/** What a kernel tool does; the entities it works on are the modification's, in order. */
export type KernelOp =
  /** The stretch of the first entity around `pick`, between the nearest edges. */
  | { readonly op: 'trim'; readonly pick: Vec2; readonly edges: readonly Segment[] }
  /** The first entity's end nearest `pick`, carried on to the first boundary. */
  | { readonly op: 'extend'; readonly pick: Vec2; readonly boundaries: readonly Segment[] }
  /** A copy of the first entity at `distance` to the side `side` lies on; the distance from `side` to the entity when null (Through). */
  | { readonly op: 'offset'; readonly side: Vec2; readonly distance: number | null }
  /** The first and second entity (lines or arcs), joined by an arc of `radius` (0: meeting at a corner). */
  | { readonly op: 'fillet'; readonly picks: readonly [Vec2, Vec2]; readonly radius: number }
  /** The stretch of the first entity between two points removed; the same point breaks it in two. */
  | { readonly op: 'break'; readonly first: Vec2; readonly second: Vec2 }
  /** The entities chained end to end into the first's. */
  | { readonly op: 'join' }
  /** Each entity into its parts. */
  | { readonly op: 'explode' }
  /** M5e's tools (§5.40): array, chamfer, stretch, lengthen, reverse, divide, measure, overkill. */
  | MoreOp;

/** What a kernel tool did: the entities that replace each original (none: it goes), the entities it adds, what it said. */
export interface KernelOutcome {
  /** The first piece takes the original's handle and place; the worker gives the others new handles. */
  readonly replaced: { readonly original: Entity; readonly pieces: Entity[] }[];
  readonly added: Entity[];
  /** Message keys for the command line, in the order they came. */
  readonly said: string[];
  /** The type names of entities the tool has no rules for, left as they were. */
  readonly refused: string[];
  /**
   * Where the ends of new pieces meet (Split, docs/mercator_line_tools_PRD.md D8): one point per cut. In linked mode the page
   * gives the two ends there a shared node, as Pythagoras' invisible point is; in free mode they are plain coordinates.
   */
  readonly junctions?: readonly Vec2[];
}

const TOLERANCE = GEOMETRY_TOLERANCE;
/** Ends this close are one point when joining: survey coordinates leave a few digits less than the kernel's own. */
const JOIN_TOLERANCE = GEOMETRY_TOLERANCE * 10;

// A normal along -Z has the world's x mirrored for its OCS, so a polyline of the OCS runs mirrored in the world, with
// every bulge reversed. The map is its own inverse.
const flipsX = (normal: XYZ): boolean => normal.z < 0;

function mirrored(polyline: Polyline): Polyline {
  return { vertices: polyline.vertices.map(([x, y, bulge]) => [0 - x, y, 0 - bulge] as const), closed: polyline.closed };
}

const isPlan = (normal: XYZ): boolean => Math.abs(normal.x) < 1e-9 && Math.abs(normal.y) < 1e-9 && normal.z !== 0;

/**
 * An entity as a polyline of the world's plan, which the kernel and the snap primitives share: a line, an arc (bulge
 * tan(sweep/4); over half a turn, two segments), a circle (two half circles, closed), an LWPOLYLINE or a 2D polyline
 * (a normal along ±Z, no curve fit). Null for any other type.
 */
export function entityPolyline(entity: Entity): Polyline | null {
  if (entity instanceof Line) {
    const s = entity.startPoint;
    const e = entity.endPoint;
    return { vertices: [[s.x, s.y, 0], [e.x, e.y, 0]], closed: false };
  }
  if (entity instanceof Arc) {
    if (!isPlan(entity.normal) || !(entity.radius > 0)) return null;
    const sweep = normalizeAngle(entity.endAngle - entity.startAngle);
    const full = sweep < 1e-12 ? TAU : sweep;
    const parts = full > Math.PI ? 2 : 1;
    const segments = [...Array(parts).keys()].map((i) => arcSegment([entity.center.x, entity.center.y], entity.radius, entity.startAngle + (full * i) / parts, full / parts));
    const polyline = polylineOf(segments, false);
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof Circle) {
    if (!isPlan(entity.normal) || !(entity.radius > 0)) return null;
    const { x, y } = entity.center;
    const polyline: Polyline = { vertices: [[x + entity.radius, y, 1], [x - entity.radius, y, 1]], closed: true };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof LwPolyline) {
    if (!isPlan(entity.normal) || entity.vertices.length < 2) return null;
    const polyline: Polyline = { vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  if (entity instanceof Polyline2D) {
    const fitted = (entity.flags & (PolylineFlags.CurveFit | PolylineFlags.SplineFit)) !== 0;
    if (fitted || !isPlan(entity.normal) || entity.vertices.length < 2) return null;
    const polyline: Polyline = { vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed() };
    return flipsX(entity.normal) ? mirrored(polyline) : polyline;
  }
  return null;
}

/** The height of the plane a plan entity lies in: its elevation. */
export function elevationOf(entity: Entity): number {
  if (entity instanceof Line) return entity.startPoint.z;
  if (entity instanceof Circle) return entity.center.z;
  if (entity instanceof LwPolyline) return entity.elevation;
  if (entity instanceof Polyline2D) return entity.vertices[0]?.location.z ?? entity.elevation;
  return 0;
}

const normalOf = (entity: Entity): XYZ => (entity instanceof Line ? new XYZ(0, 0, 1) : (entity as unknown as { normal: XYZ }).normal);
export const thicknessOf = (entity: Entity): number => (entity as unknown as { thickness?: number }).thickness ?? 0;

/** What every entity carries that a piece of it keeps: the owner, the layer and the look. */
export function like<T extends Entity>(target: T, original: Entity): T {
  target.owner = original.owner;
  target.layer = original.layer;
  target.color = original.color;
  target.lineType = original.lineType;
  target.lineTypeScale = original.lineTypeScale;
  target.lineWeight = original.lineWeight;
  target.transparency = original.transparency;
  target.isInvisible = original.isInvisible;
  return target;
}

/** The chain of segments as one arc (its centre, radius, start angle and signed sweep), when they are one arc. */
function singleArc(segments: readonly Segment[]): { center: Vec2; radius: number; start: number; sweep: number } | null {
  const first = arcOf(segments[0]);
  if (first === null) return null;
  let sweep = 0;
  for (let i = 0; i < segments.length; i++) {
    const arc = arcOf(segments[i]);
    if (arc === null || Math.sign(arc.sweep) !== Math.sign(first.sweep)) return null;
    if (distance(arc.center, first.center) > TOLERANCE * 10 || Math.abs(arc.radius - first.radius) > TOLERANCE * 10) return null;
    if (i > 0 && distance(segments[i - 1].b, segments[i].a) > TOLERANCE * 10) return null;
    sweep += arc.sweep;
  }
  return { center: first.center, radius: first.radius, start: first.startAngle, sweep };
}

function lineEntity(original: Entity, a: Vec2, b: Vec2): Line {
  const line = like(new Line(), original);
  const z = elevationOf(original);
  line.startPoint = new XYZ(a[0], a[1], z);
  line.endPoint = new XYZ(b[0], b[1], z);
  line.thickness = thicknessOf(original);
  line.normal = original instanceof Line ? original.normal : new XYZ(0, 0, 1);
  return line;
}

/** A circle, or an arc, of the OCS the original lies in; `arc` is in the world's plan, as the kernel has it. */
function circleEntity(original: Entity, center: Vec2, radius: number, start: number | null, sweep: number): Circle {
  const normal = normalOf(original);
  const flip = flipsX(normal);
  const circle = like(start === null ? new Circle() : new Arc(), original);
  circle.center = new XYZ(flip ? -center[0] : center[0], center[1], elevationOf(original));
  circle.radius = radius;
  circle.normal = normal;
  circle.thickness = thicknessOf(original);
  if (circle instanceof Arc && start !== null) {
    // Counter-clockwise from the start; a clockwise sweep starts at its end. Mirrored into the OCS, the direction turns.
    const from = sweep >= 0 ? start : start + sweep;
    const to = from + Math.abs(sweep);
    const [a, b] = flip ? [Math.PI - to, Math.PI - from] : [from, to];
    circle.startAngle = normalizeAngle(a);
    circle.endAngle = normalizeAngle(b);
  }
  return circle;
}

function polylineEntity(original: Entity, polyline: Polyline): LwPolyline {
  const normal = normalOf(original);
  const ocs = flipsX(normal) ? mirrored(polyline) : polyline;
  const result = like(new LwPolyline(), original);
  result.vertices = ocs.vertices.map(([x, y, bulge]) => {
    const vertex = new LwPolylineVertex(new XY(x, y));
    vertex.bulge = bulge;
    return vertex;
  });
  result.isClosed = polyline.closed;
  result.elevation = elevationOf(original);
  result.normal = original instanceof Line ? new XYZ(0, 0, 1) : normal;
  result.thickness = thicknessOf(original);
  return result;
}

/**
 * The polylines the kernel made from `original` as entities like it (its layer, colour, linetype, lineweight, linetype
 * scale, transparency, thickness, normal, elevation). A polyline of one straight segment, from a line, is a LINE; a
 * chain of arcs around one centre, from an arc or a circle (or a fillet's, from a line), is an ARC, and a whole turn
 * of them a CIRCLE; anything else is an LWPOLYLINE. Vertex widths are lost where a vertex is cut.
 */
export function polylineEntities(original: Entity, polylines: readonly Polyline[]): Entity[] {
  const keepsPolyline = original instanceof LwPolyline || original instanceof Polyline2D;
  return polylines.map((polyline) => {
    const segments = segmentsOf(polyline.vertices, polyline.closed);
    if (!keepsPolyline && segments.length > 0) {
      if (!polyline.closed && segments.length === 1 && arcOf(segments[0]) === null) return lineEntity(original, segments[0].a, segments[0].b);
      const arc = singleArc(segments);
      if (arc !== null) {
        if (polyline.closed && Math.abs(arc.sweep) >= TAU - 1e-6) return circleEntity(original, arc.center, arc.radius, null, 0);
        if (!polyline.closed && Math.abs(arc.sweep) < TAU - 1e-6) return circleEntity(original, arc.center, arc.radius, arc.start, arc.sweep);
      }
    }
    return polylineEntity(original, polyline);
  });
}

export const none = (): KernelOutcome => ({ replaced: [], added: [], said: [], refused: [] });
export const saying =(key: string): KernelOutcome => ({ ...none(), said: [key] });

/** The kernel's polyline of an entity; the refusal by the entity's type name when it has none. */
function polylineOrRefuse(entity: Entity, outcome: KernelOutcome): Polyline | null {
  const polyline = entityPolyline(entity);
  if (polyline === null) outcome.refused.push(entity.objectName());
  return polyline;
}

/**
 * Runs a kernel tool on entities (detached copies the caller owns). `contents` gives a block's entities as fresh copies,
 * for EXPLODE of an insert; without it an insert is refused.
 */
export function runKernel(entities: readonly Entity[], op: KernelOp, contents?: (insert: Insert) => Entity[]): KernelOutcome {
  switch (op.op) {
    case 'trim':
      return trim(entities[0], op.pick, op.edges);
    case 'extend':
      return extend(entities[0], op.pick, op.boundaries);
    case 'offset':
      return offset(entities[0], op.side, op.distance);
    case 'fillet':
      return fillet(entities[0], op.picks[0], entities[1], op.picks[1], op.radius);
    case 'break':
      return breakAt(entities[0], op.first, op.second);
    case 'join':
      return join(entities);
    case 'explode':
      return explode(entities, contents);
    default:
      return runMore(entities, op);
  }
}

function trim(entity: Entity, pick: Vec2, edges: readonly Segment[]): KernelOutcome {
  const outcome = none();
  const polyline = polylineOrRefuse(entity, outcome);
  if (polyline === null) return outcome;
  const parts = trimPolyline(polyline, edges, pick);
  if (parts === null) return saying('trimNothing');
  return { ...outcome, replaced: [{ original: entity, pieces: polylineEntities(entity, parts) }] };
}

function extend(entity: Entity, pick: Vec2, boundaries: readonly Segment[]): KernelOutcome {
  const outcome = none();
  const polyline = polylineOrRefuse(entity, outcome);
  if (polyline === null) return outcome;
  if (polyline.closed) return saying('extendClosed');
  const first = polyline.vertices[0];
  const last = polyline.vertices[polyline.vertices.length - 1];
  const end = distance(pick, [first[0], first[1]]) < distance(pick, [last[0], last[1]]) ? 'start' : 'end';
  const extended = extendPolyline(polyline, end, boundaries);
  if (extended === null) return saying('extendNothing');
  return { ...outcome, replaced: [{ original: entity, pieces: polylineEntities(entity, [extended]) }] };
}

/** The point of the polyline nearest `p`, how far it is, and the direction of travel there. */
function nearestOn(polyline: Polyline, p: Vec2): { point: Vec2; distance: number; tangent: Vec2 } {
  let best = { point: p, distance: Infinity, tangent: [1, 0] as Vec2 };
  for (const s of segmentsOf(polyline.vertices, polyline.closed)) {
    if (segmentLength(s) <= TOLERANCE) continue;
    const t = closestParameter(s, p);
    const point = pointAt(s, t);
    const d = distance(p, point);
    if (d < best.distance) best = { point, distance: d, tangent: tangentAt(s, t) };
  }
  return best;
}

function offset(entity: Entity, side: Vec2, wanted: number | null): KernelOutcome {
  const outcome = none();
  const polyline = polylineOrRefuse(entity, outcome);
  if (polyline === null) return outcome;
  const near = nearestOn(polyline, side);
  const by = wanted ?? near.distance;
  if (!(by > TOLERANCE) || !Number.isFinite(near.distance)) return saying('offsetNothing');
  // The side of the curve the point lies on: left of the direction of travel offsets by a positive distance.
  const left = cross(near.tangent, sub(side, near.point)) >= 0;
  const parts = offsetPolyline(polyline, left ? by : -by);
  if (parts.length === 0) return saying('offsetNothing');
  return { ...outcome, added: polylineEntities(entity, parts) };
}

/** The single segment of a line or an arc entity; null for a circle, a polyline or anything else. */
export function singleSegment(entity: Entity): Segment | null {
  if (!(entity instanceof Line) && !(entity instanceof Arc)) return null;
  const polyline = entityPolyline(entity);
  if (polyline === null) return null;
  const segments = segmentsOf(polyline.vertices, false);
  return segments.length === 1 ? segments[0] : null;
}

function fillet(first: Entity, pick1: Vec2, second: Entity, pick2: Vec2, radius: number): KernelOutcome {
  const outcome = none();
  if (first === undefined || second === undefined || first === second) return saying('filletTwo');
  const s1 = singleSegment(first);
  const s2 = singleSegment(second);
  if (s1 === null || s2 === null) {
    for (const [entity, segment] of [[first, s1], [second, s2]] as const) if (segment === null) outcome.refused.push(entity.objectName());
    return outcome;
  }
  const result = filletSegments(s1, pick1, s2, pick2, radius);
  if (!result.ok) return saying(result.reason === 'parallel' ? 'filletParallel' : result.reason === 'too-large' ? 'filletTooLarge' : 'filletNoSolution');
  return {
    ...outcome,
    replaced: [
      { original: first, pieces: polylineEntities(first, [polylineOf([result.first], false)]) },
      { original: second, pieces: polylineEntities(second, [polylineOf([result.second], false)]) },
    ],
    added: result.arc === null ? [] : polylineEntities(first, [polylineOf([result.arc], false)]),
  };
}

/** The stretch of the segments from `from` to `to` along them. */
function slice(segments: readonly Segment[], starts: readonly number[], lengths: readonly number[], from: number, to: number): Segment[] {
  const out: Segment[] = [];
  segments.forEach((s, i) => {
    const t0 = Math.max(0, (from - starts[i]) / lengths[i]);
    const t1 = Math.min(1, (to - starts[i]) / lengths[i]);
    if ((t1 - t0) * lengths[i] <= TOLERANCE) return;
    out.push(t0 === 0 && t1 === 1 ? s : subSegment(s, t0, t1));
  });
  return out;
}

function breakAt(entity: Entity, first: Vec2, second: Vec2): KernelOutcome {
  const outcome = none();
  const polyline = polylineOrRefuse(entity, outcome);
  if (polyline === null) return outcome;
  const segments = segmentsOf(polyline.vertices, polyline.closed).filter((s) => segmentLength(s) > TOLERANCE);
  const lengths = segments.map((s) => segmentLength(s));
  const starts: number[] = [];
  let total = 0;
  for (const l of lengths) {
    starts.push(total);
    total += l;
  }
  const along = (p: Vec2): number => {
    let best = Infinity;
    let at = 0;
    segments.forEach((s, i) => {
      const d = distanceToSegment(s, p);
      if (d < best) {
        best = d;
        at = starts[i] + closestParameter(s, p) * lengths[i];
      }
    });
    return at;
  };
  const a = along(first);
  const b = along(second);
  let pieces: Segment[][];
  if (polyline.closed) {
    // The stretch counter-clockwise (along the polyline) from the first point to the second goes; one open piece stays.
    if (Math.abs(a - b) <= TOLERANCE) return saying('breakTwoPoints');
    pieces = [b > a ? [...slice(segments, starts, lengths, b, total), ...slice(segments, starts, lengths, 0, a)] : slice(segments, starts, lengths, b, a)];
  } else {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    pieces = hi - lo <= TOLERANCE ? [slice(segments, starts, lengths, 0, lo), slice(segments, starts, lengths, lo, total)] : [slice(segments, starts, lengths, 0, lo), slice(segments, starts, lengths, hi, total)];
    pieces = pieces.filter((p) => p.length > 0);
    // A break that takes nothing off (a point at an end) changes nothing.
    if (pieces.length === 1 && hi - lo <= TOLERANCE) return saying('breakNothing');
  }
  return { ...outcome, replaced: [{ original: entity, pieces: polylineEntities(entity, pieces.filter((p) => p.length > 0).map((p) => polylineOf(p, false))) }] };
}

/** Two neighbouring segments as one, when they run on along one line or one circle. */
function merged(prev: Segment, next: Segment): Segment | null {
  const p = arcOf(prev);
  const n = arcOf(next);
  if (p === null && n === null) {
    const u = normalize(sub(prev.b, prev.a));
    const v = normalize(sub(next.b, next.a));
    const along = Math.max(segmentLength(prev), segmentLength(next));
    return dot(u, v) > 0 && Math.abs(cross(u, v)) * along <= TOLERANCE ? { a: prev.a, b: next.b, bulge: 0 } : null;
  }
  if (p === null || n === null) return null;
  if (distance(p.center, n.center) > JOIN_TOLERANCE || Math.abs(p.radius - n.radius) > JOIN_TOLERANCE) return null;
  if (Math.sign(p.sweep) !== Math.sign(n.sweep) || Math.abs(p.sweep + n.sweep) >= TAU - 1e-6) return null;
  return arcSegment(p.center, p.radius, p.startAngle, p.sweep + n.sweep);
}

/** `chain` with `more` run on after it; they meet at `chain`'s end, and one segment replaces the two that run on alike. */
function appended(chain: readonly Segment[], more: readonly Segment[]): Segment[] {
  const out = chain.slice();
  const [head, ...rest] = more;
  const joined = merged(out[out.length - 1], head);
  if (joined === null) out.push({ ...head, a: out[out.length - 1].b });
  else out[out.length - 1] = joined;
  out.push(...rest);
  return out;
}

const reversedChain = (segments: readonly Segment[]): Segment[] => segments.map((s) => ({ a: s.b, b: s.a, bulge: -s.bulge })).reverse();

function join(entities: readonly Entity[]): KernelOutcome {
  const outcome = none();
  const open: { entity: Entity; segments: Segment[] }[] = [];
  for (const entity of entities) {
    const polyline = entityPolyline(entity);
    if (polyline === null) outcome.refused.push(entity.objectName());
    else if (!polyline.closed) open.push({ entity, segments: segmentsOf(polyline.vertices, false).filter((s) => segmentLength(s) > TOLERANCE) });
  }
  if (open.length < 2) return { ...outcome, said: ['joinNothing'] };
  const seed = open[0];
  let chain = seed.segments;
  const used = [seed];
  for (let again = true; again; ) {
    again = false;
    for (const piece of open) {
      if (used.includes(piece) || piece.segments.length === 0) continue;
      const start = chain[0].a;
      const end = chain[chain.length - 1].b;
      const head = piece.segments[0].a;
      const tail = piece.segments[piece.segments.length - 1].b;
      if (distance(end, head) <= JOIN_TOLERANCE) chain = appended(chain, piece.segments);
      else if (distance(end, tail) <= JOIN_TOLERANCE) chain = appended(chain, reversedChain(piece.segments));
      else if (distance(tail, start) <= JOIN_TOLERANCE) chain = appended(piece.segments, chain);
      else if (distance(head, start) <= JOIN_TOLERANCE) chain = appended(reversedChain(piece.segments), chain);
      else continue;
      used.push(piece);
      again = true;
    }
  }
  if (used.length < 2) return { ...outcome, said: ['joinNothing'] };
  const closed = chain.length > 1 && distance(chain[chain.length - 1].b, chain[0].a) <= JOIN_TOLERANCE;
  const result = polylineEntities(seed.entity, [polylineOf(chain, closed)]);
  return {
    ...outcome,
    replaced: [{ original: seed.entity, pieces: result }, ...used.slice(1).map((piece) => ({ original: piece.entity, pieces: [] as Entity[] }))],
  };
}

function explode(entities: readonly Entity[], contents?: (insert: Insert) => Entity[]): KernelOutcome {
  const outcome = none();
  for (const entity of entities) {
    // A survey point is a point, not a block: exploded, it would be loose texts without a number (surveying PRD D1).
    if (isSurveyPoint(entity)) {
      if (!outcome.said.includes('explodePoint')) outcome.said.push('explodePoint');
      continue;
    }
    if (entity instanceof Insert) {
      const parts = contents === undefined ? null : explodedInsert(entity, contents(entity));
      if (parts === null) outcome.refused.push(entity.objectName());
      else outcome.replaced.push({ original: entity, pieces: parts });
      continue;
    }
    const polyline = entity instanceof LwPolyline || entity instanceof Polyline2D ? entityPolyline(entity) : null;
    if (polyline === null) {
      outcome.refused.push(entity.objectName());
      continue;
    }
    const pieces = segmentsOf(polyline.vertices, polyline.closed)
      .filter((s) => segmentLength(s) > TOLERANCE)
      .map((s) => {
        const arc = arcOf(s);
        return arc === null ? lineEntity(entity, s.a, s.b) : circleEntity(entity, arc.center, arc.radius, arc.startAngle, arc.sweep);
      });
    outcome.replaced.push({ original: entity, pieces });
  }
  if (outcome.replaced.length === 0 && outcome.refused.length === 0 && outcome.said.length === 0) outcome.said.push('explodeNothing');
  return outcome;
}

/** The similarity that takes a block's entities to where an insert draws them (`base` is the block's base point). */
export function insertSimilarity(insert: Insert, base: XYZ): Similarity {
  // The insert's OCS: for a normal along -Z, the world's x is mirrored.
  const o = insert.normal.z < 0 ? -1 : 1;
  const c = Math.cos(insert.rotation);
  const s = Math.sin(insert.rotation);
  const a = o * c * insert.xScale;
  const b = s * insert.xScale;
  const cc = -o * s * insert.yScale;
  const d = c * insert.yScale;
  return [a, b, cc, d, -(a * base.x + cc * base.y) + o * insert.insertPoint.x, -(b * base.x + d * base.y) + insert.insertPoint.y];
}

/**
 * An insert as the entities its block holds, drawn where the insert draws them (`copies` are the block's entities as
 * fresh copies); its visible attributes become texts. Null for what has no such rules: an array of inserts, a normal
 * tilted out of the plan, scales that differ in size.
 */
function explodedInsert(insert: Insert, copies: readonly Entity[]): Entity[] | null {
  if (insert.rowCount > 1 || insert.columnCount > 1 || !isPlan(insert.normal)) return null;
  if (Math.abs(Math.abs(insert.xScale) - Math.abs(insert.yScale)) > 1e-9 * Math.abs(insert.xScale) || insert.xScale === 0) return null;
  const record = insert.block;
  const base = record?.begin.basePoint ?? new XYZ(0, 0, 0);
  const m = insertSimilarity(insert, base);
  const parts: Entity[] = [];
  for (const copy of copies) {
    if (copy instanceof AttributeDefinition) continue;
    try {
      transformEntity(copy, m);
    } catch (error) {
      if (error instanceof TransformRefused) return null;
      throw error;
    }
    copy.owner = insert.owner;
    parts.push(copy);
  }
  for (const attribute of insert.attributes) {
    if ((attribute.flags & AttributeFlags.Hidden) !== 0 || attribute.isInvisible) continue;
    parts.push(attributeText(attribute, insert));
  }
  return parts;
}

function attributeText(attribute: AttributeEntity, insert: Insert): TextEntity {
  const text = like(new TextEntity(), attribute);
  text.owner = insert.owner;
  text.value = attribute.value;
  text.insertPoint = attribute.insertPoint;
  text.alignmentPoint = attribute.alignmentPoint;
  text.height = attribute.height;
  text.horizontalAlignment = attribute.horizontalAlignment;
  text.verticalAlignment = attribute.verticalAlignment;
  text.widthFactor = attribute.widthFactor;
  text.obliqueAngle = attribute.obliqueAngle;
  text.rotation = attribute.rotation;
  text.style = attribute.style;
  text.mirror = attribute.mirror;
  text.normal = attribute.normal;
  text.thickness = attribute.thickness;
  return text;
}
