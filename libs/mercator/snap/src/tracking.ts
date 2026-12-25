import { add, angleOf, distance, dot, fromRadians, fromUcs, length, lineIntersection, normalizeAngle, polar, scale, sub, toRadians, toUcs, WORLD_UCS, type Ucs, type Vec2 } from '@mintplayer/mercator-core';
import type { AngleUnit } from '@mintplayer/mercator-core';
import type { Primitive } from './primitives';
import type { SnapKind, SnapResult } from './snap-index';

// Drafting input (PRD §5.39): ortho, polar tracking, extension and parallel snaps, object-snap tracking and the grid, as
// pure functions on world points. `pixels` is the size of a CSS pixel in drawing units at the current zoom, so every
// tolerance below is a number of pixels, as AutoCAD's are.

/** How near a tracking line the cursor must be to take it, in CSS pixels (§5.39). */
export const TRACK_PIXELS = 8;
/** The most points object-snap tracking holds at once. */
export const MAX_ACQUIRED = 7;
/** How long the cursor rests on a snap to acquire it, in milliseconds. */
export const ACQUIRE_MS = 500;
/** The grid's lines are never closer than this, in CSS pixels. */
export const GRID_MIN_PIXELS = 12;

/** The polar increments the settings offer, in the readout's unit. */
export const POLAR_INCREMENTS: Readonly<Record<AngleUnit, readonly number[]>> = {
  deg: [90, 45, 30, 22.5, 18, 15, 10, 5],
  gon: [100, 50, 25, 10],
  rad: [Math.PI / 2, Math.PI / 4, Math.PI / 6],
};

/** An increment in the readout's unit, in radians. */
export const polarIncrement = (value: number, unit: AngleUnit): number => toRadians(value, unit);

/** A point the cursor tracks from, or a line it runs parallel to. */
export interface Acquired {
  point: Vec2;
  /** The unit direction a line ends along, outward from the end: what EXT carries on with. */
  outward?: Vec2;
  /** An arc's end: its circle, and whether the outward direction runs counter-clockwise. */
  arc?: { center: Vec2; radius: number; ccw: boolean };
  /** The unit direction of the line the point lies on, for PAR. */
  direction?: Vec2;
}

/** A guide the overlay draws: dotted lines from a point to the cursor, and what the tooltip says. */
export interface Guide {
  kind: 'ortho' | 'polar' | 'tracking' | 'extension' | 'parallel' | 'grid' | 'lock';
  /** Each line from its start to where it ends at the cursor. */
  lines: [Vec2, Vec2][];
  /** The distance from `from` along a polar, ortho or locked line, and its angle from the active system's X axis (+x in World). */
  distance?: number;
  angle?: number;
}

export interface Tracked {
  point: Vec2;
  guide: Guide;
}

/** The nearest point of the infinite line through `origin` along `angle`, with how far the cursor is from it. */
function onLine(origin: Vec2, angle: number, cursor: Vec2): { point: Vec2; off: number; along: number } {
  const d: Vec2 = [Math.cos(angle), Math.sin(angle)];
  const v = sub(cursor, origin);
  const along = dot(v, d);
  const point = add(origin, scale(d, along));
  return { point, off: distance(cursor, point), along };
}

/** An angle as a turn within (-π, π]. */
const wrapTurn = (a: number): number => {
  if (a > -Math.PI && a <= Math.PI) return a;
  const n = normalizeAngle(a);
  return n > Math.PI ? n - 2 * Math.PI : n;
};

/**
 * ORTHO: the cursor on the line through `from` along the system's X axis or its Y axis, whichever is nearer. `angle` is
 * the X axis' angle from world X (D37); 0 is the world's horizontal and vertical.
 */
export function orthoPoint(from: Vec2, cursor: Vec2, angle = 0): Vec2 {
  if (angle === 0) {
    const dx = cursor[0] - from[0];
    const dy = cursor[1] - from[1];
    return Math.abs(dx) >= Math.abs(dy) ? [cursor[0], from[1]] : [from[0], cursor[1]];
  }
  const frame: Ucs = { name: null, origin: from, angle };
  const [x, y] = toUcs(frame, cursor);
  return fromUcs(frame, Math.abs(x) >= Math.abs(y) ? [x, 0] : [0, y]);
}

