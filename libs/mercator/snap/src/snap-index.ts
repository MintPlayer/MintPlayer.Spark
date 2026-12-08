import Flatbush from 'flatbush';
import {
  angleOf,
  angleOnArc,
  circleIntersections,
  closestOnSegment,
  distance,
  GEOMETRY_TOLERANCE,
  lineCircleIntersections,
  polar,
  projectOnLine,
  segmentIntersection,
  sub,
  type Vec2,
} from '@mintplayer/mercator-core';
import type { Entity } from '@mintplayer/mercator-cad';
import { arcMiddle, type Box, type EntityGeometry, type Primitive } from './primitives';

export type SnapKind =
  | 'endpoint'
  | 'midpoint'
  | 'center'
  | 'quadrant'
  | 'node'
  | 'insertion'
  | 'intersection'
  | 'perpendicular'
  | 'tangent'
  | 'nearest'
  // Tracked, not found in the index: along an acquired end's extension, or parallel to an acquired line (§5.39).
  | 'extension'
  | 'parallel'
  // A one-off only (point-on-shape PRD D16): `/n` typed, the hovered shape's points at each nth of its length.
  | 'division';

/** The kinds the index finds; `extension` and `parallel` come from `tracking.ts`. */
export const ALL_SNAPS: ReadonlySet<SnapKind> = new Set<SnapKind>([
  'endpoint', 'midpoint', 'center', 'quadrant', 'node', 'insertion', 'intersection', 'perpendicular', 'tangent', 'nearest',
]);

export interface SnapOptions {
  /** The running object snaps; all of them when absent. */
  kinds?: ReadonlySet<SnapKind>;
  /** The previous point of the command, which perpendicular and tangent snaps are measured from. */
  from?: Vec2;
  /**
   * Whether a circle's or an arc's centre is offered from its curve, as AutoCAD does (PRD §5.24); true when absent. False
   * while "Confirm a point on a shape" is on (point-on-shape PRD D22): the curve gives its distances, and the centre
   * snaps only near the centre itself.
   */
  centerFromCurve?: boolean;
}

export interface SnapResult {
  kind: SnapKind;
  point: Vec2;
  /** The entity, or for an intersection both entities. */
  ids: string[];
  /** How far the cursor is from the snap, in drawing units. */
  distance: number;
  /**
   * The curve the snap lies on (an intersection's first one); none for a snap on a point (node, insertion, a tracked
   * point). A station is built on it, so one query gives the snap and its shape (point-on-shape PRD S2).
   */
  on?: SnapOn;
}

/** The curve a snap lies on: its entity and the primitive. */
export interface SnapOn {
  id: string;
  primitive: Extract<Primitive, { k: 'segment' | 'arc' }>;
}

/**
 * The static index stores boxes as Float32 to halve its memory; at Lambert magnitudes (x up to 300 km) a Float32
 * rounds by up to 1.6 cm, so every query box grows by this much to keep the rounding from losing a candidate.
 */
const FLOAT32_SLACK = 0.05;
/**
 * How many index items within the aperture a snap query takes, nearest box first; then `snapAmong` ranks them by their
 * geometry, and intersects the nearest pairwise. A box is a poor rank: around a survey point, 59 of 65 boxes held the
 * cursor (long lines, big polylines), and a cap of 48 by box left out the line ending there (§5.24, Defects).
 */
export const MAX_CANDIDATES = 256;
const MAX_INTERSECTING = 16;
/** A centre snap is offered from the curve, as in AutoCAD, but ranks behind a real point at the same distance. */
const CENTER_PENALTY = 0.5;

/** An index item near the cursor: its entity's id and its primitives. */
export interface SnapCandidate {
  item: { id: string; primitives: Primitive[] };
}

type Candidate = SnapCandidate;

/**
 * Object snaps and picking over a whole drawing (D18, S2). A static Flatbush index holds the drawing as it was opened;
 * an overlay holds what was edited since, until `compact()` folds it in (when idle). Geometry is read from the entities
 * on each query (through `geometry`, the drawing code's), so the index itself holds only boxes and item numbers.
 */
