import Flatbush from 'flatbush';
import { arcSegment, ccwSweep, distance, sub, type Segment, type Vec2 } from '@mintplayer/mercator-core';
import { isSurveyPoint, surveyPointOf, type Entity } from '@mintplayer/mercator-cad';
import type { LayerStateMode, LayerState } from '@mintplayer/mercator-render';
import type { Box, EntityGeometry, Primitive } from './primitives';
import { Loop } from './lasso';
import { boxInside, crossesRect, distanceTo, pickEntityAmong, type PickCandidate, type SelectedEntity } from './selection';
import { MAX_CANDIDATES, pickAmong, snapAmong, type ObjectPick, type SnapCandidate, type SnapOptions, type SnapResult } from './snap-index';

/**
 * The viewer's object snaps (PRD §5.24, D18 as revised by D33): one index per loaded cell. The worker draws a cell's
 * entities into snap primitives and packs them in doubles, each with its layers; the page indexes each cell's pack and
 * pools the cells near the cursor into the one ranking (`snapAmong`).
 */

/** A cell's snaps as the worker sends them: transferable arrays, the primitives in doubles (D10). */
export interface PackedSnaps {
  /** The entities' ids (handles), by their number. */
  ids: string[];
  /** Each index item's entity, by its number in `ids`. */
  itemEntity: Int32Array;
  /** Each index item's box: four doubles. */
  boxes: Float64Array;
  /** Where each item's primitives start in `data`, and where the last ends. */
  starts: Int32Array;
  /** The primitives: a tag, the own and top-level layers (-1 for none), then the numbers. */
  data: Float64Array;
  /**
   * The frames of the placed symbols (D20): per item that holds some, its number, how many, and six numbers each (a
   * corner of the symbol's drawn box, then its two edges). Absent when the cell has none.
   */
  frames?: Float64Array;
  /** The survey points of the cell: each one's entity (its number in `ids`), number and code (D28). */
  points: { entity: number; number: string; code: string }[];
}

// The tags: a point is its kind's index in POINT_KINDS (0 to 2); then a segment, a chord, an arc and a circle.
// Bits above the kind say what the primitive belongs to (D20): geometry along a line style's path, a plane's edge.
const ALONG_BIT = 8;
const FILL_BIT = 16;
const KIND_MASK = 7;
// A primitive with a height (D28) has this bit, and its heights after its other numbers: one for a point or an arc, two
// for a segment (NaN for an end with none). A drawing without heights packs to the bytes it did before.
const Z_BIT = 32;

/** The doubles a record holds after its three header numbers. */
const lengthOf = (tag: number, raw: number): number => (tag <= ENDPOINT ? 2 : tag === SEGMENT || tag === CHORD || tag === ELLIPSE ? 4 : 5) + ((raw & Z_BIT) === 0 ? 0 : tag === SEGMENT || tag === CHORD || tag === ELLIPSE ? 2 : 1);

/** A height as the place a height is asked for finds it. */
export interface PlaceHeight {
  readonly height: number;
  readonly id: string;
  readonly number?: string;
  readonly code?: string;
}
const ENDPOINT = 2;
const SEGMENT = 3;
const CHORD = 4;
const ARC = 5;
const CIRCLE = 6;
// A chord of an ELLIPSE entity (point-on-shape PRD D7): a chord, which a station follows as one chain.
const ELLIPSE = 7;
const POINT_KINDS = ['node', 'insertion', 'endpoint'] as const;

/** Whether a primitive on these layers is hidden: by the layers' index in the drawing. */
export interface LayerFilter {
  (layer: number, top: number): boolean;
  /**
   * The layers that a snap takes only where nothing else is: the points of a point cloud, which lie so close together that one is always
   * nearer than the corner drawn between them (docs/mercator_3d_views_PRD.md D45). None when absent.
   */
  readonly behind?: (layer: number) => boolean;
}

/**
 * What a layer's state is asked for (styles PRD D43): `draw` is everything but Hidden layers (what the GPU shows); `snap`
 * is Edit and Snap layers, and what extend and trim take as boundaries; `pick` is Edit layers only, for picking,
 * selecting and every modify command.
 */
export type LayerPurpose = 'draw' | 'snap' | 'pick';

const ALLOWED: Readonly<Record<LayerPurpose, readonly LayerStateMode[]>> = {
  draw: ['edit', 'snap', 'frozen'],
  snap: ['edit', 'snap'],
  pick: ['edit'],
};

/**
 * The session's layer state as a filter for one purpose: hides what the state does not allow it. A primitive's own
 * layer and its top-level layer (the INSERT's, §5.21) must both allow it.
 */
