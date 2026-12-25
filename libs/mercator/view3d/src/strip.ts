import type { Cut } from './cut';
import { type Bounds3, type Vec3, mat4RotateZ, transformDirection, vec3Add, vec3Scale } from './math';

// A strip through a point cloud (docs/mercator_3d_views_PRD.md D42, D43): a box that stands along a line, with a side of its own before and
// behind it. What is in it is laid flat, seen from the side, or from above when the strip is a level one.

export type BoxCut = Extract<Cut, { kind: 'box' }>;
type Place2 = readonly [number, number];

export interface StripLine {
  readonly from: Place2;
  readonly to: Place2;
  /** How far the strip reaches to the side that it is seen from, and beyond the line. */
  readonly front: number;
  readonly back: number;
  readonly low: number;
  readonly high: number;
}

/** The box along a line. It is looked at with `from` at the left, so `front` lies to the right of the way from `from` to `to`. */
export function stripBox({ from, to, front, back, low, high }: StripLine): BoxCut {
  const [x, y] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(x, y);
  const turn = Math.atan2(y, x);
  // The middle lies beside the line when the two sides differ.
  const beside = (back - front) / 2;
  const center: Vec3 = [(from[0] + to[0]) / 2 - Math.sin(turn) * beside, (from[1] + to[1]) / 2 + Math.cos(turn) * beside, (low + high) / 2];
  return { kind: 'box', center, size: [long, front + back, high - low], turn, level: false };
}

/** The same box, looked at from the other side. */
export const turnedRound = (box: BoxCut): BoxCut => ({ ...box, turn: box.turn > 0 ? box.turn - Math.PI : box.turn + Math.PI });

/**
 * A strip turned about its middle, as far as the wall that was found along it is. `beside`: how far beyond its middle that wall stands; given, the
 * strip's middle comes to stand on it.
 */
export const turnedAlong = (box: BoxCut, turn: number, beside = 0): BoxCut => ({ ...box, turn: box.turn + turn, center: vec3Add(box.center, vec3Scale(stripFrame(box).forward, beside)) });

/** The next strip, so far beyond this one, or above a level one; before it when `by` is below 0. */
export const movedOn = (box: BoxCut, by: number, level = false): BoxCut => ({ ...box, center: vec3Add(box.center, vec3Scale(level ? [0, 0, 1] : stripFrame(box).forward, by)) });

/**
 * Any box as a strip. One that was drawn as a strip knows how it is looked at: made thicker than it is high, an upright one is no floor plan. Any
 * other is looked at through its thinnest side. A box that is thin along its first side is the same one, a quarter turned.
 */
export function stripOf(box: BoxCut): { readonly box: BoxCut; readonly level: boolean } {
  if (box.level !== undefined) return { box, level: box.level };
  const [x, y, z] = box.size;
  if (z < Math.min(x, y)) return { box, level: true };
  return { box: x < y ? { ...box, size: [y, x, z], turn: box.turn + Math.PI / 2 } : box, level: false };
}

/** A flat picture of what is in a box: from its left bottom corner that is nearest to who looks, to the right, up, and away. */
export interface StripFrame {
  readonly origin: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly forward: Vec3;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

/** `level`: from above, as a floor plan is, instead of from the side. */
export function stripFrame({ center, size, turn }: BoxCut, level = false): StripFrame {
  const [along, across] = ([[1, 0, 0], [0, 1, 0]] as const).map((axis) => transformDirection(mat4RotateZ(turn), axis));
  const [right, up, forward]: readonly Vec3[] = level ? [along, across, [0, 0, -1]] : [along, [0, 0, 1], across];
  const [width, height, depth] = level ? size : [size[0], size[2], size[1]];
  const origin = [[right, width], [up, height], [forward, depth]].reduce<Vec3>((at, [axis, long]) => vec3Add(at, vec3Scale(axis as Vec3, -(long as number) / 2)), center);
  return { origin, right, up, forward, width, height, depth };
}

/** Round the whole strip. */
export function stripBounds(frame: StripFrame): Bounds3 {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => fromStrip(frame, i & 1 ? frame.width : 0, i & 2 ? frame.height : 0, i & 4 ? frame.depth : 0));
  const most = (of: (...values: number[]) => number): Vec3 => [0, 1, 2].map((axis) => of(...corners.map((corner) => corner[axis]))) as unknown as Vec3;
  return { min: most(Math.min), max: most(Math.max) };
}

/** Where a place on the flat picture is in space, `depth` away from its front. */
export const fromStrip = ({ origin, right, up, forward }: StripFrame, x: number, y: number, depth: number): Vec3 =>
  vec3Add(vec3Add(origin, vec3Scale(right, x)), vec3Add(vec3Scale(up, y), vec3Scale(forward, depth)));
