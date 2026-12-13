import { exchanged, type Similarity } from '@mintplayer/mercator-cad';
import { fromUcs, toUcs, type Ucs, type Vec2 } from '@mintplayer/mercator-core';

// PASTE SPECIAL's arithmetic (docs/mercator_surveying_PRD.md D31, #759), apart from the page so it can be tested. What the
// window asks is turned into two matrices, in this order of operations, all in the active coordinate system and about its origin:
//
//   1. the axes are exchanged (front or side), if they are;
//   2. the shapes are mirrored over an axis of the system;
//   3. they are scaled;
//   4. then the place: the shapes stay where that left them, or go to a point, or onto the points that have the same number.
//
// The worker applies `before` to a shape (the system's coordinates), exchanges the axes there, and then applies `after`.

/** Which axes are exchanged: none, or the plan seen from the front (z → y, −y → z) or from the side (x → z). */
export type PasteAxes = 'none' | 'front' | 'side';

/** Mirrored over the X axis of the system (y becomes −y), or over its Y axis. */
export type PasteMirror = 'none' | 'x' | 'y';

/** What the window chose of the shapes themselves; the place comes apart from it. */
export interface PasteShape {
  readonly axes: PasteAxes;
  readonly mirror: PasteMirror;
  /** 100 leaves the size as it is. */
  readonly percent: number;
}

export const NO_CHANGE: PasteShape = { axes: 'none', mirror: 'none', percent: 100 };

/** What the worker is told: the matrix that takes the shapes to the system's coordinates, the axes, and the matrix that takes them on to their place. */
export interface PastePlan {
  readonly axes: PasteAxes;
  readonly before: Similarity;
  readonly after: Similarity;
  /** The point the shapes' base point goes to. Where that base is, the worker knows: it has the clipboard, and the heights. */
  readonly at?: PasteAt;
}

/** A paste at a point: where, and the changes the base point goes through with the shapes. */
export interface PasteAt {
  readonly point: Vec2;
  readonly shape: PasteShape;
  readonly ucs: Ucs;
}

export const IDENTITY: Similarity = [1, 0, 0, 1, 0, 0];

/** Where the shapes go, as the window chose it: where the changes leave them, to a point (the page asks for it), or onto points of the same number (the matrix is the fit's). */
export type PasteWhere = { readonly kind: 'own' } | { readonly kind: 'point' } | { readonly kind: 'numbers'; readonly matrix: Similarity };

/** What the window answers. */
export interface PasteSpecialAnswer {
  readonly shape: PasteShape;
  readonly where: PasteWhere;
}

/** `first` and then `second`, as one matrix. */
export function followedBy(first: Similarity, second: Similarity): Similarity {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [a2 * a1 + c2 * b1, b2 * a1 + d2 * b1, a2 * c1 + c2 * d1, b2 * c1 + d2 * d1, a2 * e1 + c2 * f1 + e2, b2 * e1 + d2 * f1 + f2];
}

export const mapped = ([a, b, c, d, e, f]: Similarity, [x, y]: Vec2): Vec2 => [a * x + c * y + e, b * x + d * y + f];

/** The world's coordinates as the system's, as a matrix. */
function intoSystem(ucs: Ucs): Similarity {
  const cos = Math.cos(ucs.angle);
  const sin = Math.sin(ucs.angle);
  const [ox, oy] = ucs.origin;
  // R(−angle)·(p − origin)
  return [cos, -sin, sin, cos, -(cos * ox + sin * oy), sin * ox - cos * oy];
}

/** The system's coordinates as the world's, as a matrix. */
function outOfSystem(ucs: Ucs): Similarity {
  const cos = Math.cos(ucs.angle);
  const sin = Math.sin(ucs.angle);
  return [cos, sin, -sin, cos, ucs.origin[0], ucs.origin[1]];
}

/** The mirror and the scale, about the system's origin. */
export function mirrorAndScale({ mirror, percent }: PasteShape): Similarity {
  const s = percent / 100;
  return [mirror === 'y' ? -s : s, 0, 0, mirror === 'x' ? -s : s, 0, 0];
}

/** Whether the choice changes the shapes at all (a paste special that does not is an ordinary paste). */
export const changesShape = ({ axes, mirror, percent }: PasteShape): boolean => axes !== 'none' || mirror !== 'none' || percent !== 100;

/** The plan for `shape` in `ucs`, ending at `place`, a matrix of the world's coordinates. */
export function planOf(shape: PasteShape, ucs: Ucs, place: Similarity = IDENTITY): PastePlan {
  return { axes: shape.axes, before: intoSystem(ucs), after: followedBy(followedBy(mirrorAndScale(shape), outOfSystem(ucs)), place) };
}

/**
 * A matrix that does all of the plan in one, when the axes stay: the paste then needs no exchange step. Null when they are
 * exchanged.
 */
export const wholePlan = (plan: PastePlan): Similarity | null => (plan.axes === 'none' ? followedBy(plan.before, plan.after) : null);

/**
 * Where a survey point stands after the shape's changes and before its place: what the table of pairs fits onto the points
 * of the drawing. Null for a point without a height that the axes would need.
 */
export function pointAfterShape(shape: PasteShape, ucs: Ucs, point: { readonly x: number; readonly y: number; readonly height: number | null }): Vec2 | null {
  const local = toUcs(ucs, [point.x, point.y]);
  let at: Vec2 = local;
  if (shape.axes !== 'none') {
    if (point.height === null) return null;
    const [u, v] = exchanged(shape.axes, local[0], local[1], point.height);
    at = [u, v];
  }
  return fromUcs(ucs, mapped(mirrorAndScale(shape), at));
}

/** The place of a paste at a point: the base point of the shapes, as the changes leave it, goes to `at`. */
export const placeBaseAt = (base: Vec2, at: Vec2): Similarity => [1, 0, 0, 1, at[0] - base[0], at[1] - base[1]];

/**
 * The base point of the shapes a paste at a point puts down, as the changes leave it: the point they were copied with, or the
 * lowest and leftmost of `places` (the shapes' own points, changed) along the system's axes. Not the corner of their box: that
 * has the labels in it, which stay upright. With exchanged axes the copy's point gives only the place along the elevation, unless
 * a survey point stands there and gives its height (`baseHeight`).
 */
export function pasteCorner({ shape, ucs }: PasteAt, base: Vec2 | null, places: readonly Vec2[], baseHeight: number | null): Vec2 {
  const own = base === null ? null : pointAfterShape(shape, ucs, { x: base[0], y: base[1], height: baseHeight ?? 0 });
  if (own !== null && (shape.axes === 'none' || baseHeight !== null)) return own;
  if (places.length === 0) return own ?? [0, 0];
  let [left, low] = [Infinity, Infinity];
  for (const place of places) {
    const [u, v] = toUcs(ucs, place);
    left = Math.min(left, u);
    low = Math.min(low, v);
  }
  return fromUcs(ucs, [own === null ? left : toUcs(ucs, own)[0], low]);
}