export function layerFilter(states: readonly LayerState[], purpose: LayerPurpose): LayerFilter {
  const allowed = ALLOWED[purpose];
  const barred = (state: LayerState | undefined): boolean => state !== undefined && !allowed.includes(state.mode);
  const filter = (layer: number, top: number): boolean => barred(states[layer]) || barred(states[top]);
  return states.some((state) => state.under === true) ? Object.assign(filter, { behind: (layer: number) => states[layer]?.under === true }) : filter;
}

/** Packs the snaps of a cell's entities, drawn by `geometry` (whose `layers` should be `'all'`). */
export function packSnaps(geometry: EntityGeometry, entities: Iterable<readonly [string, Entity]>): PackedSnaps {
  const ids: string[] = [];
  const itemEntity: number[] = [];
  const boxes: number[] = [];
  const starts: number[] = [];
  const data: number[] = [];
  const frames: number[] = [];
  const points: PackedSnaps['points'] = [];
  for (const [id, entity] of entities) {
    const items = geometry.items(entity);
    if (items.length === 0) continue;
    const index = ids.length;
    ids.push(id);
    if (isSurveyPoint(entity)) {
      const { number, code } = surveyPointOf(entity);
      points.push({ entity: index, number, code });
    }
    for (const { sub, box, frames: own } of items) {
      if (own !== undefined) frames.push(itemEntity.length, own.length / 6, ...own);
      itemEntity.push(index);
      boxes.push(box[0], box[1], box[2], box[3]);
      starts.push(data.length);
      for (const p of geometry.primitives(entity, sub)) {
        const layers = [p.layer ?? -1, p.top ?? -1];
        const role = (p.along === true ? ALONG_BIT : 0) | (p.fill === true ? FILL_BIT : 0) | (p.z === undefined ? 0 : Z_BIT);
        if (p.k === 'point') {
          data.push(POINT_KINDS.indexOf(p.kind) | role, ...layers, p.p[0], p.p[1]);
          if (p.z !== undefined) data.push(p.z);
        } else if (p.k === 'segment') {
          data.push((p.chord ? (p.ellipse ? ELLIPSE : CHORD) : SEGMENT) | role, ...layers, p.a[0], p.a[1], p.b[0], p.b[1]);
          if (p.z !== undefined) data.push(p.z[0] ?? NaN, p.z[1] ?? NaN);
        } else {
          data.push((p.full ? CIRCLE : ARC) | role, ...layers, p.c[0], p.c[1], p.r, p.start, p.end);
          if (p.z !== undefined) data.push(p.z);
        }
      }
    }
  }
  starts.push(data.length);
  const packed: PackedSnaps = {
    ids,
    itemEntity: Int32Array.from(itemEntity),
    boxes: Float64Array.from(boxes),
    starts: Int32Array.from(starts),
    data: Float64Array.from(data),
    points,
  };
  if (frames.length > 0) packed.frames = Float64Array.from(frames);
  return packed;
}

/** Which of a selection's items `eachPrimitiveOf` gives, and how (styles PRD S7). */
export interface PrimitiveWalk {
  /** Only the items whose box reaches into this window of the drawing. */
  window?: Box;
  /**
   * An item smaller than this in both directions is not given as its primitives: `small` gets the centre of its box, if
   * a layer `hidden` leaves shown holds any of it. Zoomed out, such a shape is a pixel or two on screen.
   */
  under?: number;
  small?: (x: number, y: number) => void;
}

/** A cell's snaps on the page: its pack, indexed by a Flatbush of its items' boxes in doubles. */
export class CellSnaps {
  private readonly tree: Flatbush | null;
  // Where each item's frames start in `packed.frames`, by the item's number.
  private readonly frameAt = new Map<number, number>();