/**
 * POLAR: the ray from `from` at a multiple of `increment` (radians), taken when the cursor is within eight pixels of
 * it, with the cursor projected on it. A direct distance typed then goes along this ray (§5.34). The multiples count from
 * `base`, the system's X axis (D37), and the guide's angle is relative to it too.
 */
export function polarTrack(from: Vec2, cursor: Vec2, increment: number, pixels: number, base = 0): Tracked | null {
  if (!(increment > 0)) return null;
  const d = distance(from, cursor);
  if (d === 0) return null;
  const relative = Math.round(wrapTurn(angleOf(sub(cursor, from)) - base) / increment) * increment;
  const { point, off, along } = onLine(from, base + relative, cursor);
  if (along <= 0 || off > TRACK_PIXELS * pixels) return null;
  return { point, guide: { kind: 'polar', lines: [[from, point]], distance: along, angle: normalizeAngle(relative) } };
}

/**
 * EXT: along the extension of a line or arc past an acquired end. A line runs straight on; an arc follows its circle
 * for less than a half turn.
 */
export function extensionSnap(acquired: readonly Acquired[], cursor: Vec2, pixels: number): Tracked | null {
  let best: (Tracked & { off: number }) | null = null;
  for (const a of acquired) {
    let point: Vec2 | null = null;
    let off = Infinity;
    if (a.arc !== undefined) {
      const { center, radius, ccw } = a.arc;
      const r = distance(center, cursor);
      if (r === 0) continue;
      const start = angleOf(sub(a.point, center));
      const turned = angleOf(sub(cursor, center)) - start;
      const sweep = normalizeAngle(ccw ? turned : -turned);
      if (sweep > Math.PI) continue;
      off = Math.abs(r - radius);
      point = polar(center, angleOf(sub(cursor, center)), radius);
    } else if (a.outward !== undefined) {
      const line = onLine(a.point, angleOf(a.outward), cursor);
      if (line.along <= 0) continue;
      off = line.off;
      point = line.point;
    }
    if (point === null || off > TRACK_PIXELS * pixels) continue;
    if (best === null || off < best.off) best = { off, point, guide: { kind: 'extension', lines: [[a.point, point]] } };
  }
  return best === null ? null : { point: best.point, guide: best.guide };
}

/** PAR: from `from`, along the direction of an acquired line (either way), within eight pixels of the cursor. */
export function parallelSnap(acquired: readonly Acquired[], from: Vec2, cursor: Vec2, pixels: number): Tracked | null {
  let best: (Tracked & { off: number }) | null = null;
  for (const a of acquired) {
    if (a.direction === undefined) continue;
    const line = onLine(from, angleOf(a.direction), cursor);
    if (line.off > TRACK_PIXELS * pixels || length(sub(cursor, from)) === 0) continue;
    if (best === null || line.off < best.off) best = { off: line.off, point: line.point, guide: { kind: 'parallel', lines: [[from, line.point]] } };
  }
  return best === null ? null : { point: best.point, guide: best.guide };
}

/**
 * OTRACK: from each acquired point, the horizontal and vertical lines (or every multiple of `increment` when polar
 * tracking is on). The cursor near one projects onto it; near two it takes their intersection.
 */
export function trackingPoint(acquired: readonly Acquired[], cursor: Vec2, increment: number | null, pixels: number, base = 0): Tracked | null {
  const step = increment !== null && increment > 0 ? increment : Math.PI / 2;
  const reach = TRACK_PIXELS * pixels;
  const hits: { origin: Vec2; angle: number; off: number; point: Vec2 }[] = [];
  for (const a of acquired.slice(0, MAX_ACQUIRED)) {
    if (distance(a.point, cursor) === 0) continue;
    // A line runs both ways, so the nearest multiple of the step modulo a half turn is the one.
    const angle = base + Math.round(wrapTurn(angleOf(sub(cursor, a.point)) - base) / step) * step;
    const { point, off } = onLine(a.point, angle, cursor);
    if (off <= reach) hits.push({ origin: a.point, angle, off, point });
  }
  if (hits.length === 0) return null;
  hits.sort((p, q) => p.off - q.off);
  const first = hits[0];
  for (const second of hits.slice(1)) {
    const d1: Vec2 = [Math.cos(first.angle), Math.sin(first.angle)];
    const d2: Vec2 = [Math.cos(second.angle), Math.sin(second.angle)];
    const at = lineIntersection(first.origin, add(first.origin, d1), second.origin, add(second.origin, d2));
    if (at !== null && distance(at, cursor) <= 2 * reach) {
      return { point: at, guide: { kind: 'tracking', lines: [[first.origin, at], [second.origin, at]] } };
    }
  }
  return { point: first.point, guide: { kind: 'tracking', lines: [[first.origin, first.point]] } };
}

