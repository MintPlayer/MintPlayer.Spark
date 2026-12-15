import {
  followShapes,
  OsnapType,
  rebuildDimension,
  referencesFromPicks,
  slotFields,
  type AnnotContext,
  type AnnotEntity,
  type Association,
  type BuildResult,
  type DimensionData,
  type DimStyle,
  type Pick,
  type ShapeLookup,
} from '@mintplayer/mercator-annotate';
import type { PointSnap } from './command-session';
import type { SnapKind } from './snap-index';

// A dimension follows its shapes (annotation PRD D6). A picked snap point becomes a reference; after a change of a shape the
// dimensions that refer to it are built again, in the same undo step. How the worker finds them when the drawing is only
// partly in memory is `cellsToLoad` below: the references of every cell are summarised in memory (a set of shape ids per cell,
// small), the changed shape ids are tested against the summaries, and only the cells that hold a match are loaded.

/** The object snap type a snap kind is stored as (DIMASSOC group 72). An unlisted kind is stored as `None`: no reference. */
export function osnapOfSnap(kind: SnapKind): number {
  switch (kind) {
    case 'endpoint':
      return OsnapType.Endpoint;
    case 'midpoint':
      return OsnapType.Midpoint;
    case 'center':
      return OsnapType.Center;
    case 'quadrant':
      return OsnapType.Quadrant;
    case 'node':
      return OsnapType.Node;
    case 'insertion':
      return OsnapType.Insertion;
    case 'intersection':
      return OsnapType.Intersection;
    case 'perpendicular':
      return OsnapType.Perpendicular;
    case 'tangent':
      return OsnapType.Tangent;
    case 'nearest':
      return OsnapType.Nearest;
    default:
      return OsnapType.None;
  }
}

/** A point of a command's prompt: where it is and what it snapped to (null for a typed one or a spot on no shape). */
export interface PickedPoint {
  readonly point: readonly [number, number];
  readonly snap: PointSnap | null;
  readonly z?: number;
}

/**
 * The references of the points a command asked for, in the order of the dimension's slots (`slotFields`). A point with no snap,
 * or one that snapped to a point on no shape, leaves its slot empty, and the dimension then does not follow that point: AutoCAD
 * writes the same. The pick of a shape's second part (an intersection) is the other shape the snap names as `id`'s partner.
 */
export function associationOfPoints(points: readonly PickedPoint[], lookup: ShapeLookup, partner: (snap: PointSnap) => string | undefined = () => undefined): Association | null {
  const picks: Pick[] = [];
  let any = false;
  for (const pick of points) {
    const snap = pick.snap;
    const osnap = snap === null ? OsnapType.None : osnapOfSnap(snap.kind);
    if (snap === null || snap.id === null || osnap === OsnapType.None) {
      picks.push({ point: [pick.point[0], pick.point[1], pick.z ?? 0], osnap: OsnapType.None, shape: '' });
      continue;
    }
    any = true;
    const other = osnap === OsnapType.Intersection ? partner(snap) : undefined;
    picks.push({ point: [snap.point[0], snap.point[1], pick.z ?? 0], osnap, shape: snap.id, ...(other === undefined ? {} : { shape2: other }) });
  }
  if (!any) return null;
  const made = referencesFromPicks(picks, lookup);
  // A slot without a shape stays empty.
  return { ...made, refs: made.refs.map((ref, i) => (picks[i]?.shape === '' ? null : ref)) };
}

/** The ids of every shape an association names (a second shape of an intersection too). */
export function referencedShapes(association: Association): string[] {
  const ids = new Set<string>();
  for (const ref of association.refs) {
    if (ref === null) continue;
    if (ref.shape !== '') ids.add(ref.shape);
    if (ref.shape2 !== undefined && ref.shape2 !== '') ids.add(ref.shape2);
  }
  return [...ids];
}

/** Which dimensions follow which shapes, over the dimensions in memory. The worker keeps one per cell, as the cell loads. */
export class ReferenceIndex {
  private readonly byShape = new Map<string, Set<string>>();
  private readonly byDimension = new Map<string, readonly string[]>();