export class SnapIndex {
  private ids: string[] = [];
  private entities: Entity[] = [];
  private itemEntity = new Int32Array(0);
  private itemSub = new Int32Array(0);
  /** Each item's exact (Float64) box, four per item, for the order against the overlay. */
  private itemBoxes = new Float64Array(0);
  private tree: Flatbush | null = null;
  /** Entities of the static index that were edited or deleted since it was built. */
  private readonly stale = new Set<string>();
  /** Edited and new entities, with their item boxes. */
  private readonly overlay = new Map<string, { entity: Entity; items: { sub: number; box: Box }[] }>();

  constructor(
    private readonly geometry: EntityGeometry,
    entities: Iterable<readonly [string, Entity]> = [],
  ) {
    this.build(entities);
  }

  /** How many edits wait in the overlay; `compact()` when idle once this grows. */
  get overlaySize(): number {
    return this.overlay.size + this.stale.size;
  }

  upsert(id: string, entity: Entity): void {
    this.stale.add(id);
    this.geometry.forget(entity);
    this.overlay.set(id, { entity, items: this.geometry.items(entity) });
  }

  delete(id: string): void {
    this.stale.add(id);
    this.overlay.delete(id);
  }

  /** Folds the overlay into a new static index. */
  compact(): void {
    if (this.stale.size === 0 && this.overlay.size === 0) return;
    const current: [string, Entity][] = [];
    for (let i = 0; i < this.ids.length; i++) if (!this.stale.has(this.ids[i])) current.push([this.ids[i], this.entities[i]]);
    for (const [id, { entity }] of this.overlay) current.push([id, entity]);
    this.stale.clear();
    this.overlay.clear();
    this.build(current);
  }

  /**
   * The best object snap within `radius` of the cursor: the closest point snap, else the nearest point on an entity.
   * The radius is in drawing units: the caller converts its pixel tolerance (Iconic D18) at the current zoom.
   */
  snap(cursor: Vec2, radius: number, options: SnapOptions = {}): SnapResult | null {
    return snapAmong(cursor, radius, options, this.near(cursor, radius));
  }
  /** The entity closest to the cursor within `tolerance`, for selection. */
  pick(cursor: Vec2, tolerance: number): string | null {
    let bestId: string | null = null;
    let bestDistance = tolerance;
    for (const { item } of this.near(cursor, tolerance)) {
      for (const p of item.primitives) {
        const d = p.k === 'point'
          ? distance(cursor, p.p)
          : p.k === 'segment'
            ? distance(cursor, closestOnSegment(cursor, p.a, p.b))
            : angleOnArc(angleOf(sub(cursor, p.c)), p.start, p.end) || p.full
              ? Math.abs(distance(cursor, p.c) - p.r)
              : Math.min(distance(cursor, polar(p.c, p.start, p.r)), distance(cursor, polar(p.c, p.end, p.r)));
        if (d <= bestDistance) {
          bestDistance = d;
          bestId = item.id;
        }
      }
    }
    return bestId;
  }

  private build(entities: Iterable<readonly [string, Entity]>): void {
    const ids: string[] = [];
    const list: Entity[] = [];
    const itemEntity: number[] = [];
    const itemSub: number[] = [];
    const boxes: number[] = [];
    for (const [id, entity] of entities) {
      const index = ids.length;
      ids.push(id);
      list.push(entity);
      for (const { sub, box } of this.geometry.items(entity)) {
        itemEntity.push(index);
        itemSub.push(sub);
        boxes.push(box[0], box[1], box[2], box[3]);
      }
    }
    this.ids = ids;
    this.entities = list;
    this.itemEntity = Int32Array.from(itemEntity);
    this.itemSub = Int32Array.from(itemSub);
    this.itemBoxes = Float64Array.from(boxes);
    if (itemEntity.length === 0) {
      this.tree = null;
      return;
    }
    const tree = new Flatbush(itemEntity.length, 16, Float32Array);
    for (let i = 0; i < boxes.length; i += 4) tree.add(boxes[i], boxes[i + 1], boxes[i + 2], boxes[i + 3]);
    tree.finish();
    this.tree = tree;
  }