  constructor(readonly packed: PackedSnaps) {
    const count = packed.itemEntity.length;
    const frames = packed.frames;
    if (frames !== undefined) {
      for (let at = 0; at < frames.length; at += 2 + frames[at + 1] * 6) this.frameAt.set(frames[at], at + 2);
    }
    if (count === 0) {
      this.tree = null;
      return;
    }
    const tree = new Flatbush(count, 16, Float64Array);
    const b = packed.boxes;
    for (let i = 0; i < count; i++) tree.add(b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]);
    tree.finish();
    this.tree = tree;
  }

  /** What it holds, in bytes: the pack, its index, and the ids at two bytes a character. */
  get bytes(): number {
    const { itemEntity, boxes, starts, data, ids } = this.packed;
    const idBytes = ids.reduce((sum, id) => sum + id.length * 2, 0);
    return itemEntity.byteLength + boxes.byteLength + starts.byteLength + data.byteLength + idBytes + (this.tree?.data.byteLength ?? 0);
  }

  /** The items within `radius` of the cursor, nearest box first, with what `hidden` hides left out. */
  near(cursor: Vec2, radius: number, hidden?: LayerFilter): (SnapCandidate & PickCandidate & { box: number })[] {
    if (this.tree === null) return [];
    const { ids, itemEntity, boxes, starts, data, frames } = this.packed;
    const found: (SnapCandidate & PickCandidate & { box: number })[] = [];
    // What is hidden takes no place among the nearest.
    const shown = hidden === undefined ? undefined : (i: number): boolean => anyShown(data, starts[i], starts[i + 1], hidden);
    for (const i of this.tree.neighbors(cursor[0], cursor[1], MAX_CANDIDATES, radius, shown)) {
      const primitives = decode(data, starts[i], starts[i + 1], hidden);
      if (primitives.length === 0) continue;
      const box = Math.hypot(
        Math.max(boxes[i * 4] - cursor[0], 0, cursor[0] - boxes[i * 4 + 2]),
        Math.max(boxes[i * 4 + 1] - cursor[1], 0, cursor[1] - boxes[i * 4 + 3]),
      );
      const candidate: SnapCandidate & PickCandidate & { box: number } = { box, item: { id: ids[itemEntity[i]], primitives } };
      if (box === 0) {
        // Only a click inside the box can pick by it (D20): the box's size ranks it, the symbol's own frames shape it.
        candidate.area = (boxes[i * 4 + 2] - boxes[i * 4]) * (boxes[i * 4 + 3] - boxes[i * 4 + 1]);
        const at = this.frameAt.get(i);
        if (at !== undefined && frames !== undefined) candidate.frames = frames.subarray(at, at + frames[at - 1] * 6);
      }
      found.push(candidate);
    }
    return found;
  }

  /**
   * The entities a window selects (§5.37): by window, those whose items all lie inside it; by crossing, those with a
   * primitive that touches it. What `hidden` hides is not there to select.
   */
  select(window: Box, crossing: boolean, hidden?: LayerFilter): string[] {
    if (this.tree === null) return [];
    const { ids, itemEntity, boxes, starts, data } = this.packed;
    const found = new Set<number>();
    const inside = new Map<number, number>();
    for (const i of this.tree.search(window[0], window[1], window[2], window[3])) {
      const entity = itemEntity[i];
      if (crossing && found.has(entity)) continue;
      const primitives = decode(data, starts[i], starts[i + 1], hidden);
      if (primitives.length === 0) continue;
      const within = boxInside(boxes, window, i * 4);
      if (crossing) {
        // A symbol's drawn box is part of it: a crossing that reaches the box selects it (D20).
        if (within || this.frameAt.has(i) || primitives.some((p) => crossesRect(p, window))) found.add(entity);
      } else if (within) {
        inside.set(entity, (inside.get(entity) ?? 0) + 1);
      }
    }
    if (!crossing) {
      const counts = this.itemCounts();
      for (const [entity, count] of inside) if (count === counts[entity]) found.add(entity);
    }
    return [...found].map((entity) => ids[entity]);
  }

  /**
   * The entities a freehand loop selects (docs/mercator_lasso_select_PRD.md, D14, D15), as `select` does a rectangle:
   * the tree is searched by the loop's box; an item whose box lies inside the loop is taken, one apart from it is not,
   * and one that straddles an edge is decided per primitive. By window, an entity needs all its items held; by
   * crossing, one item with a primitive inside the loop or crossing an edge.
   */
  selectPolygon(loop: Loop, crossing: boolean, hidden?: LayerFilter): string[] {
    if (this.tree === null || !loop.closed) return [];
    const { ids, itemEntity, boxes, starts, data } = this.packed;
    const found = new Set<number>();
    const inside = new Map<number, number>();
    for (const i of this.tree.search(loop.box[0], loop.box[1], loop.box[2], loop.box[3])) {
      const entity = itemEntity[i];
      if (crossing && found.has(entity)) continue;
      const state = loop.boxState(boxes, i * 4);
      if (state === 'out') continue;
      const primitives = decode(data, starts[i], starts[i + 1], hidden);
      if (primitives.length === 0) continue;
      if (crossing) {
        if (state === 'in' || primitives.some((p) => loop.touches(p))) found.add(entity);
      } else if (state === 'in' || primitives.every((p) => loop.holds(p))) {
        inside.set(entity, (inside.get(entity) ?? 0) + 1);
      }
    }
    if (!crossing) {
      const counts = this.itemCounts();
      for (const [entity, count] of inside) if (count === counts[entity]) found.add(entity);
    }
    return [...found].map((entity) => ids[entity]);
  }

  /**
   * The primitives of the items whose box meets `window` and passes `accept` (a ring's test, which leaves out the boxes
   * inside it), the entity `except` and what `hidden` hides left out: what crosses a circle or an ellipse (point-on-shape
   * PRD D7). The boxes are tested before anything is decoded.
   */
  within(window: Box, accept: (box: Box) => boolean, except: string, hidden?: LayerFilter): Primitive[] {
    if (this.tree === null) return [];
    const { ids, itemEntity, boxes, starts, data } = this.packed;
    const found: Primitive[] = [];
    for (const i of this.tree.search(window[0], window[1], window[2], window[3])) {
      if (ids[itemEntity[i]] === except) continue;
      if (!accept([boxes[i * 4], boxes[i * 4 + 1], boxes[i * 4 + 2], boxes[i * 4 + 3]])) continue;
      for (const p of decode(data, starts[i], starts[i + 1], hidden)) found.push(p);
    }
    return found;
  }

  /** The survey points' number and code, by their entity's number. */
  private numbers: Map<number, { number: string; code: string }> | null = null;

  /**
   * The heights the cell has within `tolerance` of `at` (D28), each with the group it ranks in: 0 a survey point or a
   * POINT, 1 an end of a line or a corner, 2 along a piece between two heights, 3 the rest. `skip` leaves out entities
   * that another layer holds. Every item whose box is that near counts, with no limit.
   */
  heightCandidates(at: Vec2, tolerance: number, hidden?: LayerFilter, skip?: (id: string) => boolean): { group: number; place: PlaceHeight }[] {
    const found: { group: number; place: PlaceHeight }[] = [];
    if (this.tree === null) return found;
    const { ids, itemEntity, starts, data, points } = this.packed;
    this.numbers ??= new Map(points.map((p) => [p.entity, { number: p.number, code: p.code }]));
    for (const i of this.tree.search(at[0] - tolerance, at[1] - tolerance, at[0] + tolerance, at[1] + tolerance)) {
      const entity = itemEntity[i];
      const id = ids[entity];
      if (skip?.(id) === true) continue;
      const survey = this.numbers.get(entity);
      const add = (group: number, height: number | null): void => {
        if (height === null || Number.isNaN(height)) return;
        found.push({ group, place: survey === undefined ? { height, id } : { height, id, number: survey.number, code: survey.code } });
      };
      for (const p of decode(data, starts[i], starts[i + 1], hidden)) {
        if (p.z === undefined || distanceTo(at, p) > tolerance) continue;
        if (p.k === 'point') add(p.kind === 'node' ? 0 : 3, p.z);
        else if (p.k === 'arc') add(3, p.z);
        else if (p.chord === true) add(3, p.z[0] ?? p.z[1]);
        else {
          const [za, zb] = p.z;
          if (distance(at, p.a) <= tolerance) add(1, za);
          if (distance(at, p.b) <= tolerance) add(1, zb);
          // Between two heights the piece's line gives one at every place along it.
          if (za !== null && zb !== null) {
            const d = sub(p.b, p.a);
            const square = d[0] * d[0] + d[1] * d[1];
            const t = square > 0 ? Math.min(1, Math.max(0, ((at[0] - p.a[0]) * d[0] + (at[1] - p.a[1]) * d[1]) / square)) : 0;
            add(2, za + (zb - za) * t);
          }
        }
      }
    }
    return found;
  }

  /** The different heights at a place, as `SnapCellSet.heightsAt` gives them, from this cell alone. */
  heightsAt(at: Vec2, tolerance: number, hidden?: LayerFilter): PlaceHeight[] {
    return distinctHeights(this.heightCandidates(at, tolerance, hidden), tolerance);
  }

  /** Whether the cell holds an entity with snaps, by its handle. */
  holds(handle: string): boolean {
    this.held ??= new Set(this.packed.ids);
    return this.held.has(handle);
  }

  private held: Set<string> | null = null;

  /** The primitives of these entities: what draws a selection highlighted. */
  primitivesOf(handles: ReadonlySet<string>, hidden?: LayerFilter): Primitive[] {
    const primitives: Primitive[] = [];
    this.eachPrimitiveOf(handles, hidden, {}, (p) => primitives.push(p));
    return primitives;
  }

  /** Each primitive of these entities, item by item, none of them kept (styles PRD S7); `walk` says which items. */
  eachPrimitiveOf(handles: ReadonlySet<string>, hidden: LayerFilter | undefined, walk: PrimitiveWalk, visit: (primitive: Primitive) => void): void {
    const { ids, itemEntity, starts, data, boxes } = this.packed;
    const { window, under = 0, small } = walk;
    for (let i = 0; i < itemEntity.length; i++) {
      if (!handles.has(ids[itemEntity[i]])) continue;
      const b = i * 4;
      if (window !== undefined && (boxes[b] > window[2] || boxes[b + 1] > window[3] || boxes[b + 2] < window[0] || boxes[b + 3] < window[1])) continue;
      if (small !== undefined && boxes[b + 2] - boxes[b] < under && boxes[b + 3] - boxes[b + 1] < under) {
        // Nothing decoded: decoding was nine tenths of drawing an imported survey's selection (S7).
        if (anyShown(data, starts[i], starts[i + 1], hidden)) small((boxes[b] + boxes[b + 2]) / 2, (boxes[b + 1] + boxes[b + 3]) / 2);
        continue;
      }
      for (const p of decode(data, starts[i], starts[i + 1], hidden)) visit(p);
    }
  }

  /** The box of an entity's items together; null when this cell holds none of it. */
  boxOf(handle: string): Box | null {
    const { itemEntity, boxes } = this.packed;
    const number = this.packed.ids.indexOf(handle);
    if (number < 0) return null;
    let box: Box | null = null;
    for (let i = 0; i < itemEntity.length; i++) {
      if (itemEntity[i] !== number) continue;
      const b = boxes.subarray(i * 4, i * 4 + 4);
      box = box === null ? [b[0], b[1], b[2], b[3]] : [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
    }
    return box;
  }

  /**
   * The curves of the entities whose items meet `window`, as kernel segments (§5.37, M5c): what TRIM and EXTEND cut and
   * extend to. The entity `except` and what `hidden` hides are left out.
   */
  segmentsIn(window: Box, except: string, hidden?: LayerFilter): Segment[] {
    if (this.tree === null) return [];
    const { ids, itemEntity, starts, data } = this.packed;
    const segments: Segment[] = [];
    for (const i of this.tree.search(window[0], window[1], window[2], window[3])) {
      if (ids[itemEntity[i]] === except) continue;
      for (const p of decode(data, starts[i], starts[i + 1], hidden)) segments.push(...primitiveSegments(p));
    }
    return segments;
  }

  private counts: Int32Array | null = null;

  /** Each entity's items, by its number. */
  private itemCounts(): Int32Array {
    if (this.counts === null) {
      this.counts = new Int32Array(this.packed.ids.length);
      for (const entity of this.packed.itemEntity) this.counts[entity]++;
    }
    return this.counts;
  }
}