  /** Notes (or replaces) what a dimension follows. An empty association removes it. */
  set(dimension: string, association: Association | null): void {
    this.remove(dimension);
    if (association === null) return;
    const ids = referencedShapes(association);
    if (ids.length === 0) return;
    this.byDimension.set(dimension, ids);
    for (const id of ids) {
      let set = this.byShape.get(id);
      if (set === undefined) this.byShape.set(id, (set = new Set()));
      set.add(dimension);
    }
  }

  remove(dimension: string): void {
    for (const id of this.byDimension.get(dimension) ?? []) {
      const set = this.byShape.get(id);
      set?.delete(dimension);
      if (set?.size === 0) this.byShape.delete(id);
    }
    this.byDimension.delete(dimension);
  }

  /** The dimensions that follow any of the shapes. */
  dependents(shapes: Iterable<string>): string[] {
    const out = new Set<string>();
    for (const id of shapes) for (const handle of this.byShape.get(id) ?? []) out.add(handle);
    return [...out];
  }

  /** The shape ids anything follows: the summary a cell keeps in memory (`CellReferences`). */
  shapes(): ReadonlySet<string> {
    return new Set(this.byShape.keys());
  }
}

/** What one cell follows, kept in memory for every cell whether or not it is loaded. */
export interface CellReferences {
  readonly cell: number;
  readonly shapes: ReadonlySet<string>;
}

/** The cells to load so their dimensions can follow the changed shapes: the ones whose summary names a changed shape. */
export function cellsToLoad(summaries: readonly CellReferences[], changed: Iterable<string>): number[] {
  const ids = [...changed];
  return summaries.filter((s) => ids.some((id) => s.shapes.has(id))).map((s) => s.cell);
}

/** One dimension of the drawing that follows shapes, as the worker reads it. */
export interface FollowInput {
  readonly handle: string;
  readonly dimension: DimensionData;
  readonly association: Association;
  /** The block it has now (kept as is until the dimension changes: D28). */
  readonly stored?: readonly AnnotEntity[];
}

/** What follows from a changed shape, for one dimension. */
export interface FollowPlan {
  readonly handle: string;
  /** The dimension with its points moved. */
  readonly dimension: DimensionData;
  /** The block to write, and what to store with it (`rebuildDimension`). */
  readonly block: BuildResult;
  readonly overrides: Partial<DimStyle>;
  readonly overrideRecords: ReturnType<typeof rebuildDimension>['overrideRecords'];
  /** Whether the new block differs from the old one for a reason other than the move: Mercator then says so once for the drawing (D28). */
  readonly looksDifferent: boolean;
  /** The references that could not be found (the shape is gone or changed kind): those slots are let go. */
  readonly broken: readonly number[];
  /** Every reference is lost: the dimension is written as a plain one (AutoCAD's disassociated). */
  readonly dissociate: boolean;
  /** The references with the points as they are now. */
  readonly association: Association;
}

/**
 * The plan after a change of shapes: each dimension that follows one of `changed` has its points found again and its block built
 * again from its old one, in one go. A dimension none of whose points moved is left out. The worker applies all plans and the
 * change of the shapes as ONE command, so one undo takes it all back (D6).
 */
export function planFollow(inputs: readonly FollowInput[], changed: ReadonlySet<string>, lookup: ShapeLookup, context: AnnotContext): FollowPlan[] {
  const plans: FollowPlan[] = [];
  for (const input of inputs) {
    if (!referencedShapes(input.association).some((id) => changed.has(id))) continue;
    const followed = followShapes(input.dimension, input.association, lookup);
    const used = input.association.refs.filter((ref) => ref !== null).length;
    const dissociate = used > 0 && followed.broken.length === used;
    if (!followed.moved.some(Boolean) && followed.broken.length === 0) continue;
    const next = { ...followed.dimension, measurement: 0 };
    const rebuilt = rebuildDimension(next, input.stored, context, input.dimension);
    const refs = input.association.refs.map((ref, i) => (followed.broken.includes(i) ? null : ref === null ? null : { ...ref, point: followed.dimension[slotFields(input.dimension.kind)[i]] }));
    plans.push({
      handle: input.handle,
      dimension: { ...followed.dimension, measurement: rebuilt.result.measurement },
      block: rebuilt.result,
      overrides: rebuilt.overrides,
      overrideRecords: rebuilt.overrideRecords,
      looksDifferent: rebuilt.looksDifferent,
      broken: followed.broken,
      dissociate,
      association: { ...input.association, refs },
    });
  }
  return plans;
}