  /** The index items within `radius` of the cursor, nearest box first, at most MAX_CANDIDATES. */
  private near(cursor: Vec2, radius: number): Candidate[] {
    const found: { box: number; item: Candidate['item'] }[] = [];
    if (this.tree) {
      const keep = this.stale.size === 0 ? undefined : (i: number) => !this.stale.has(this.ids[this.itemEntity[i]]);
      // Flatbush measures box distance from a point; the Float32 boxes are padded by the slack.
      for (const i of this.tree.neighbors(cursor[0], cursor[1], MAX_CANDIDATES, radius + FLOAT32_SLACK, keep)) {
        const entity = this.entities[this.itemEntity[i]];
        const b = this.itemBoxes.subarray(i * 4, i * 4 + 4);
        const box: Box = [b[0], b[1], b[2], b[3]];
        found.push({ box: boxDistance(cursor, box), item: { id: this.ids[this.itemEntity[i]], primitives: this.geometry.primitives(entity, this.itemSub[i]) } });
      }
    }
    for (const [id, { entity, items: list }] of this.overlay) {
      for (const { sub, box } of list) {
        const d = boxDistance(cursor, box);
        if (d <= radius) found.push({ box: d, item: { id, primitives: this.geometry.primitives(entity, sub) } });
      }
    }
    found.sort((a, b) => a.box - b.box);
    return found.slice(0, MAX_CANDIDATES);
  }
}

/**
 * The best object snap within `radius` of the cursor among index items: the closest point snap, else the nearest point
 * on an entity. The items rank by how near their geometry comes, not their boxes; those that come no nearer than
 * `radius` offer nothing. The ranking of every index (D18): the whole drawing's (`SnapIndex`) and the viewer's cells'
 * (`snapCells`, §5.24).
 */
