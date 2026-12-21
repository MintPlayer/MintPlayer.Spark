import {
  Arc,
  Circle,
  composeSimilarity,
  Insert,
  Line,
  LwPolyline,
  MText,
  Point,
  Polyline2D,
  Polyline3D,
  rotationAbout,
  Solid,
  Spline,
  TextEntity,
  isAnnotation,
  stretchAnnotation,
  transformEntity,
  TransformRefused,
  translation,
  XY,
  XYZ,
  type Entity,
  type Similarity,
} from '@mintplayer/mercator-cad';
import {
  arcOf,
  arcSegment,
  chamferSegments,
  distance,
  GEOMETRY_TOLERANCE,
  normalize,
  normalizeAngle,
  pointAt,
  polylineOf,
  reversePolyline,
  segmentLength,
  segmentsOf,
  sub,
  dot,
  TAU,
  tangentAt,
  type Polyline,
  type Segment,
  type TangentCurve,
  type Vec2,
} from '@mintplayer/mercator-core';
import { curvePolyline, endPoints, openCurveOf, reachCurve } from './reach';
import { connect, removeSlice, split, type Place } from './line-tools';
import { entityPolyline } from './entity-polyline';
import { heightAt, heightsOf, heightsWith, missesHeight } from './heights';
import { like, none, polylineEntities, saying, singleSegment, thicknessOf, type KernelOp, type KernelOutcome } from './kernel-edits';

export type { Place } from './line-tools';

// The rest of the modify set (docs/mercator_PRD.md §5.40, M5e): ARRAY, CHAMFER, STRETCH, LENGTHEN, REVERSE, DIVIDE,
// MEASURE and OVERKILL on real entities. Like M5c's tools they are pure: the worker gives them detached copies and takes
// back what replaces each and what is added. (ALIGN is a similarity the command computes, `alignSimilarity`, and goes
// through M5b's transform.)

const TOLERANCE = GEOMETRY_TOLERANCE;

/** The kernel operations of M5e; `runKernel` hands them to {@link runMore}. */
export type MoreOp =
  /** A copy of every entity under each matrix (ARRAYRECT, ARRAYPOLAR); the worker makes them, as COPY's. */
  | { readonly op: 'copies'; readonly matrices: readonly Similarity[] }
  /** The first entity is the path; copies of the others along it, `count` of them or one every `spacing`, from the base point. */
  | { readonly op: 'arrayPath'; readonly count: number | null; readonly spacing: number | null; readonly align: boolean; readonly base: Vec2 }
  /** Two lines cut at `d1` and `d2` from their corner and joined; without `trim` they stay and only the joining line is added. */
  | { readonly op: 'chamfer'; readonly picks: readonly [Vec2, Vec2]; readonly d1: number; readonly d2: number; readonly trim: boolean }
  /** Every vertex of each 2D polyline between two straight segments. */
  | { readonly op: 'chamferPolyline'; readonly d1: number; readonly d2: number }
  /** What the polygon `window` holds of each entity moves by `by`. */
  | { readonly op: 'stretch'; readonly window: readonly Vec2[]; readonly by: Vec2 }
  /**
   * The end of the first entity nearest `pick`; `angle` makes `value` an arc's angle (delta, total); `to` is Dynamic's new end.
   * The end leaves its node, which stays (docs/mercator_line_tools_PRD.md D18).
   */
  | { readonly op: 'lengthen'; readonly mode: 'delta' | 'percent' | 'total' | 'dynamic'; readonly value: number; readonly angle: boolean; readonly pick: Vec2; readonly to: Vec2 | null }
  /**
   * Every entity (lines and arcs) extended, or trimmed, to the boundary's line or circle, extended (styles PRD D44). `onto` is the
   * handle of the boundary's entity, which is among the entities and stays as it is: an end that is extended to it takes its
   * height there (docs/mercator_leftovers_PRD.md D2). Without it each keeps its own slope.
   */
  | { readonly op: 'reach'; readonly mode: 'extend' | 'trim'; readonly boundary: TangentCurve; readonly pick?: Vec2; readonly onto?: string }
  /**
   * Connect (Verbind/Verkort/Projecteer, PRD D2): the first entity (a curve, or a POINT, which is projected onto the boundary)
   * comes to where it meets the second, nearest the second pick, and the part clicked stays when it is cut back. `entities[1]`,
   * the second object, is always given: its true crossings come first, `boundary` (the carrier of the segment clicked) after.
   * With `both` it comes to the meeting too, keeping the part double-clicked. The corner has the second one's height there, or with
   * `ownSlopes` each end lies on its own line's slope (docs/mercator_leftovers_PRD.md D2).
   * `again`: the double-click whose first click connected the first one alone. The worker takes that step back first, so the two
   * together are one undo step, and does nothing when that step changed nothing (D40).
   */
  | { readonly op: 'connect'; readonly picks: readonly [Vec2, Vec2]; readonly boundary: TangentCurve; readonly both: boolean; readonly ownSlopes?: boolean; readonly again?: true }
  /** Remove slice (Knip object, D5): the stretch of the first entity between two places goes; a closed one loses the stretch that holds `pick`. */
  | { readonly op: 'removeSlice'; readonly pick: Vec2; readonly places: readonly [Place, Place] }
  /**
   * Split (Verdeel object, D8): the first entity in two at one place, or a closed one in two open pieces at two. `outcome.junctions`
   * names where they meet; with `link` (linked mode) the page gives the two ends at each a shared node.
   */
  | { readonly op: 'split'; readonly pick: Vec2; readonly places: readonly Place[]; readonly link?: boolean }
  | { readonly op: 'reverse' }
  /** How high each entity stands on its own plane; 0 makes it flat again. */
  | { readonly op: 'extrude'; readonly height: number }
  /** The first entity into `parts` equal parts, a point at each division. */
  | { readonly op: 'divide'; readonly parts: number }
  /** A point every `length` along the first entity from its end nearest `pick`. */
  | { readonly op: 'measure'; readonly length: number; readonly pick: Vec2 }
  /** Duplicates deleted and overlapping collinear lines and concentric arcs merged; `ignore` names general properties to disregard. */
  | { readonly op: 'overkill'; readonly tolerance: number; readonly ignore: readonly string[] };

