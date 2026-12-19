import type { Draft } from '@mintplayer/mercator-cad';
import { angleOf, angleOnArc, closestOnSegment, distance, polar, sub, type Vec2 } from '@mintplayer/mercator-core';
import type { MeasureContext } from './measure-tool';
import type { Box, Primitive } from './primitives';

// Selection (docs/mercator_PRD.md §5.37, M5a): what a click picks and what a window or a crossing selects, from the
// snaps' primitives.

/** An entity selected: its handle, and the cell its snaps came from by its number in the worker's list (null for the edit layer's). */
export interface SelectedEntity {
  readonly handle: string;
  readonly cell: number | null;
}

/**
 * How a click or a window changes the selection (§5.53): it replaces it, adds to it (Shift, or the touch Add toggle),
 * toggles each entity it finds (Ctrl), or takes them out (the touch Remove toggle).
 */
export type SelectionMode = 'replace' | 'add' | 'toggle' | 'remove';

/**
 * The mode a click or a window selects in (§5.53): the touch Remove toggle first, then Ctrl, then Shift or the touch Add
 * toggle, and `base` with none: the select tool replaces, a command's "Select objects" prompt adds.
 */
export function selectionModeOf(keys: { shift?: boolean; ctrl?: boolean }, touch: 'add' | 'remove' | null, base: 'replace' | 'add' = 'replace'): SelectionMode {
  if (touch === 'remove') return 'remove';
  if (keys.ctrl === true) return 'toggle';
  if (keys.shift === true || touch === 'add') return 'add';
  return base;
}

/** Whether `to` is left of `from` as the user sees them: on a drawing seen from behind, that is to the right in it. */
const leftwards = (from: Vec2, to: Vec2, context: MeasureContext): boolean => (context.mirrored === true ? to[0] > from[0] : to[0] < from[0]);

/**
 * The entities selected in the open layout (§5.37), by handle: what the page draws highlighted, and what the next
 * modify command takes (noun-verb, D30) or a command's "Select objects" prompt gathers.
 */
export class SelectionSet {
  /** Called when the selection changes, so the page draws it again. */
  changed: () => void = () => undefined;
  /**
   * What a pick or a window takes along with an entity (§5.41): its group's members when groups select (PICKSTYLE 1),
   * from the cells the page draws. Null: the entity alone.
   */
  expand: ((entity: SelectedEntity, context: MeasureContext) => readonly SelectedEntity[]) | null = null;
  private readonly entries = new Map<string, number | null>();
  private readonly keys = new Set<string>();
  private open: Vec2 | null = null;
  private polygon: Vec2[] = [];

  get size(): number {
    return this.entries.size;
  }

  /** The first corner of a rectangle a tap on nothing placed, until the next tap closes it; null with none placed. */
  get corner(): Vec2 | null {
    return this.open;
  }

  /** The vertices of the finger's open polygon (docs/mercator_lasso_select_PRD.md, D4), in the drawing; none when none is open. */
  get vertices(): readonly Vec2[] {
    return this.polygon;
  }

  /**
   * A finger's tap with Lasso armed (D4, D6, D19): it places a vertex and never picks. A tap within `closeRadius` (24 CSS
   * px, in drawing units) of the first vertex closes the polygon once three are placed, and is no vertex; before that it
   * is ignored. The second vertex decides the direction: right of the first (`>=`) a window, left a crossing. True when it
   * closed the polygon and selected, in `mode`.
   */
  lassoTap(world: Vec2, context: MeasureContext, closeRadius: number, mode: SelectionMode = 'replace'): boolean {
    const first = this.polygon[0];
    if (first !== undefined && Math.hypot(world[0] - first[0], world[1] - first[1]) <= closeRadius) {
      if (this.polygon.length < 3) return false;
      return this.closeLasso(context, mode);
    }
    this.polygon.push(world);
    this.changed();
    return false;
  }