/**
 * The page's cells' snaps while a measuring tool is armed (§5.24), by the cell's number in the worker's list: which to
 * ask for, the snaps that came, and the snap among the cells a frame draws as vectors.
 *
 * It holds each layout's edit layer too (PRD §5.33, D18's dynamic overlay): the entities the session's commands made,
 * which snap everywhere, where a raster shows too, since no raster holds them yet.
 */
export class SnapCellSet {
  private readonly cells = new Map<number, CellSnaps>();
  private readonly asked = new Set<number>();
  private readonly edits = new Map<string, CellSnaps>();
  private changes = 0;

  /**
   * Moves with each change of the snaps it holds, and only then: what the page draws from them (a selection's outlines,
   * styles PRD S7) is kept while it stays.
   */
  get revision(): number {
    return this.changes;
  }

  /** The cells of `drawn` it neither holds nor has asked for, now asked for. */
  ask(drawn: Iterable<number>): number[] {
    const wanted: number[] = [];
    for (const cell of drawn) {
      if (this.cells.has(cell) || this.asked.has(cell)) continue;
      this.asked.add(cell);
      wanted.push(cell);
    }
    return wanted;
  }

  add(cell: number, packed: PackedSnaps): void {
    this.asked.delete(cell);
    this.cells.set(cell, new CellSnaps(packed));
    this.changes++;
  }