/** Runs one of M5e's operations on entities (detached copies the caller owns). */
export function runMore(entities: readonly Entity[], op: MoreOp): KernelOutcome {
  switch (op.op) {
    case 'copies':
    case 'arrayPath':
      // The worker copies them under new handles (`copyPlan`); there is nothing to rebuild.
      return none();
    case 'chamfer':
      return chamfer(entities[0], op.picks[0], entities[1], op.picks[1], op.d1, op.d2, op.trim);
    case 'chamferPolyline':
      return chamferPolylines(entities, op.d1, op.d2);
    case 'stretch':
      return stretch(entities, op.window, op.by);
    case 'lengthen':
      return lengthen(entities[0], op);
    case 'reach':
      return reach(entities, op);
    case 'connect':
      return connect(entities, op.picks, op.boundary, op.both, op.ownSlopes === true);
    case 'removeSlice':
      return removeSlice(entities[0], op.pick, op.places);
    case 'split':
      return split(entities[0], op.pick, op.places);
    case 'reverse':
      return reverse(entities);
    case 'extrude':
      return extrude(entities, op.height);
    case 'divide':
      return divide(entities[0], op.parts);
    case 'measure':
      return measure(entities[0], op.length, op.pick);
    case 'overkill':
      return overkill(entities, op.tolerance, op.ignore);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// ARRAY: the matrices of the copies. The copies themselves are M5b's transform under new handles.

/** ARRAYRECT's copies: `rows` by `columns`, `rowSpacing` up and `columnSpacing` across; the original is the first cell. */
export function rectangularMatrices(rows: number, columns: number, rowSpacing: number, columnSpacing: number): Similarity[] {
  const out: Similarity[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) if (r > 0 || c > 0) out.push(translation(c * columnSpacing, r * rowSpacing));
  }
  return out;
}

/**
 * ARRAYPOLAR's copies: `count` items in all (the original is the first) about `center`, over `fill` radians (a whole
 * turn spaces them evenly round, a part of one puts the last at its end). Items that do not rotate keep their
 * orientation and move with `base`, a point of theirs.
 */
export function polarMatrices(center: Vec2, count: number, fill: number, rotateItems: boolean, base: Vec2): Similarity[] {
  const step = Math.abs(fill) >= TAU - 1e-9 ? fill / count : fill / Math.max(1, count - 1);
  const out: Similarity[] = [];
  for (let i = 1; i < count; i++) {
    const turn = rotationAbout(center, i * step);
    if (rotateItems) {
      out.push(turn);
      continue;
    }
    const [a, b, c, d, e, f] = turn;
    out.push(translation(a * base[0] + c * base[1] + e - base[0], b * base[0] + d * base[1] + f - base[1]));
  }
  return out;
}

/** A polyline's segments with their lengths and the start of each along it. */
function measured(polyline: Polyline): { segments: Segment[]; lengths: number[]; starts: number[]; total: number } {
  const segments = segmentsOf(polyline.vertices, polyline.closed).filter((s) => segmentLength(s) > TOLERANCE);
  const lengths = segments.map((s) => segmentLength(s));
  const starts: number[] = [];
  let total = 0;
  for (const l of lengths) {
    starts.push(total);
    total += l;
  }
  return { segments, lengths, starts, total };
}

/** The point `s` along the polyline (held to its ends) and the direction of travel there. */
function alongPolyline(along: ReturnType<typeof measured>, s: number): { point: Vec2; tangent: Vec2 } {
  const at = Math.min(Math.max(s, 0), along.total);
  let i = along.segments.length - 1;
  while (i > 0 && along.starts[i] > at) i--;
  const t = Math.min(1, Math.max(0, (at - along.starts[i]) / along.lengths[i]));
  return { point: pointAt(along.segments[i], t), tangent: tangentAt(along.segments[i], t) };
}

/**
 * ARRAYPATH's copies: items placed along `path` from its start, `count` of them (the last at its end; round a closed
 * path evenly) or one every `spacing`; each carried from `base` to its place and, with `align`, turned by how far the path
 * has turned since its start. A copy that would lie on the original is left out.
 */
export function pathMatrices(path: Polyline, count: number | null, spacing: number | null, align: boolean, base: Vec2): Similarity[] {
  const along = measured(path);
  if (along.segments.length === 0) return [];
  const n = count ?? Math.floor(along.total / (spacing as number) + 1e-9) + 1;
  const step = count === null ? (spacing as number) : path.closed ? along.total / count : count > 1 ? along.total / (count - 1) : 0;
  const first = alongPolyline(along, 0);
  const startAngle = Math.atan2(first.tangent[1], first.tangent[0]);
  const out: Similarity[] = [];
  for (let i = 0; i < n; i++) {
    const { point, tangent } = alongPolyline(along, i * step);
    const turn = align ? Math.atan2(tangent[1], tangent[0]) - startAngle : 0;
    const moved = translation(point[0] - base[0], point[1] - base[1]);
    const matrix = Math.abs(turn) > 1e-12 ? composeSimilarity(rotationAbout(point, turn), moved) : moved;
    const identity = Math.abs(turn) <= 1e-12 && Math.hypot(point[0] - base[0], point[1] - base[1]) <= TOLERANCE;
    if (!identity) out.push(matrix);
  }
  return out;
}

/**
 * What the worker copies for an array operation: the matrices, and how many leading entities are not copied (the path).
 * Null for any other operation.
 */
export function copyPlan(op: KernelOp, entities: readonly Entity[]): { matrices: readonly Similarity[]; skip: number } | null {
  if (op.op === 'copies') return { matrices: op.matrices, skip: 0 };
  if (op.op !== 'arrayPath') return null;
  const path = entities[0] === undefined ? null : entityPolyline(entities[0]);
  return { matrices: path === null ? [] : pathMatrices(path, op.count, op.spacing, op.align, op.base), skip: 1 };
}

// ---------------------------------------------------------------------------------------------------------------------
// ALIGN

/**
 * ALIGN in plan: the similarity that takes the first source point to the first destination point and, with a second
 * pair, turns the source's direction onto the destination's, scaling to the destination's length when `scale`. A third
 * pair is for 3D and is ignored. Null for a second pair whose points coincide.
 */
export function alignSimilarity(pairs: readonly (readonly [Vec2, Vec2])[], scale: boolean): Similarity | null {
  if (pairs.length === 0) return null;
  const [s1, d1] = pairs[0];
  if (pairs.length === 1) return translation(d1[0] - s1[0], d1[1] - s1[1]);
  const [s2, d2] = pairs[1];
  const source = sub(s2, s1);
  const target = sub(d2, d1);
  const ls = Math.hypot(source[0], source[1]);
  const lt = Math.hypot(target[0], target[1]);
  if (!(ls > TOLERANCE) || !(lt > TOLERANCE)) return null;
  const turn = Math.atan2(target[1], target[0]) - Math.atan2(source[1], source[0]);
  const k = scale ? lt / ls : 1;
  const a = k * Math.cos(turn);
  const b = k * Math.sin(turn);
  return [a, b, -b, a, d1[0] - (a * s1[0] - b * s1[1]), d1[1] - (b * s1[0] + a * s1[1])];
}

// ---------------------------------------------------------------------------------------------------------------------
// CHAMFER

function chamfer(first: Entity, pick1: Vec2, second: Entity, pick2: Vec2, d1: number, d2: number, trim: boolean): KernelOutcome {
  const outcome = none();
  if (first === undefined || second === undefined || first === second) return saying('chamferTwo');
  // Lines only: AutoCAD refuses arcs too.
  const s1 = first instanceof Line ? singleSegment(first) : null;
  const s2 = second instanceof Line ? singleSegment(second) : null;
  if (s1 === null || s2 === null) {
    for (const [entity, segment] of [[first, s1], [second, s2]] as const) if (segment === null) outcome.refused.push(entity.objectName());
    return outcome;
  }
  const result = chamferSegments(s1, pick1, s2, pick2, d1, d2);
  if (!result.ok) return saying(result.reason === 'parallel' ? 'chamferParallel' : result.reason === 'too-large' ? 'chamferTooLarge' : 'chamferNoSolution');
  const kept = [polylineEntities(first, [polylineOf([result.first], false)]), polylineEntities(second, [polylineOf([result.second], false)])];
  // The line between the cuts runs from the height of the one to that of the other.
  const joining = result.chamfer === null ? [] : polylineEntities(first, [polylineOf([result.chamfer], false)], heightsOf(...kept.flat()));
  if (!trim) return { ...outcome, added: joining };
  return { ...outcome, replaced: [{ original: first, pieces: kept[0] }, { original: second, pieces: kept[1] }], added: joining };
}

/** CHAMFER's Polyline option: each vertex between two straight segments, the earlier cut by `d1` and the later by `d2`. A 3D polyline's are all straight. */
function chamferPolylines(entities: readonly Entity[], d1: number, d2: number): KernelOutcome {
  const outcome = none();
  let cut = 0;
  for (const entity of entities) {
    const polyline = entity instanceof LwPolyline || entity instanceof Polyline2D || entity instanceof Polyline3D ? entityPolyline(entity) : null;
    if (polyline === null) {
      outcome.refused.push(entity.objectName());
      continue;
    }
    const v = polyline.vertices;
    const n = v.length;
    const straight = (i: number): boolean => v[i][2] === 0;
    const lengthOf = (i: number): number => distance([v[i][0], v[i][1]], [v[(i + 1) % n][0], v[(i + 1) % n][1]]);
    // How much of each segment the cuts already take, so two cuts never overlap.
    const taken = new Array<number>(n).fill(0);
    const chamfered = new Set<number>();
    for (let i = polyline.closed ? 0 : 1; i < (polyline.closed ? n : n - 1); i++) {
      const prev = (i + n - 1) % n;
      if (!straight(prev) || !straight(i)) continue;
      if (taken[prev] + d1 > lengthOf(prev) - TOLERANCE || taken[i] + d2 > lengthOf(i) - TOLERANCE) continue;
      taken[prev] += d1;
      taken[i] += d2;
      chamfered.add(i);
    }
    if (chamfered.size === 0) continue;
    const vertices: [number, number, number][] = [];
    v.forEach(([x, y, bulge], i) => {
      if (!chamfered.has(i)) {
        vertices.push([x, y, bulge]);
        return;
      }
      const back = normalize(sub([v[(i + n - 1) % n][0], v[(i + n - 1) % n][1]], [x, y]));
      const ahead = normalize(sub([v[(i + 1) % n][0], v[(i + 1) % n][1]], [x, y]));
      vertices.push([x + back[0] * d1, y + back[1] * d1, 0], [x + ahead[0] * d2, y + ahead[1] * d2, bulge]);
    });
    cut += chamfered.size;
    outcome.replaced.push({ original: entity, pieces: polylineEntities(entity, [{ vertices, closed: polyline.closed }]) });
  }
  if (cut === 0 && outcome.refused.length === 0) outcome.said.push('chamferNothing');
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// STRETCH

/** Whether a point lies in a polygon (crossing number); the window of a crossing rectangle is its four corners. */
export function insideWindow(window: readonly Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = window.length - 1; i < window.length; j = i++) {
    const [xi, yi] = window[i];
    const [xj, yj] = window[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const shifted = (p: XYZ, by: Vec2): XYZ => new XYZ(p.x + by[0], p.y + by[1], p.z);

/** The one point that places an entity of a kind without defining points of its own: a centre, an insertion point. */
function anchorOf(entity: Entity): XYZ | null {
  if (entity instanceof Circle) return entity.center;
  if (entity instanceof Point) return entity.location;
  if (entity instanceof TextEntity || entity instanceof MText || entity instanceof Insert) return entity.insertPoint;
  return null;
}

/** An OCS point as the world sees it: a normal along -Z mirrors the x. */
const worldOf = (x: number, y: number, normal: XYZ): Vec2 => [normal.z < 0 ? -x : x, y];

/**
 * STRETCH of one entity, in place (a detached copy the caller owns): the defining points inside `window` move by `by`
 * and the others stay: a line's ends, a polyline's vertices (their bulges kept, so an arc segment's chord changes and its
 * included angle does not), an arc's ends (its included angle kept, so its radius follows the chord). An entity with one
 * anchor (a circle's centre, a text's or insert's insertion point, a point) moves whole when the anchor is inside, and
 * so does any entity whose defining points all are. Returns whether it changed; throws {@link TransformRefused} for a
 * type a whole move has no rules for.
 */
export function stretchEntity(entity: Entity, window: readonly Vec2[], by: Vec2): boolean {
  const inside = (p: { readonly x: number; readonly y: number }): boolean => insideWindow(window, [p.x, p.y]);
  const moveWhole = (): boolean => {
    transformEntity(entity, translation(by[0], by[1]));
    return true;
  };
  if (entity instanceof Line) {
    const start = inside(entity.startPoint);
    const end = inside(entity.endPoint);
    if (start) entity.startPoint = shifted(entity.startPoint, by);
    if (end) entity.endPoint = shifted(entity.endPoint, by);
    return start || end;
  }
  if (entity instanceof Arc) {
    const polyline = entityPolyline(entity);
    if (polyline === null) return false;
    const segments = segmentsOf(polyline.vertices, false);
    const a = segments[0].a;
    const b = segments[segments.length - 1].b;
    const movesA = insideWindow(window, a);
    const movesB = insideWindow(window, b);
    if (movesA && movesB) return moveWhole();
    if (!movesA && !movesB) return false;
    const sweep = segments.reduce((sum, s) => sum + (arcOf(s)?.sweep ?? 0), 0);
    const a2: Vec2 = movesA ? [a[0] + by[0], a[1] + by[1]] : a;
    const b2: Vec2 = movesB ? [b[0] + by[0], b[1] + by[1]] : b;
    if (distance(a2, b2) <= TOLERANCE) return false;
    const [result] = polylineEntities(entity, [polylineOf([{ a: a2, b: b2, bulge: Math.tan(sweep / 4) }], false)]);
    if (!(result instanceof Arc)) return false;
    entity.center = result.center;
    entity.radius = result.radius;
    entity.startAngle = result.startAngle;
    entity.endAngle = result.endAngle;
    return true;
  }
  if (entity instanceof LwPolyline) {
    const moves = entity.vertices.map((v) => insideWindow(window, worldOf(v.location.x, v.location.y, entity.normal)));
    if (!moves.some(Boolean)) return false;
    if (moves.every(Boolean)) return moveWhole();
    const flip = entity.normal.z < 0 ? -1 : 1;
    entity.vertices.forEach((v, i) => {
      if (moves[i]) v.location = new XY(v.location.x + flip * by[0], v.location.y + by[1]);
    });
    return true;
  }
  if (entity instanceof Polyline3D) {
    const moves = entity.vertices.filter((v) => insideWindow(window, [v.location.x, v.location.y]));
    for (const v of moves) v.location = shifted(v.location, by);
    return moves.length > 0;
  }
  if (entity instanceof Polyline2D) {
    const moves = entity.vertices.map((v) => insideWindow(window, worldOf(v.location.x, v.location.y, entity.normal)));
    if (!moves.some(Boolean)) return false;
    if (moves.every(Boolean)) return moveWhole();
    const flip = entity.normal.z < 0 ? -1 : 1;
    entity.vertices.forEach((v, i) => {
      if (moves[i]) v.location = new XYZ(v.location.x + flip * by[0], v.location.y + by[1], v.location.z);
    });
    return true;
  }
  // Annotation PRD D6: a dimension, a LEADER or a MULTILEADER stretches by its defining points; a dimension's picture is built again after.
  if (isAnnotation(entity)) return stretchAnnotation(entity, inside, by);
  const anchor = anchorOf(entity);
  if (anchor === null) return false;
  const normal = (entity as unknown as { normal?: XYZ }).normal ?? new XYZ(0, 0, 1);
  return insideWindow(window, worldOf(anchor.x, anchor.y, normal)) ? moveWhole() : false;
}

function stretch(entities: readonly Entity[], window: readonly Vec2[], by: Vec2): KernelOutcome {
  const outcome = none();
  if (window.length < 3) return saying('stretchWindow');
  for (const entity of entities) {
    try {
      if (stretchEntity(entity, window, by)) outcome.replaced.push({ original: entity, pieces: [entity] });
    } catch (error) {
      if (!(error instanceof TransformRefused)) throw error;
      outcome.refused.push(error.typeName);
    }
  }
  if (outcome.replaced.length === 0 && outcome.refused.length === 0) outcome.said.push('stretchNothing');
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// LENGTHEN

function lengthen(entity: Entity, op: Extract<MoreOp, { op: 'lengthen' }>): KernelOutcome {
  const outcome = none();
  const polyline = entity === undefined ? null : entityPolyline(entity);
  if (polyline === null || entity instanceof Circle && !(entity instanceof Arc)) {
    if (entity !== undefined) outcome.refused.push(entity.objectName());
    return outcome;
  }
  if (polyline.closed) return saying('lengthenClosed');
  const first = polyline.vertices[0];
  const last = polyline.vertices[polyline.vertices.length - 1];
  const atStart = distance(op.pick, [first[0], first[1]]) < distance(op.pick, [last[0], last[1]]);
  const working = atStart ? reversePolyline(polyline) : polyline;
  const segments = segmentsOf(working.vertices, false).filter((s) => segmentLength(s) > TOLERANCE);
  const end = segments[segments.length - 1];
  const total = segments.reduce((sum, s) => sum + segmentLength(s), 0);
  const endLength = segmentLength(end);
  const arc = arcOf(end);

  // The length the whole will have, from the mode; Dynamic names the new end instead.
  const target =
    op.mode === 'delta' ? total + op.value : op.mode === 'percent' ? (total * op.value) / 100 : op.mode === 'total' ? op.value : null;
  let replacement: Segment[];
  if (arc === null) {
    const direction = normalize(sub(end.b, end.a));
    const length = op.mode === 'dynamic' && op.to !== null ? dot(sub(op.to, end.a), direction) : endLength + (target as number) - total;
    if (!(length > TOLERANCE)) return saying('lengthenNothing');
    replacement = [{ a: end.a, b: [end.a[0] + direction[0] * length, end.a[1] + direction[1] * length], bulge: 0 }];
  } else {
    const sign = Math.sign(arc.sweep);
    let sweep: number;
    if (op.mode === 'dynamic' && op.to !== null) {
      const heading = Math.atan2(op.to[1] - arc.center[1], op.to[0] - arc.center[0]);
      sweep = sign > 0 ? normalizeAngle(heading - arc.startAngle) : -normalizeAngle(arc.startAngle - heading);
    } else if (op.angle && op.mode === 'delta') sweep = sign * (Math.abs(arc.sweep) + op.value);
    else if (op.angle && op.mode === 'total') sweep = sign * op.value;
    else sweep = (sign * (endLength + (target as number) - total)) / arc.radius;
    if (!(Math.abs(sweep) > 1e-9) || Math.abs(sweep) >= TAU - 1e-6) return saying('lengthenNothing');
    replacement =
      Math.abs(sweep) > Math.PI
        ? [arcSegment(arc.center, arc.radius, arc.startAngle, sweep / 2), arcSegment(arc.center, arc.radius, arc.startAngle + sweep / 2, sweep / 2)]
        : [arcSegment(arc.center, arc.radius, arc.startAngle, sweep)];
  }
  const lengthened = polylineOf([...segments.slice(0, -1), ...replacement], false);
  const pieces = polylineEntities(entity, [atStart ? reversePolyline(lengthened) : lengthened]);
  return { ...outcome, replaced: [{ original: entity, pieces }] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Pythagoras' EXTEND, TRIM and CONNECT (styles PRD D44), on lines and arcs

/** The line or arc an entity is; the type name of any other goes to `outcome.refused`. */
function openCurveOfEntity(entity: Entity, outcome: KernelOutcome): ReturnType<typeof openCurveOf> {
  const polyline = entityPolyline(entity);
  const curve = polyline === null ? null : openCurveOf(polyline);
  if (curve === null) outcome.refused.push(entity.objectName());
  return curve;
}

function reach(entities: readonly Entity[], { mode, boundary, pick, onto }: Extract<MoreOp, { op: 'reach' }>): KernelOutcome {
  const outcome = none();
  const other = onto === undefined ? undefined : entities.find((entity) => entity.handle.toString(16).toUpperCase() === onto);
  for (const entity of entities) {
    if (entity === other) continue;
    const curve = openCurveOfEntity(entity, outcome);
    const reached = curve === null ? null : reachCurve(curve, boundary, mode);
    if (curve === null || reached === null) continue;
    // The end that moved takes the boundary's height (D2); the one that stayed keeps its own, and so does a line that is cut.
    const [start, end] = endPoints(reached);
    const moved = distance(start, endPoints(curve)[0]) > TOLERANCE ? start : end;
    const height = mode === 'trim' || other === undefined ? null : heightAt(other, moved, pick ?? moved);
    const pieces = polylineEntities(entity, [curvePolyline(reached)], heightsWith(heightsOf(entity), moved, height));
    if (missesHeight(pieces, moved, height) && !outcome.said.includes('heightFlat')) outcome.said.push('heightFlat');
    outcome.replaced.push({ original: entity, pieces });
  }
  if (outcome.replaced.length === 0 && outcome.refused.length === 0) outcome.said.push('reachNothing');
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// REVERSE

/** The direction of an entity, reversed in place; false for a type that has none. */
export function reverseEntity(entity: Entity): boolean {
  if (entity instanceof Line) {
    [entity.startPoint, entity.endPoint] = [entity.endPoint, entity.startPoint];
    return true;
  }
  if (entity instanceof Arc) {
    // An ARC runs counter-clockwise in its OCS. The opposite normal mirrors that OCS, which turns the arc round with its
    // look unchanged: the centre's x and every angle (φ → π − φ) go to the mirror, and the ends swap.
    const { startAngle, endAngle } = entity;
    entity.normal = new XYZ(entity.normal.x, entity.normal.y, -entity.normal.z);
    entity.center = new XYZ(-entity.center.x, entity.center.y, entity.center.z);
    entity.startAngle = normalizeAngle(Math.PI - endAngle);
    entity.endAngle = normalizeAngle(Math.PI - startAngle);
    return true;
  }
  if (entity instanceof LwPolyline || entity instanceof Polyline2D) {
    const vertices = entity.vertices as { bulge: number; startWidth: number; endWidth: number }[];
    const n = vertices.length;
    const closed = entity instanceof LwPolyline ? entity.isClosed : entity.isClosed();
    // A closed polygon keeps its first vertex; an open one runs back to front. Each segment turns round with its bulge.
    const order = closed ? [0, ...Array.from({ length: n - 1 }, (_, k) => n - 1 - k)] : Array.from({ length: n }, (_, k) => n - 1 - k);
    const old = vertices.map((v) => ({ bulge: v.bulge, startWidth: v.startWidth, endWidth: v.endWidth }));
    const reordered = order.map((i) => vertices[i]);
    reordered.forEach((vertex, p) => {
      const next = order[(p + 1) % n];
      const hasSegment = closed || p < n - 1;
      // The segment from this vertex to the next is the old segment from `next` to this vertex, turned round.
      vertex.bulge = hasSegment ? 0 - old[next].bulge : 0;
      vertex.startWidth = hasSegment ? old[next].endWidth : 0;
      vertex.endWidth = hasSegment ? old[next].startWidth : 0;
    });
    (entity.vertices as unknown[]).splice(0, n, ...reordered);
    return true;
  }
  if (entity instanceof Polyline3D) {
    // Its pieces are straight, so only the corners' order turns; a closed one keeps its first.
    const [first, ...rest] = entity.vertices;
    entity.vertices = entity.isClosed() ? [first, ...rest.reverse()] : [...entity.vertices].reverse();
    return true;
  }
  if (entity instanceof Spline) {
    entity.controlPoints.reverse();
    entity.fitPoints.reverse();
    entity.weights.reverse();
    if (entity.knots.length > 0) {
      const sum = entity.knots[0] + entity.knots[entity.knots.length - 1];
      entity.knots = entity.knots.map((k) => sum - k).reverse();
    }
    [entity.startTangent, entity.endTangent] = [new XYZ(-entity.endTangent.x, -entity.endTangent.y, -entity.endTangent.z), new XYZ(-entity.startTangent.x, -entity.startTangent.y, -entity.startTangent.z)];
    return true;
  }
  return false;
}

function reverse(entities: readonly Entity[]): KernelOutcome {
  const outcome = none();
  for (const entity of entities) {
    if (reverseEntity(entity)) outcome.replaced.push({ original: entity, pieces: [entity] });
    else outcome.refused.push(entity.objectName());
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// EXTRUDE

/** Gives each entity that is flat, or a straight line, a thickness. A thickness goes along the normal, so what is turned down gets a negative one. */
function extrude(entities: readonly Entity[], height: number): KernelOutcome {
  const outcome = none();
  for (const entity of entities) {
    if (entity instanceof Line || entity instanceof Circle || entity instanceof LwPolyline || entity instanceof Polyline2D || entity instanceof Solid) {
      entity.thickness = entity.normal.z < 0 ? 0 - height : height;
      outcome.replaced.push({ original: entity, pieces: [entity] });
    } else outcome.refused.push(entity.objectName());
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// DIVIDE and MEASURE

function pointEntity(entity: Entity, at: Vec2): Point {
  const point = like(new Point(), entity);
  point.location = new XYZ(at[0], at[1], heightsOf(entity)(at));
  point.thickness = thicknessOf(entity);
  return point;
}

function divide(entity: Entity, parts: number): KernelOutcome {
  const outcome = none();
  const polyline = entity === undefined ? null : entityPolyline(entity);
  if (polyline === null) {
    if (entity !== undefined) outcome.refused.push(entity.objectName());
    return outcome;
  }
  const along = measured(polyline);
  if (along.segments.length === 0 || !(parts >= 2)) return saying('divideNothing');
  // A closed curve has `parts` points (the first at its start); an open one has one fewer than its parts.
  const count = polyline.closed ? parts : parts - 1;
  for (let i = polyline.closed ? 0 : 1; i < (polyline.closed ? count : parts); i++) {
    outcome.added.push(pointEntity(entity, alongPolyline(along, (i * along.total) / parts).point));
  }
  return outcome;
}

function measure(entity: Entity, length: number, pick: Vec2): KernelOutcome {
  const outcome = none();
  const polyline = entity === undefined ? null : entityPolyline(entity);
  if (polyline === null) {
    if (entity !== undefined) outcome.refused.push(entity.objectName());
    return outcome;
  }
  if (!(length > TOLERANCE)) return saying('notPositive');
  const first = polyline.vertices[0];
  const last = polyline.vertices[polyline.vertices.length - 1];
  // From the end nearest the pick; a closed curve starts where it starts.
  const from = !polyline.closed && distance(pick, [last[0], last[1]]) < distance(pick, [first[0], first[1]]) ? reversePolyline(polyline) : polyline;
  const along = measured(from);
  if (along.segments.length === 0) return saying('measureNothing');
  for (let s = length; s < along.total - TOLERANCE; s += length) outcome.added.push(pointEntity(entity, alongPolyline(along, s).point));
  if (outcome.added.length === 0) return saying('measureNothing');
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------------------
// OVERKILL

/** The general properties OVERKILL compares, by the name `Ignore` gives them. */
const PROPERTIES: Record<string, (e: Entity) => unknown> = {
  color: (e) => e.color,
  layer: (e) => e.layer?.name ?? '',
  linetype: (e) => e.lineType?.name ?? '',
  linetypescale: (e) => e.lineTypeScale,
  lineweight: (e) => e.lineWeight,
  thickness: (e) => thicknessOf(e),
  transparency: (e) => e.transparency,
};

const sameProperties = (a: Entity, b: Entity, ignore: ReadonlySet<string>): boolean =>
  Object.entries(PROPERTIES).every(([name, read]) => ignore.has(name) || JSON.stringify(read(a)) === JSON.stringify(read(b)));

const near = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) <= tolerance;
const nearPoint = (a: Vec2, b: Vec2, tolerance: number): boolean => distance(a, b) <= tolerance;
/** One place in space. What lies at the same X and Y at another height is no duplicate: two survey points on top of each other, say. */
const samePlace = (a: XYZ, b: XYZ, tolerance: number): boolean => nearPoint([a.x, a.y], [b.x, b.y], tolerance) && near(a.z, b.z, tolerance);

/** The two ends of a line as plan points. */
const endsOf = (line: Line): [Vec2, Vec2] => [[line.startPoint.x, line.startPoint.y], [line.endPoint.x, line.endPoint.y]];

/** Whether two entities are the same drawing: one type, geometry within `tolerance` (a line or polyline may run the other way). */
function duplicates(a: Entity, b: Entity, tolerance: number): boolean {
  if (a.constructor !== b.constructor) return false;
  if (a instanceof Line && b instanceof Line) {
    const same = (p: XYZ, q: XYZ): boolean => samePlace(p, q, tolerance);
    return (same(a.startPoint, b.startPoint) && same(a.endPoint, b.endPoint)) || (same(a.startPoint, b.endPoint) && same(a.endPoint, b.startPoint));
  }
  if (a instanceof Arc && b instanceof Arc) {
    return samePlace(a.center, b.center, tolerance) && near(a.radius, b.radius, tolerance) && near(a.startAngle, b.startAngle, 1e-9) && near(a.endAngle, b.endAngle, 1e-9) && a.normal.z === b.normal.z;
  }
  if (a instanceof Circle && b instanceof Circle) {
    return samePlace(a.center, b.center, tolerance) && near(a.radius, b.radius, tolerance) && a.normal.z === b.normal.z;
  }
  if (a instanceof Point && b instanceof Point) return samePlace(a.location, b.location, tolerance);
  if (a instanceof TextEntity && b instanceof TextEntity) {
    return a.value === b.value && samePlace(a.insertPoint, b.insertPoint, tolerance) && near(a.rotation, b.rotation, 1e-9) && near(a.height, b.height, tolerance);
  }
  if (a instanceof Polyline3D && b instanceof Polyline3D) {
    const [va, vb] = [a.vertices, b.vertices];
    if (a.flags !== b.flags || va.length !== vb.length) return false;
    const same = (other: readonly { location: XYZ }[]): boolean => va.every((v, i) => samePlace(v.location, other[i].location, tolerance));
    return same(vb) || (!a.isClosed() && same([...vb].reverse()));
  }
  if ((a instanceof LwPolyline && b instanceof LwPolyline) || (a instanceof Polyline2D && b instanceof Polyline2D)) {
    const pa = entityPolyline(a);
    const pb = entityPolyline(b);
    if (pa === null || pb === null || pa.closed !== pb.closed || pa.vertices.length !== pb.vertices.length) return false;
    if (!near(heightsOf(a)([0, 0]), heightsOf(b)([0, 0]), tolerance)) return false;
    const same = (x: Polyline, y: Polyline): boolean => x.vertices.every(([px, py, pbulge], i) => nearPoint([px, py], [y.vertices[i][0], y.vertices[i][1]], tolerance) && near(pbulge, y.vertices[i][2], 1e-9));
    return same(pa, pb) || (!pa.closed && same(pa, reversePolyline(pb)));
  }
  return false;
}

/** A line's extent along its direction, for merging: null for a line that is not collinear with `carrier`, in height too. */
function alongCarrier(line: Line, carrier: Line, tolerance: number): [number, number] | null {
  const [o, e] = endsOf(carrier);
  const u = normalize(sub(e, o));
  const [p, q] = endsOf(line);
  const off = (r: Vec2): number => Math.abs(u[0] * (r[1] - o[1]) - u[1] * (r[0] - o[0]));
  if (off(p) > tolerance || off(q) > tolerance) return null;
  const height = heightsOf(carrier);
  if (!near(height(p), line.startPoint.z, tolerance) || !near(height(q), line.endPoint.z, tolerance)) return null;
  const s = dot(sub(p, o), u);
  const t = dot(sub(q, o), u);
  return [Math.min(s, t), Math.max(s, t)];
}

/** Arc angles as a counter-clockwise range from `start`, sweep in [0, 2π). */
const sweepOf = (arc: Arc): number => normalizeAngle(arc.endAngle - arc.startAngle) || TAU;

/**
 * OVERKILL: within the entities, an entity that duplicates an earlier one (the same type, geometry within `tolerance`, the
 * same general properties unless `ignore` names them) is deleted, and lines that overlap or touch along one line, and arcs
 * of one circle that do, become one. The first of a group keeps its handle. Says how many it deleted and merged, as
 * `overkill:<deleted>:<merged>`.
 */
function overkill(entities: readonly Entity[], tolerance: number, ignore: readonly string[]): KernelOutcome {
  const outcome = none();
  const skip = new Set(ignore.map((name) => name.toLowerCase()));
  const gone = new Set<Entity>();
  let deleted = 0;
  let merged = 0;

  const earlier: Entity[] = [];
  for (const entity of entities) {
    if (earlier.some((e) => sameProperties(e, entity, skip) && duplicates(e, entity, tolerance))) {
      gone.add(entity);
      deleted++;
    } else earlier.push(entity);
  }

  // Lines along one line, and arcs of one circle: ranges that overlap or touch are one.
  const survivors = earlier.filter((e) => !gone.has(e));
  const lines = survivors.filter((e): e is Line => e instanceof Line);
  const arcs = survivors.filter((e): e is Arc => e instanceof Arc);
  const absorbed = new Set<Entity>();
  for (const carrier of lines) {
    if (absorbed.has(carrier)) continue;
    const [o, e] = endsOf(carrier);
    if (distance(o, e) <= tolerance) continue;
    const u = normalize(sub(e, o));
    const group = lines.filter((l) => !absorbed.has(l) && sameProperties(carrier, l, skip) && alongCarrier(l, carrier, tolerance) !== null);
    const ranges = group.map((l) => ({ line: l, range: alongCarrier(l, carrier, tolerance) as [number, number] })).sort((x, y) => x.range[0] - y.range[0]);
    let run: typeof ranges = [];
    const close = (): void => {
      if (run.length > 1) {
        const hi = Math.max(...run.map((r) => r.range[1]));
        const lo = run[0].range[0];
        const keeper = run[0].line;
        const height = heightsOf(...run.map((r) => r.line));
        const from: Vec2 = [o[0] + u[0] * lo, o[1] + u[1] * lo];
        const to: Vec2 = [o[0] + u[0] * hi, o[1] + u[1] * hi];
        const [low, high] = [height(from), height(to)];
        keeper.startPoint = new XYZ(from[0], from[1], low);
        keeper.endPoint = new XYZ(to[0], to[1], high);
        for (const r of run.slice(1)) {
          gone.add(r.line);
          absorbed.add(r.line);
          merged++;
        }
        outcome.replaced.push({ original: keeper, pieces: [keeper] });
      }
      run.forEach((r) => absorbed.add(r.line));
      run = [];
    };
    let reach = -Infinity;
    for (const item of ranges) {
      if (run.length > 0 && item.range[0] > reach + tolerance) close();
      run.push(item);
      reach = run.length === 1 ? item.range[1] : Math.max(reach, item.range[1]);
    }
    close();
  }
  for (const carrier of arcs) {
    if (absorbed.has(carrier)) continue;
    const group = arcs.filter(
      (a) =>
        !absorbed.has(a) &&
        sameProperties(carrier, a, skip) &&
        samePlace(a.center, carrier.center, tolerance) &&
        near(a.radius, carrier.radius, tolerance) &&
        a.normal.z === carrier.normal.z,
    );
    // Angles measured from the first arc's start, so a range never straddles the seam.
    const ranges = group.map((a) => ({ arc: a, from: normalizeAngle(a.startAngle - carrier.startAngle), sweep: sweepOf(a) })).sort((x, y) => x.from - y.from);
    const angleTolerance = tolerance / carrier.radius;
    let run: typeof ranges = [];
    let reach = -Infinity;
    const close = (): void => {
      if (run.length > 1 && reach - run[0].from < TAU - angleTolerance) {
        const keeper = run[0].arc;
        keeper.startAngle = normalizeAngle(carrier.startAngle + run[0].from);
        keeper.endAngle = normalizeAngle(carrier.startAngle + reach);
        for (const r of run.slice(1)) {
          gone.add(r.arc);
          merged++;
        }
        outcome.replaced.push({ original: keeper, pieces: [keeper] });
      }
      run.forEach((r) => absorbed.add(r.arc));
      run = [];
    };
    for (const item of ranges) {
      if (run.length > 0 && item.from > reach + angleTolerance) close();
      reach = run.length === 0 ? item.from + item.sweep : Math.max(reach, item.from + item.sweep);
      run.push(item);
    }
    close();
  }

  for (const entity of gone) outcome.replaced.push({ original: entity, pieces: [] });
  if (deleted + merged === 0) return saying('overkillNothing');
  outcome.said.push(`overkill:${deleted}:${merged}`);
  return outcome;
}