  /** The check (D19): closes the open polygon from three vertices and selects, in `mode`. False with fewer, which stay open. */
  closeLasso(context: MeasureContext, mode: SelectionMode = 'replace'): boolean {
    if (this.polygon.length < 3) return false;
    const loop = this.polygon;
    this.polygon = [];
    this.lasso(loop, leftwards(loop[0], loop[1], context), context, mode);
    this.changed();
    return true;
  }

  /** The cross and Escape (D17): drops the open polygon. False when none was open. */
  cancelLasso(): boolean {
    if (this.polygon.length === 0) return false;
    this.polygon = [];
    this.changed();
    return true;
  }

  /**
   * A click or a tap of the select tool (§5.53): on an entity, it picks it in `mode`. On nothing, a click clears the
   * selection when it replaces, and keeps it with a key held. With `rectangles` (a finger), a tap on nothing places a
   * rectangle's corner instead, and the next tap, wherever it lands, closes the rectangle as a window. The inside of a
   * plane is nothing to such a tap (D41), or no rectangle could start on a drawing full of planes: a finger held on the
   * plane opens its menu. True when it picked an entity or closed a rectangle.
   */
  click(world: Vec2, context: MeasureContext, mode: SelectionMode = 'replace', rectangles = false): boolean {
    const corner = this.open;
    if (corner !== null) {
      this.open = null;
      this.drag(corner, world, context, mode);
      return true;
    }
    const picked = context.snaps.pickEntity(world, context.radius, context.drawn, context.hidden, context.edits, !rectangles);
    if (picked !== null) {
      if (mode === 'replace') this.reset();
      this.change([picked], mode, context);
      return true;
    }
    if (rectangles) {
      this.open = world;
      this.changed();
    } else if (mode === 'replace') this.clear();
    return false;
  }

  /** Escape: a placed corner goes first, then the selection. False when there was neither. */
  escape(): boolean {
    if (this.cancelLasso()) return true;
    if (this.open !== null) {
      this.open = null;
      this.changed();
      return true;
    }
    if (this.entries.size === 0) return false;
    this.clear();
    return true;
  }

  /** The handles selected, as a live view. */
  get handles(): ReadonlySet<string> {
    return this.keys;
  }

  entities(): SelectedEntity[] {
    return [...this.entries].map(([handle, cell]) => ({ handle, cell }));
  }

  /** The entity under the cursor goes in, toggles or goes out, by `mode`. True when there was one. */
  pick(world: Vec2, context: MeasureContext, mode: Exclude<SelectionMode, 'replace'> = 'add'): boolean {
    const picked = context.snaps.pickEntity(world, context.radius, context.drawn, context.hidden, context.edits);
    if (picked === null) return false;
    this.change([picked], mode, context);
    return true;
  }

  /**
   * A window from `from` to `to`: left to right on the screen, what lies wholly inside; right to left, a crossing, what it
   * touches, as AutoCAD selects. Its entities replace the selection, go in, toggle each, or go out, by `mode`; how many it found. A
   * window over nothing that replaces leaves nothing selected.
   */
  drag(from: Vec2, to: Vec2, context: MeasureContext, mode: SelectionMode = 'replace'): number {
    const window: Box = [Math.min(from[0], to[0]), Math.min(from[1], to[1]), Math.max(from[0], to[0]), Math.max(from[1], to[1])];
    const found = context.snaps.select(window, leftwards(from, to, context), context.drawn, context.hidden, context.edits);
    if (mode === 'replace') this.reset();
    if (found.length > 0 || mode === 'replace') this.change(found, mode, context);
    return found.length;
  }