  /** Whether it holds a cell's snaps. */
  has(cell: number): boolean {
    return this.cells.has(cell);
  }

  /** A request failed: what had not come is asked for again. */
  failed(): void {
    this.asked.clear();
  }

  /** Keeps the snaps of the cells the view still holds, and lets go of the others. */
  retain(held: (cell: number) => boolean): void {
    for (const cell of [...this.cells.keys()]) {
      if (held(cell)) continue;
      this.cells.delete(cell);
      this.changes++;
    }
  }

  /**
   * The cells' snaps go. The edit layers stay: the worker sends them on each edit, not when asked.
   */
  clear(): void {
    this.cells.clear();
    this.asked.clear();
    this.changes++;
  }

  /** A layout's edit layer (its block record's handle), in place of the one before; null when it has none. */
  setEdits(owner: string, packed: PackedSnaps | null): void {
    if (packed === null) this.edits.delete(owner);
    else this.edits.set(owner, new CellSnaps(packed));
    this.changes++;
  }

  /** What it holds, in bytes. */
  get bytes(): number {
    let bytes = 0;
    for (const cell of this.cells.values()) bytes += cell.bytes;
    for (const edits of this.edits.values()) bytes += edits.bytes;
    return bytes;
  }

  /**
   * The best snap among the cells of `drawn` it holds, and the edit layer of `edits` (a layout's block record): where
   * the view shows rasters, only the edit layer snaps (D18).
   */
  snap(cursor: Vec2, radius: number, options: SnapOptions, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): SnapResult | null {
    return snapCells(this.among(drawn, edits), cursor, radius, options, hidden);
  }