/** The grid's line positions in a view, thinned so they are at least twelve pixels apart. */
export interface GridLines {
  /** The spacing the lines have, in drawing units. */
  spacing: number;
  /** The lines' positions along the system's X axis and Y axis (D37): in the world's without a system. */
  xs: number[];
  ys: number[];
  /** The system the positions are in: the page draws the x lines parallel to its Y axis, turned by its angle. */
  ucs: Ucs;
}

/**
 * GRID: the lines of `spacing` over the box `min`..`max` (a world box). When they would be closer than twelve pixels the
 * spacing grows by `factor` (10 as AutoCAD thins it, or 5 in feet) until they are not. Null when even that would draw too
 * many lines to be useful, or there is no spacing. Under a system the lines are its own, and the box is bounded by its
 * four corners in the system, so a turned grid still covers the view.
 */
export function gridPoints(min: Vec2, max: Vec2, spacing: number, pixels: number, factor = 10, ucs: Ucs = WORLD_UCS): GridLines | null {
  if (!(spacing > 0) || !(pixels > 0) || !(factor > 1)) return null;
  if (ucs.angle !== 0 || ucs.origin[0] !== 0 || ucs.origin[1] !== 0) {
    const corners = [min, [max[0], min[1]], max, [min[0], max[1]]].map((c) => toUcs(ucs, c as Vec2));
    min = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1]))];
    max = [Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))];
  }
  let step = spacing;
  for (let i = 0; step < GRID_MIN_PIXELS * pixels && i < 64; i++) step *= factor;
  const lines = (lo: number, hi: number): number[] => {
    const out: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.round(v / step) * step);
    return out;
  };
  const xs = lines(min[0], max[0]);
  const ys = lines(min[1], max[1]);
  return { spacing: step, xs, ys, ucs };
}

/** SNAP: the cursor rounded to the nearest grid point of `spacing`, counted from `base` along axes turned by `angle` (D37). */
export function gridSnap(cursor: Vec2, spacing: number, base: Vec2 = [0, 0], angle = 0): Vec2 {
  if (!(spacing > 0)) return cursor;
  if (angle === 0) return [base[0] + Math.round((cursor[0] - base[0]) / spacing) * spacing, base[1] + Math.round((cursor[1] - base[1]) / spacing) * spacing];
  const frame: Ucs = { name: null, origin: base, angle };
  const [x, y] = toUcs(frame, cursor);
  return fromUcs(frame, [Math.round(x / spacing) * spacing, Math.round(y / spacing) * spacing]);
}

/**
 * Acquiring for object-snap tracking: the cursor rests on a snap for 500 ms and a `+` marks it; resting on it again lets
 * it go. It takes a move off the point before it can fire again. Time is passed in, so the rule is testable.
 */
export class Acquisition {
  readonly points: Acquired[] = [];
  private key: string | null = null;
  private since = 0;
  private fired = false;

  /**
   * The candidate under the cursor (or null), at `now` milliseconds. True when the set changed. Call it on every move
   * and on a timer, since a rest has no moves.
   */
  rest(candidate: Acquired | null, now: number): boolean {
    const key = candidate === null ? null : `${candidate.point[0]},${candidate.point[1]}`;
    if (key !== this.key) {
      this.key = key;
      this.since = now;
      this.fired = false;
      return false;
    }
    if (key === null || this.fired || now - this.since < ACQUIRE_MS) return false;
    this.fired = true;
    const at = this.points.findIndex((p) => p.point[0] === candidate!.point[0] && p.point[1] === candidate!.point[1]);
    if (at >= 0) this.points.splice(at, 1);
    else {
      this.points.push(candidate!);
      if (this.points.length > MAX_ACQUIRED) this.points.shift();
    }
    return true;
  }

  clear(): void {
    this.points.length = 0;
    this.key = null;
    this.fired = false;
  }
}