export function snapAmong(cursor: Vec2, radius: number, options: SnapOptions, near: readonly SnapCandidate[]): SnapResult | null {
  const candidates = near
    .map((candidate) => ({ item: candidate.item, reach: reach(cursor, candidate.item.primitives) }))
    .filter((candidate) => candidate.reach <= radius)
    .sort((a, b) => a.reach - b.reach);
  const kinds = options.kinds ?? ALL_SNAPS;
  let best: SnapResult | null = null;
  let bestScore = Infinity;
  let nearest: SnapResult | null = null;
  const offer = (kind: SnapKind, point: Vec2, ids: string[], curve?: SnapOn['primitive'], penalty = 0, measured?: number) => {
    if (!kinds.has(kind)) return;
    const d = measured ?? distance(cursor, point);
    if (d > radius) return;
    if (kind === 'nearest') {
      if (!nearest || d < nearest.distance) nearest = curve === undefined ? { kind, point, ids, distance: d } : { kind, point, ids, distance: d, on: { id: ids[0], primitive: curve } };
      return;
    }
    if (d + penalty < bestScore) {
      bestScore = d + penalty;
      best = curve === undefined ? { kind, point, ids, distance: distance(cursor, point) } : { kind, point, ids, distance: distance(cursor, point), on: { id: ids[0], primitive: curve } };
    }
  };

  for (const { item } of candidates) {
    const ids = [item.id];
    for (const p of item.primitives) {
      if (p.k === 'point') {
        offer(p.kind, p.p, ids);
        continue;
      }
      if (p.k === 'segment') {
        // A chord's ends and middle are not the curve's.
        if (!p.chord) {
          offer('endpoint', p.a, ids, p);
          offer('endpoint', p.b, ids, p);
          offer('midpoint', [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2], ids, p);
        }
        offer('nearest', closestOnSegment(cursor, p.a, p.b), ids, p);
        if (options.from) {
          const foot = projectOnLine(options.from, p.a, p.b);
          if (distance(closestOnSegment(foot, p.a, p.b), foot) < 1e-9) offer('perpendicular', foot, ids, p);
        }
        continue;
      }
      // An arc or a circle.
      const toCurve = Math.abs(distance(cursor, p.c) - p.r);
      const onArc = (angle: number) => p.full || angleOnArc(angle, p.start, p.end);
      if (!p.full) {
        offer('endpoint', polar(p.c, p.start, p.r), ids, p);
        offer('endpoint', polar(p.c, p.end, p.r), ids, p);
        offer('midpoint', polar(p.c, arcMiddle(p.start, p.end), p.r), ids, p);
      }
      // D22: with the centre not offered from the curve, it is offered near the centre alone, on any arc's side.
      if (options.centerFromCurve === false) offer('center', p.c, ids, p, CENTER_PENALTY * radius);
      if (onArc(angleOf(sub(cursor, p.c)))) {
        if (options.centerFromCurve !== false) offer('center', p.c, ids, p, CENTER_PENALTY * radius, Math.min(toCurve, distance(cursor, p.c)));
        offer('nearest', polar(p.c, angleOf(sub(cursor, p.c)), p.r), ids, p);
      }
      for (let q = 0; q < 4; q++) if (onArc((q * Math.PI) / 2)) offer('quadrant', polar(p.c, (q * Math.PI) / 2, p.r), ids, p);
      if (options.from) {
        const toFrom = sub(options.from, p.c);
        const d = Math.hypot(toFrom[0], toFrom[1]);
        const a = angleOf(toFrom);
        for (const angle of [a, a + Math.PI]) if (onArc(angle)) offer('perpendicular', polar(p.c, angle, p.r), ids, p);
        if (d > p.r) {
          const beta = Math.acos(p.r / d);
          for (const angle of [a + beta, a - beta]) if (onArc(angle)) offer('tangent', polar(p.c, angle, p.r), ids, p);
        }
      }
    }
  }

  if (kinds.has('intersection')) {
    const near = candidates.slice(0, MAX_INTERSECTING);
    for (let i = 0; i < near.length; i++) {
      for (let j = i; j < near.length; j++) {
        const a = near[i].item;
        const b = near[j].item;
        for (let s = 0; s < a.primitives.length; s++) {
          // Within one item, only different primitives: consecutive segments meet at their shared vertex, which is an
          // endpoint already.
          for (let t = i === j ? s + 2 : 0; t < b.primitives.length; t++) {
            {
              const first = a.primitives[s];
              for (const point of intersect(first, b.primitives[t])) {
                // A curve drawn as chords (an ellipse, a spline) meets itself where its chain closes, and where one run of
                // 32 primitives hands over to the next (two items of one entity): no crossing there (point-on-shape PRD S2).
                if (a.id === b.id && chordsShare(first, b.primitives[t], point)) continue;
                offer('intersection', point, i === j ? [a.id] : [a.id, b.id], first.k === 'point' ? undefined : first);
              }
            }
          }
        }
      }
    }
  }

  return best ?? nearest;
}

/** Whether `point` is an end both chords share: two chords of one curve meeting at a vertex of its chain. */
function chordsShare(p: Primitive, q: Primitive, point: Vec2): boolean {
  if (p.k !== 'segment' || q.k !== 'segment' || p.chord !== true || q.chord !== true) return false;
  const at = (end: Vec2) => distance(end, point) <= GEOMETRY_TOLERANCE;
  return (at(p.a) || at(p.b)) && (at(q.a) || at(q.b));
}

/** A curve picked under the cursor (PRD §5.35): a segment, or an arc or circle, of an entity. */
export interface ObjectPick {
  id: string;
  primitive: Extract<Primitive, { k: 'segment' | 'arc' }>;
  /** The point of the curve nearest the cursor. */
  point: Vec2;
  /** How far the cursor is from it, in drawing units. */
  distance: number;
}