  /**
   * Every different height at a place (D28), among the same cells and edit layer as `snap`: two heights within `tolerance`
   * are one. Survey points and POINTs come first, then ends of lines and corners, then a height along a piece between two
   * heights, then the rest; a height that more than one shape has keeps the first, so a survey point's number and code
   * win. An entity the edit layer holds counts from there, not from its cell.
   */
  heightsAt(at: Vec2, tolerance: number, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): PlaceHeight[] {
    const cells = this.numbered(drawn, edits);
    const layer = cells.find(([number]) => number === null)?.[1];
    const skip = layer === undefined ? undefined : (id: string) => layer.holds(id);
    const found: { group: number; place: PlaceHeight }[] = [];
    for (const [number, cell] of cells) found.push(...cell.heightCandidates(at, tolerance, hidden, number === null ? undefined : skip));
    return distinctHeights(found, tolerance);
  }

  /** The curve under the cursor for a command's object prompt (PRD §5.35), among the same cells and edit layer. */
  pickObject(cursor: Vec2, radius: number, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): ObjectPick | null {
    return pickAmong(cursor, radius, nearIn(this.among(drawn, edits), cursor, radius, hidden));
  }

  /**
   * The entity under the cursor for a selection (§5.37), among the same cells and edit layer: its handle, and the
   * cell its snaps came from (null for the edit layer's), where the worker finds its records. Without `inside`, a plane
   * is picked by its edge only (leftovers PRD D41).
   */
  pickEntity(cursor: Vec2, radius: number, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string, inside = true): SelectedEntity | null {
    const near: PickCandidate[] = [];
    const cellOf = new Map<string, number | null>();
    for (const [number, cell] of this.numbered(drawn, edits)) {
      for (const candidate of cell.near(cursor, radius, hidden)) {
        near.push(candidate);
        if (!cellOf.has(candidate.item.id)) cellOf.set(candidate.item.id, number);
      }
    }
    const handle = pickEntityAmong(cursor, radius, near, inside);
    return handle === null ? null : { handle, cell: cellOf.get(handle) ?? null };
  }

  /**
   * The primitives of the other entities near a circle or an ellipse (point-on-shape PRD D7), among the same cells and edit
   * layer: those of the items whose box meets `window` and passes `accept`. `hidden` is the snap filter, so what cannot be
   * snapped is no crossing.
   */
  primitivesIn(window: Box, accept: (box: Box) => boolean, except: string, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): Primitive[] {
    const found: Primitive[] = [];
    for (const cell of this.among(drawn, edits)) for (const p of cell.within(window, accept, except, hidden)) found.push(p);
    return found;
  }

  /** The entities a window selects (§5.37), by window or crossing, among the same cells and edit layer. */
  select(window: Box, crossing: boolean, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): SelectedEntity[] {
    const selected = new Map<string, number | null>();
    for (const [number, cell] of this.numbered(drawn, edits)) {
      for (const handle of cell.select(window, crossing, hidden)) if (!selected.has(handle)) selected.set(handle, number);
    }
    return [...selected].map(([handle, cell]) => ({ handle, cell }));
  }

  /** The entities a freehand loop selects (D14, D15), by window or crossing, among the same cells and edit layer. */
  selectPolygon(loop: readonly Vec2[], crossing: boolean, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): SelectedEntity[] {
    const prepared = new Loop(loop);
    const selected = new Map<string, number | null>();
    for (const [number, cell] of this.numbered(drawn, edits)) {
      for (const handle of cell.selectPolygon(prepared, crossing, hidden)) if (!selected.has(handle)) selected.set(handle, number);
    }
    return [...selected].map(([handle, cell]) => ({ handle, cell }));
  }

  /** The cell an entity's snaps are in, by its number (null for the edit layer's); undefined when no cell holds it. */
  cellOf(handle: string, drawn: Iterable<number>, edits?: string): number | null | undefined {
    for (const [number, cell] of this.numbered(drawn, edits)) if (cell.boxOf(handle) !== null) return number;
    return undefined;
  }