/** The drafting toggles and their settings (§5.39). */
export interface InputSettings {
  ortho: boolean;
  polar: boolean;
  /** The polar and tracking step, in radians. */
  increment: number;
  otrack: boolean;
  /** EXT and PAR from the acquired points (they are among OSNAP's kinds in the settings). */
  extension: boolean;
  parallel: boolean;
  /** SNAP: round the cursor to the grid. */
  gridSnap: boolean;
  snapSpacing: number;
  /** The grid's base point, in the active system's coordinates (the world's in World). */
  gridBase: Vec2;
  /**
   * The active user coordinate system (D8, D37): ortho, polar, tracking lines and the grid run along its axes. The session
   * overrides it with its own, which the page sets.
   */
  ucs: Ucs;
  /**
   * Draw parallel (D41): a unit direction the point is held to from the previous point, the line through it both ways,
   * as ortho along any axis. It beats ortho and polar; null for none.
   */
  lock: Vec2 | null;
  /**
   * "Confirm a point on a shape" (point-on-shape PRD D6, Pythagoras' Puntenbevestiging): a click on a plain spot on a
   * shape holds the point for the panel's boxes, and Enter places it. Off, it places at once. On when absent.
   */
  confirm?: boolean;
  /**
   * Point confirmation (docs/mercator_point_confirmation_PRD.md D7): a click on a free spot holds the point and asks for its
   * coordinates. Off, and when absent, it places at once.
   */
  coords?: boolean;
}

export const DEFAULT_INPUT: InputSettings = {
  ortho: false,
  polar: false,
  increment: Math.PI / 4,
  otrack: false,
  extension: true,
  parallel: true,
  gridSnap: false,
  snapSpacing: 10,
  gridBase: [0, 0],
  ucs: WORLD_UCS,
  lock: null,
};

export interface ResolveInput {
  cursor: Vec2;
  /** The previous point of the command, which ortho and polar run from. */
  from?: Vec2;
  /** The object snap the cursor has, a running or a one-off one. */
  snap: SnapResult | null;
  settings: InputSettings;
  acquired: readonly Acquired[];
  /** A CSS pixel in drawing units. */
  pixels: number;
}

export interface ResolvedCursor {
  point: Vec2;
  snap: SnapResult | null;
  guide: Guide | null;
}

/** The kind a tracking guide stands for in the tooltip and the marker. */
export const guideSnapKind = (guide: Guide): SnapKind | null => (guide.kind === 'extension' ? 'extension' : guide.kind === 'parallel' ? 'parallel' : null);

/**
 * Where the cursor is, with every drafting aid applied in §5.39's order: an object snap wins; then tracking, extension
 * or parallel, the one the cursor is nearest; then ORTHO or POLAR (which exclude each other); then grid SNAP.
 */
export function resolveCursor(input: ResolveInput): ResolvedCursor {
  const { cursor, from, snap, settings, acquired, pixels } = input;
  if (snap !== null) return { point: snap.point, snap, guide: null };
  const { ucs } = settings;
  // Draw parallel (D41): the line it holds to outranks every other aid but a snap, as the point must stay on it.
  if (settings.lock !== null && from !== undefined) {
    const { point, along } = onLine(from, angleOf(settings.lock), cursor);
    return { point, snap: null, guide: { kind: 'lock', lines: [[from, point]], distance: Math.abs(along), angle: normalizeAngle(angleOf(sub(point, from)) - ucs.angle) } };
  }
  const tracked: Tracked[] = [];
  if (settings.extension) {
    const found = extensionSnap(acquired, cursor, pixels);
    if (found !== null) tracked.push(found);
  }
  if (settings.parallel && from !== undefined) {
    const found = parallelSnap(acquired, from, cursor, pixels);
    if (found !== null) tracked.push(found);
  }
  if (settings.otrack) {
    const found = trackingPoint(acquired, cursor, settings.polar ? settings.increment : null, pixels, ucs.angle);
    if (found !== null) tracked.push(found);
  }
  if (tracked.length > 0) {
    tracked.sort((p, q) => distance(p.point, cursor) - distance(q.point, cursor));
    return { point: tracked[0].point, snap: null, guide: tracked[0].guide };
  }
  if (from !== undefined) {
    if (settings.ortho) {
      const point = orthoPoint(from, cursor, ucs.angle);
      const d = distance(from, point);
      return { point, snap: null, guide: { kind: 'ortho', lines: [[from, point]], distance: d, angle: normalizeAngle(angleOf(sub(point, from)) - ucs.angle) } };
    }
    if (settings.polar) {
      const found = polarTrack(from, cursor, settings.increment, pixels, ucs.angle);
      if (found !== null) return { point: found.point, snap: null, guide: found.guide };
    }
  }
  if (settings.gridSnap) return { point: gridSnap(cursor, settings.snapSpacing, fromUcs(settings.ucs, settings.gridBase), settings.ucs.angle), snap: null, guide: null };
  return { point: cursor, snap: null, guide: null };
}