/**
 * The curve nearest the cursor within `radius` among index items, for a command's object prompt: a segment (a chord
 * of an ellipse or a spline included) or an arc. Points and centres are no curves, so they pick nothing.
 */
export function pickAmong(cursor: Vec2, radius: number, near: readonly SnapCandidate[]): ObjectPick | null {
  let best: ObjectPick | null = null;
  for (const { item } of near) {
    for (const p of item.primitives) {
      if (p.k === 'point') continue;
      let point: Vec2;
      if (p.k === 'segment') point = closestOnSegment(cursor, p.a, p.b);
      else {
        const angle = angleOf(sub(cursor, p.c));
        if (p.full || angleOnArc(angle, p.start, p.end)) point = polar(p.c, angle, p.r);
        else {
          const start = polar(p.c, p.start, p.r);
          const end = polar(p.c, p.end, p.r);
          point = distance(cursor, start) <= distance(cursor, end) ? start : end;
        }
      }
      const d = distance(cursor, point);
      if (d <= radius && (best === null || d < best.distance)) best = { id: item.id, primitive: p, point, distance: d };
    }
  }
  return best;
}

/**
 * How near an item's geometry comes to the cursor: its points, its segments, its curves, and a curve's centre (which
 * snaps too). Every snap an item offers lies on its geometry or at a centre, so an item no nearer than the aperture
 * offers none.
 */
function reach(cursor: Vec2, primitives: readonly Primitive[]): number {
  let best = Infinity;
  for (const p of primitives) {
    let d: number;
    if (p.k === 'point') d = distance(cursor, p.p);
    else if (p.k === 'segment') d = distance(cursor, closestOnSegment(cursor, p.a, p.b));
    else {
      const toCentre = distance(cursor, p.c);
      const onCurve =
        p.full || angleOnArc(angleOf(sub(cursor, p.c)), p.start, p.end)
          ? Math.abs(toCentre - p.r)
          : Math.min(distance(cursor, polar(p.c, p.start, p.r)), distance(cursor, polar(p.c, p.end, p.r)));
      d = Math.min(onCurve, toCentre);
    }
    if (d < best) best = d;
  }
  return best;
}

/** How far the cursor is from a box: 0 inside it. */
export function boxDistance(cursor: Vec2, box: readonly [number, number, number, number]): number {
  return Math.hypot(Math.max(box[0] - cursor[0], 0, cursor[0] - box[2]), Math.max(box[1] - cursor[1], 0, cursor[1] - box[3]));
}

/** Where two primitives cross. */
export function intersect(p: Primitive, q: Primitive): Vec2[] {
  if (p.k === 'point' || q.k === 'point') return [];
  if (p.k === 'segment' && q.k === 'segment') {
    const x = segmentIntersection(p.a, p.b, q.a, q.b);
    return x ? [x] : [];
  }
  if (p.k === 'segment' && q.k === 'arc') return segmentArc(p, q);
  if (p.k === 'arc' && q.k === 'segment') return segmentArc(q, p);
  if (p.k === 'arc' && q.k === 'arc') {
    return circleIntersections(p.c, p.r, q.c, q.r).filter(
      (x) => (p.full || angleOnArc(angleOf(sub(x, p.c)), p.start, p.end)) && (q.full || angleOnArc(angleOf(sub(x, q.c)), q.start, q.end)),
    );
  }
  return [];
}

function segmentArc(s: Extract<Primitive, { k: 'segment' }>, a: Extract<Primitive, { k: 'arc' }>): Vec2[] {
  return lineCircleIntersections(s.a, s.b, a.c, a.r).filter(
    (x) => distance(closestOnSegment(x, s.a, s.b), x) < 1e-9 && (a.full || angleOnArc(angleOf(sub(x, a.c)), a.start, a.end)),
  );
}