  /**
   * The curves of every entity near an entity, as kernel segments (§5.37, M5c): those whose items meet the box of the
   * entity's own, the entity itself left out. They are what TRIM cuts at and EXTEND reaches (AutoCAD's Quick mode).
   */
  edgesNear(handle: string, drawn: Iterable<number>, hidden?: LayerFilter, edits?: string): Segment[] {
    const cells = this.numbered(drawn, edits);
    let window: Box | null = null;
    for (const [, cell] of cells) {
      const box = cell.boxOf(handle);
      if (box === null) continue;
      window = window === null ? box : [Math.min(window[0], box[0]), Math.min(window[1], box[1]), Math.max(window[2], box[2]), Math.max(window[3], box[3])];
    }
    if (window === null) return [];
    const segments: Segment[] = [];
    for (const [, cell] of cells) segments.push(...cell.segmentsIn(window, handle, hidden));
    return segments;
  }

  /**
   * The entities of `handles` the page holds snaps for (§5.41), each with the cell its snaps came from (null for the edit
   * layer's): what a group's members are, among the cells it draws. A handle in no such cell is left out.
   */
  locate(handles: Iterable<string>, drawn: Iterable<number>, edits?: string): SelectedEntity[] {
    const cells = this.numbered(drawn, edits);
    const found: SelectedEntity[] = [];
    for (const handle of handles) {
      const at = cells.find(([, cell]) => cell.holds(handle));
      if (at !== undefined) found.push({ handle, cell: at[0] });
    }
    return found;
  }

  /**
   * The primitives of each of `handles`, in the order its items hold them, with what `hidden` hides left out: the curves a
   * plane's boundary is found among (styles PRD D33). One pass over the items, whatever the number of handles.
   */
  primitivesByEntity(handles: ReadonlySet<string>, drawn: Iterable<number>, edits?: string, hidden?: LayerFilter): Map<string, Primitive[]> {
    const found = new Map<string, Primitive[]>();
    for (const cell of this.among(drawn, edits)) {
      const { ids, itemEntity, starts, data } = cell.packed;
      for (let i = 0; i < itemEntity.length; i++) {
        const handle = ids[itemEntity[i]];
        if (!handles.has(handle)) continue;
        let list = found.get(handle);
        if (list === undefined) found.set(handle, (list = []));
        for (const p of decode(data, starts[i], starts[i + 1], hidden)) list.push(p);
      }
    }
    return found;
  }

  /** The primitives of a selection, to draw it highlighted. */
  primitivesOf(handles: ReadonlySet<string>, drawn: Iterable<number>, edits?: string, hidden?: LayerFilter): Primitive[] {
    const primitives: Primitive[] = [];
    this.eachPrimitiveOf(handles, drawn, edits, hidden, {}, (p) => primitives.push(p));
    return primitives;
  }

  /**
   * The primitives of a selection one at a time, none of them kept, in `primitivesOf`'s order: how a selection of
   * hundreds of thousands of shapes is drawn (styles PRD S7). `walk` says which items, and which come as a dot.
   */
  eachPrimitiveOf(
    handles: ReadonlySet<string>,
    drawn: Iterable<number>,
    edits: string | undefined,
    hidden: LayerFilter | undefined,
    walk: PrimitiveWalk,
    visit: (primitive: Primitive) => void,
  ): void {
    if (handles.size === 0) return;
    for (const cell of this.among(drawn, edits)) cell.eachPrimitiveOf(handles, hidden, walk, visit);
  }

  private among(drawn: Iterable<number>, edits?: string): CellSnaps[] {
    return this.numbered(drawn, edits).map(([, cell]) => cell);
  }

  // The cells of `drawn` it holds, by number, then the edit layer of `edits`, numbered null.
  private numbered(drawn: Iterable<number>, edits?: string): [number | null, CellSnaps][] {
    const cells: [number | null, CellSnaps][] = [];
    for (const cell of drawn) {
      const snaps = this.cells.get(cell);
      if (snaps !== undefined) cells.push([cell, snaps]);
    }
    const layer = edits === undefined ? undefined : this.edits.get(edits);
    if (layer !== undefined) cells.push([null, layer]);
    return cells;
  }
}

// The candidates in their groups' order (the order they were found in within one), each height once: within `tolerance`
// of a kept one is the same height.
function distinctHeights(found: { group: number; place: PlaceHeight }[], tolerance: number): PlaceHeight[] {
  const kept: PlaceHeight[] = [];
  for (const { place } of [...found].sort((a, b) => a.group - b.group)) {
    if (!kept.some((k) => Math.abs(k.height - place.height) <= tolerance)) kept.push(place);
  }
  return kept;
}

/**
 * The best snap among the cells near the cursor: their items pooled, nearest box first, into the one ranking. What lies behind
 * (`LayerFilter.behind`) has its turn when nothing else has a point here; it goes before a mere place along a line, as any point does.
 */