/** What the cursor pipeline reads from the page: the settings, the acquired points and the running snap kinds. */
export interface InputContext {
  settings: InputSettings;
  acquired: readonly Acquired[];
  /** A CSS pixel in drawing units. */
  pixels: number;
  /** The running object snaps; all the index finds when absent. */
  kinds?: ReadonlySet<SnapKind>;
}

/**
 * What acquiring `point` on `primitive` gives tracking: the line's direction (for PAR), and for an end of a line or arc
 * the way it carries on (for EXT). A point on the middle of a line has the direction only.
 */
export function acquiredAt(point: Vec2, primitive: Primitive | null): Acquired {
  if (primitive === null) return { point };
  if (primitive.k === 'segment') {
    const dir = sub(primitive.b, primitive.a);
    const len = length(dir);
    if (len === 0) return { point };
    const direction: Vec2 = [dir[0] / len, dir[1] / len];
    const tolerance = len * 1e-6 + 1e-9;
    if (distance(point, primitive.b) <= tolerance) return primitive.chord ? { point, direction } : { point, direction, outward: direction };
    if (distance(point, primitive.a) <= tolerance) return primitive.chord ? { point, direction } : { point, direction, outward: [-direction[0], -direction[1]] };
    return { point, direction };
  }
  if (primitive.k === 'arc' && !primitive.full) {
    const tolerance = primitive.r * 1e-6 + 1e-9;
    const center = primitive.c;
    if (distance(point, polar(center, primitive.end, primitive.r)) <= tolerance) return { point, arc: { center, radius: primitive.r, ccw: true } };
    if (distance(point, polar(center, primitive.start, primitive.r)) <= tolerance) return { point, arc: { center, radius: primitive.r, ccw: false } };
  }
  return { point };
}

/** What a typed override names (§5.39): `END`, `MID` and the other AutoCAD aliases, or `NON` for none. */
export const SNAP_ALIASES: Readonly<Record<string, SnapKind | 'none'>> = {
  END: 'endpoint',
  MID: 'midpoint',
  CEN: 'center',
  QUA: 'quadrant',
  NOD: 'node',
  INS: 'insertion',
  INT: 'intersection',
  PER: 'perpendicular',
  TAN: 'tangent',
  NEA: 'nearest',
  EXT: 'extension',
  PAR: 'parallel',
  NON: 'none',
};

/** The one-off snap a typed word names (its alias, as AutoCAD's, or its full name), or null for any other text. */
export function snapOverride(text: string): SnapKind | 'none' | null {
  const t = text.trim().toUpperCase();
  // `/3` is the divisions snap (D16): the session reads its n with `divisionOverride`.
  if (divisionOverride(t) !== null) return 'division';
  const alias = SNAP_ALIASES[t];
  if (alias !== undefined) return alias;
  const kinds = Object.values(SNAP_ALIASES);
  return kinds.find((kind) => kind !== 'none' && kind.toUpperCase() === t) ?? null;
}

/** The divisions a `/n` can name (point-on-shape PRD D16): 2 to 19, as Pythagoras' digits. */
export const MIN_DIVISIONS = 2;
export const MAX_DIVISIONS = 19;

/**
 * The `n` of a typed `/n` (D16): the next point takes only the hovered shape's points at each nth of its length, which
 * is the one-off snap `division`. Null for any other text, and for an n outside 2 to 19.
 */
export function divisionOverride(text: string): number | null {
  const match = /^\/(\d{1,2})$/.exec(text.trim());
  if (match === null) return null;
  const n = Number(match[1]);
  return n >= MIN_DIVISIONS && n <= MAX_DIVISIONS ? n : null;
}

/** The angle of a guide in the readout's unit, for the tooltip. */
export const guideAngle = (guide: Guide, unit: AngleUnit): number | null => (guide.angle === undefined ? null : fromRadians(guide.angle, unit));