  /**
   * A freehand loop (docs/mercator_lasso_select_PRD.md, D14, D15): by window, what lies wholly inside it; by crossing, what
   * it touches. As `drag`, its entities replace the selection, go in, toggle each, or go out, by `mode`, groups whole;
   * how many it found.
   */
  lasso(loop: readonly Vec2[], crossing: boolean, context: MeasureContext, mode: SelectionMode = 'replace'): number {
    const found = context.snaps.selectPolygon(loop, crossing, context.drawn, context.hidden, context.edits);
    if (mode === 'replace') this.reset();
    if (found.length > 0 || mode === 'replace') this.change(found, mode, context);
    return found.length;
  }

  /**
   * Select All (§5.45): every entity of the cells drawn as vectors and of the edit layer, as a window over the whole
   * plane selects them; out again with `remove`. How many it found. A drawing larger than the view therefore selects
   * what is drawn.
   */
  all(context: MeasureContext, remove = false): number {
    const everything: Box = [-Number.MAX_VALUE, -Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE];
    const found = context.snaps.select(everything, false, context.drawn, context.hidden, context.edits);
    this.open = null;
    if (found.length > 0) this.change(found, remove ? 'remove' : 'add', context);
    return found.length;
  }

  /**
   * A quick select's result (§5.38): it replaces the selection, joins it, or is taken out of it. An open window is
   * let go. It takes the entities that answer the query, not their groups (as QSELECT ignores PICKSTYLE).
   */
  apply(entities: readonly SelectedEntity[], mode: 'replace' | 'add' | 'exclude'): void {
    this.open = null;
    if (mode === 'replace') this.reset();
    this.change(entities, mode === 'exclude' ? 'remove' : 'add', null);
  }

  /** Entities that are gone, or not where they were (a command changed them): out of the selection. */
  forget(handles: Iterable<string>): void {
    let changed = false;
    for (const handle of handles) {
      if (!this.entries.delete(handle)) continue;
      this.keys.delete(handle);
      changed = true;
    }
    if (changed) this.changed();
  }

  /** Lets go of the selection, and of an open window. */
  clear(): void {
    if (this.entries.size === 0 && this.open === null) return;
    this.entries.clear();
    this.keys.clear();
    this.open = null;
    this.changed();
  }

  /** Empties the selection without telling: the change that follows does. */
  private reset(): void {
    this.entries.clear();
    this.keys.clear();
  }

  /**
   * The entities, each with its group (`context` null: alone), go in or out; or, toggled, out if the entity was in
   * before and in otherwise. Where a toggled group was half in, what goes out wins.
   */
  private change(entities: readonly SelectedEntity[], mode: SelectionMode, context: MeasureContext | null): void {
    const expand = this.expand;
    const goIn = new Map<string, number | null>();
    const goOut = new Set<string>();
    for (const entity of entities) {
      const out = mode === 'remove' || (mode === 'toggle' && this.entries.has(entity.handle));
      const taken = expand === null || context === null ? [entity] : [entity, ...expand(entity, context)];
      for (const { handle, cell } of taken) {
        if (out) goOut.add(handle);
        else goIn.set(handle, cell);
      }
    }
    for (const [handle, cell] of goIn) {
      if (goOut.has(handle) || this.entries.has(handle)) continue;
      this.entries.set(handle, cell);
      this.keys.add(handle);
    }
    for (const handle of goOut) {
      this.entries.delete(handle);
      this.keys.delete(handle);
    }
    this.changed();
  }
}

/**
 * An item near the cursor: its entity's handle, its primitives, and how far its box is (0 inside it). Inside its box
 * (D20) it also has the box's `area`, and the `frames` of the symbols it holds: six numbers each, a corner of a symbol's
 * drawn box and its two edges.
 */
export interface PickCandidate {
  item: { id: string; primitives: Primitive[] };
  box?: number;
  area?: number;
  frames?: Float64Array;
}

/**
 * The kinds of shape a click picks, first to last (D20, the owner's order): a point (an insertion point, a survey point,
 * any normal point), a line (a line, an arc, a circle, a polyline, an ellipse, a spline), a point symbol or a text, what
 * a line style draws along a line, a plane (a hatch). A plane that holds the click goes before one it only touches the
 * edge of.
 */