export function snapCells(cells: Iterable<CellSnaps>, cursor: Vec2, radius: number, options: SnapOptions = {}, hidden?: LayerFilter): SnapResult | null {
  const among = (filter?: LayerFilter): SnapResult | null => snapAmong(cursor, radius, options, nearIn(cells, cursor, radius, filter));
  const behind = hidden?.behind;
  if (hidden === undefined || behind === undefined) return among(hidden);
  const front = among((layer, top) => hidden(layer, top) || behind(layer));
  if (front !== null && front.kind !== 'nearest') return front;
  return among((layer, top) => hidden(layer, top) || !behind(layer)) ?? front;
}

/** The cells' items near the cursor, pooled, nearest box first, at most `MAX_CANDIDATES`. */
function nearIn(cells: Iterable<CellSnaps>, cursor: Vec2, radius: number, hidden?: LayerFilter): SnapCandidate[] {
  const found: (SnapCandidate & { box: number })[] = [];
  for (const cell of cells) for (const candidate of cell.near(cursor, radius, hidden)) found.push(candidate);
  found.sort((a, b) => a.box - b.box);
  return found.slice(0, MAX_CANDIDATES);
}

/**
 * A primitive as kernel segments: a straight one (a chord too), an arc (two when it sweeps over half a turn, since a
 * bulge loses precision near a turn), a circle as two half circles. A point is no curve.
 */
export function primitiveSegments(p: Primitive): Segment[] {
  if (p.k === 'point') return [];
  if (p.k === 'segment') return [{ a: p.a, b: p.b, bulge: 0 }];
  const sweep = p.full ? 2 * Math.PI : ccwSweep(p.start, p.end);
  const parts = sweep > Math.PI + 1e-9 ? 2 : 1;
  return [...Array(parts).keys()].map((i) => arcSegment(p.c, p.r, p.start + (sweep * i) / parts, sweep / parts));
}

/** Whether a layer `hidden` leaves shown holds any of an item's primitives: `decode`'s test, with nothing decoded. */
function anyShown(data: Float64Array, from: number, to: number, hidden?: LayerFilter): boolean {
  if (hidden === undefined) return from < to;
  let i = from;
  while (i < to) {
    const raw = data[i];
    const layer = data[i + 1];
    if (layer < 0 || !hidden(layer, data[i + 2])) return true;
    i += 3 + lengthOf(raw & KIND_MASK, raw);
  }
  return false;
}

// What the tag's bits add to a decoded primitive: its role, and its heights, which `at` is where in `data`.
function markRole(p: Primitive, tag: number, data: Float64Array, at: number): void {
  if ((tag & ALONG_BIT) !== 0) p.along = true;
  if ((tag & FILL_BIT) !== 0) p.fill = true;
  if ((tag & Z_BIT) === 0) return;
  if (p.k === 'segment') p.z = [Number.isNaN(data[at]) ? null : data[at], Number.isNaN(data[at + 1]) ? null : data[at + 1]];
  else p.z = data[at];
}

function decode(data: Float64Array, from: number, to: number, hidden?: LayerFilter): Primitive[] {
  const primitives: Primitive[] = [];
  let i = from;
  while (i < to) {
    const raw = data[i];
    const tag = raw & KIND_MASK;
    const layer = data[i + 1];
    const top = data[i + 2];
    i += 3;
    const keep = hidden === undefined || layer < 0 || !hidden(layer, top);
    if (tag <= ENDPOINT) {
      if (keep) {
        const point: Primitive = { k: 'point', p: [data[i], data[i + 1]], kind: POINT_KINDS[tag] };
        if (raw > KIND_MASK) markRole(point, raw, data, i + 2);
        primitives.push(point);
      }
      i += (raw & Z_BIT) === 0 ? 2 : 3;
    } else if (tag === SEGMENT || tag === CHORD || tag === ELLIPSE) {
      if (keep) {
        const a: Vec2 = [data[i], data[i + 1]];
        const b: Vec2 = [data[i + 2], data[i + 3]];
        // No spread: a selection's outlines decode millions of these (styles PRD S7).
        const segment: Primitive = tag === SEGMENT ? { k: 'segment', a, b } : tag === CHORD ? { k: 'segment', a, b, chord: true } : { k: 'segment', a, b, chord: true, ellipse: true };
        if (raw > KIND_MASK) markRole(segment, raw, data, i + 4);
        primitives.push(segment);
      }
      i += (raw & Z_BIT) === 0 ? 4 : 6;
    } else {
      if (keep) {
        const arc: Primitive = { k: 'arc', c: [data[i], data[i + 1]], r: data[i + 2], start: data[i + 3], end: data[i + 4], full: tag === CIRCLE };
        if (raw > KIND_MASK) markRole(arc, raw, data, i + 5);
        primitives.push(arc);
      }
      i += (raw & Z_BIT) === 0 ? 5 : 6;
    }
  }
  return primitives;
}