export const PICK_POINT = 1;
export const PICK_LINE = 2;
export const PICK_SYMBOL = 3;
export const PICK_ALONG = 4;
export const PICK_PLANE = 5;
export const PICK_PLANE_EDGE = 6;

/** The kind of a primitive the cursor is near. A chain's ends are part of the curve, not points of their own. */
function kindOf(p: Primitive): number {
  if (p.along === true) return PICK_ALONG;
  if (p.k === 'point') return p.kind === 'endpoint' ? PICK_LINE : PICK_POINT;
  if (p.k === 'segment' && p.fill === true) return PICK_PLANE_EDGE;
  return PICK_LINE;
}

/** Whether a ray from the cursor to the right crosses the segment: an odd number over a plane's edges is inside it. */
function rayCrosses(cursor: Vec2, a: Vec2, b: Vec2): boolean {
  return a[1] > cursor[1] !== b[1] > cursor[1] && cursor[0] < a[0] + ((cursor[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
}

/** Whether the cursor is inside one of the frames: a symbol's drawn box, turned as the symbol is. */
function insideFrame(cursor: Vec2, frames: Float64Array): boolean {
  for (let i = 0; i + 5 < frames.length; i += 6) {
    const ex = frames[i + 2];
    const ey = frames[i + 3];
    const fx = frames[i + 4];
    const fy = frames[i + 5];
    const det = ex * fy - ey * fx;
    if (det === 0) continue;
    const dx = cursor[0] - frames[i];
    const dy = cursor[1] - frames[i + 1];
    const u = (dx * fy - dy * fx) / det;
    const v = (ex * dy - ey * dx) / det;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return true;
  }
  return false;
}

/**
 * The entity under the cursor within `radius` (D20, G7): the kind of shape decides first, then the nearest. A click
 * picks, in this order: a point within the radius, a line within it, a symbol or a text whose drawn box holds the
 * click, what a line style draws along a line, a plane that holds the click (not in a hole of it), the edge of a plane.
 * A click inside the boxes of several symbols picks the one with the smaller box, so a small symbol stays reachable
 * inside a big one, and a click in several planes likewise. A text, which has no frame, counts by its box.
 *
 * A plane needs its inside: its edge is most often the lines round it, and those go first (D41). `inside` is false
 * where a click on an empty place has a meaning of its own.
 */
export function pickEntityAmong(cursor: Vec2, radius: number, near: readonly PickCandidate[], inside = true): string | null {
  let bestId: string | null = null;
  let bestKind = Infinity;
  let bestKey = Infinity;
  for (const candidate of near) {
    let kind = Infinity;
    let key = Infinity;
    let boxes = true;
    let holds = false;
    const fills = inside && candidate.box === 0;
    for (const p of candidate.item.primitives) {
      if (p.k !== 'point') boxes = false;
      if (fills && p.k === 'segment' && p.fill === true && rayCrosses(cursor, p.a, p.b)) holds = !holds;
      const d = distanceTo(cursor, p);
      if (d > radius) continue;
      const k = kindOf(p);
      if (k < kind || (k === kind && d < key)) {
        kind = k;
        key = d;
      }
    }
    // Inside its box, an item that is only points (a text, a symbol) is a symbol-kind pick, ranked by the box's area.
    if (kind > PICK_SYMBOL && candidate.box === 0 && boxes && (candidate.frames === undefined || insideFrame(cursor, candidate.frames))) {
      kind = PICK_SYMBOL;
      key = candidate.area ?? 0;
    }
    if (kind > PICK_PLANE && holds) {
      kind = PICK_PLANE;
      key = candidate.area ?? 0;
    }
    if (kind < bestKind || (kind === bestKind && key < bestKey)) {
      bestKind = kind;
      bestKey = key;
      bestId = candidate.item.id;
    }
  }
  return bestKind === Infinity ? null : bestId;
}

/** How far a primitive is from the cursor: a curve's centre is no part of it. */
export function distanceTo(cursor: Vec2, p: Primitive): number {
  if (p.k === 'point') return distance(cursor, p.p);
  if (p.k === 'segment') return distance(cursor, closestOnSegment(cursor, p.a, p.b));
  if (p.full || angleOnArc(angleOf(sub(cursor, p.c)), p.start, p.end)) return Math.abs(distance(cursor, p.c) - p.r);
  return Math.min(distance(cursor, polar(p.c, p.start, p.r)), distance(cursor, polar(p.c, p.end, p.r)));
}

/**
 * The drafts that draw a selection highlighted (§5.37), as a command's preview draws: a segment as a line, an arc or a
 * circle as itself, a point as a point.
 */
export function primitiveDrafts(primitives: readonly Primitive[]): Draft[] {
  return primitives.map((p): Draft => {
    if (p.k === 'point') return { kind: 'point', at: p.p };
    if (p.k === 'segment') return { kind: 'line', from: p.a, to: p.b };
    return p.full ? { kind: 'circle', center: p.c, radius: p.r } : { kind: 'arc', center: p.c, radius: p.r, start: p.start, end: p.end };
  });
}

/** Whether a box lies wholly inside a window. */
export function boxInside(box: Box | Float64Array, window: Box, at = 0): boolean {
  return box[at] >= window[0] && box[at + 1] >= window[1] && box[at + 2] <= window[2] && box[at + 3] <= window[3];
}

const inRect = (p: Vec2, w: Box): boolean => p[0] >= w[0] && p[0] <= w[2] && p[1] >= w[1] && p[1] <= w[3];

/** Whether a primitive touches a window: a crossing selects its entity. */
export function crossesRect(p: Primitive, w: Box): boolean {
  if (p.k === 'point') return inRect(p.p, w);
  if (p.k === 'segment') return segmentTouchesRect(p.a, p.b, w);
  if (!p.full && (inRect(polar(p.c, p.start, p.r), w) || inRect(polar(p.c, p.end, p.r), w))) return true;
  // A whole circle inside the window: any of its points is.
  if (p.full && inRect([p.c[0] + p.r, p.c[1]], w)) return true;
  const corners: Vec2[] = [
    [w[0], w[1]],
    [w[2], w[1]],
    [w[2], w[3]],
    [w[0], w[3]],
  ];
  for (let i = 0; i < 4; i++) {
    for (const hit of segmentCircle(corners[i], corners[(i + 1) % 4], p.c, p.r)) {
      if (p.full || angleOnArc(angleOf(sub(hit, p.c)), p.start, p.end)) return true;
    }
  }
  return false;
}

/** Liang–Barsky: whether the segment from `a` to `b` has a part inside the window. */
export function segmentTouchesRect(a: Vec2, b: Vec2, w: Readonly<Box>): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a[0] - w[0]],
    [dx, w[2] - a[0]],
    [-dy, a[1] - w[1]],
    [dy, w[3] - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}

/** Where the segment from `a` to `b` meets the circle. */
export function segmentCircle(a: Vec2, b: Vec2, c: Vec2, r: number): Vec2[] {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const f: Vec2 = [a[0] - c[0], a[1] - c[1]];
  const qa = d[0] * d[0] + d[1] * d[1];
  const qb = 2 * (f[0] * d[0] + f[1] * d[1]);
  const qc = f[0] * f[0] + f[1] * f[1] - r * r;
  const disc = qb * qb - 4 * qa * qc;
  if (qa === 0 || disc < 0) return [];
  const root = Math.sqrt(disc);
  const hits: Vec2[] = [];
  for (const t of [(-qb - root) / (2 * qa), (-qb + root) / (2 * qa)]) {
    if (t >= 0 && t <= 1) hits.push([a[0] + t * d[0], a[1] + t * d[1]]);
  }
  return hits;
}
