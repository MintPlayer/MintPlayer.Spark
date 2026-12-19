import type { View } from './renderer';

/**
 * The view's turn (styles PRD D9, spike S5). A view is a centre, the world units per device pixel, and a rotation: the
 * world direction at angle `rotation` points to the screen's right. Plan view of a user coordinate system turned by α
 * is `rotation = α`, so that the system's X axis is horizontal. Everything below is the one definition of that
 * transform: the shaders' matrix, the pick and crosshair conversions, the tile culling and the fits.
 *
 * With `c = cos(rotation)` and `s = sin(rotation)`, a world offset `d` from the centre is on screen at
 * `u = d·(c, s)` to the right and `v = d·(-s, c)` up. A mirrored view puts `-u` to the right: the drawing seen from
 * behind, the same way up.
 */
export function viewRotation(view: Pick<View, 'rotation'>): number {
  return view.rotation ?? 0;
}

/** What a screen's "to the right" counts for: -1 in a mirrored view. */
const sideways = (view: Pick<View, 'mirror'>): 1 | -1 => (view.mirror === true ? -1 : 1);

/** `[cos, sin]` of a rotation; exactly `[1, 0]` for none, so an unturned view loses nothing to rounding. */
function cosSin(rotation: number): [number, number] {
  return rotation === 0 ? [1, 0] : [Math.cos(rotation), Math.sin(rotation)];
}

/** A view of a canvas of `width` × `height` device pixels, as a vertex shader's one `mat2`: world offset to clip space. */
export function viewMatrix(view: View, width: number, height: number): Float32Array {
  const [c, s] = cosSin(viewRotation(view));
  const sx = (sideways(view) * 2) / (width * view.pixel);
  const sy = 2 / (height * view.pixel);
  // Column-major: (c, -s) and (s, c), each row scaled. `+ 0` keeps a negative zero out of the unturned matrix.
  return new Float32Array([sx * c, -s * sy + 0, sx * s + 0, sy * c]);
}

/** A world offset from the view's centre as units to the screen's right and up. */
function toScreenOffset(view: Pick<View, 'rotation' | 'mirror'>, dx: number, dy: number): [number, number] {
  const rotation = viewRotation(view);
  const side = sideways(view);
  const [c, s] = cosSin(rotation);
  return rotation === 0 ? [side * dx, dy] : [side * (dx * c + dy * s), -dx * s + dy * c];
}

/** The inverse: units to the screen's right and up as a world offset. */
function toWorldOffset(view: Pick<View, 'rotation' | 'mirror'>, right: number, v: number): [number, number] {
  const rotation = viewRotation(view);
  const u = sideways(view) * right;
  const [c, s] = cosSin(rotation);
  return rotation === 0 ? [u, v] : [u * c - v * s, u * s + v * c];
}

/** Where a world point is on a canvas of `width` × `height` device pixels, from its top left. */
export function worldToDevice(view: View, width: number, height: number, world: readonly [number, number]): [number, number] {
  const [u, v] = toScreenOffset(view, world[0] - view.x, world[1] - view.y);
  return [u / view.pixel + width / 2, height / 2 - v / view.pixel];
}

/**
 * The world offset of a drag of `dx` device pixels right and `dy` down: what a pan moves the centre against, and what
 * puts a world point under a pixel.
 */
export function dragToWorld(view: Pick<View, 'pixel' | 'rotation' | 'mirror'>, dx: number, dy: number): [number, number] {
  return toWorldOffset(view, dx * view.pixel, -dy * view.pixel);
}

/** The world point under a device pixel of the canvas, from its top left. */
export function deviceToWorld(view: View, width: number, height: number, device: readonly [number, number]): [number, number] {
  const [dx, dy] = toWorldOffset(view, (device[0] - width / 2) * view.pixel, (height / 2 - device[1]) * view.pixel);
  return [view.x + dx, view.y + dy];
}

/**
 * The box in the world that bounds what the view shows: the canvas's rectangle turned, then boxed. `grow` scales the
 * canvas (2 for the ring a prefetch covers) and `margin` is world units added to each side before the turn, for the
 * widest line and symbol.
 */
export function viewWorldBox(view: View, width: number, height: number, grow = 1, margin = 0): [number, number, number, number] {
  const halfW = (width * view.pixel * grow) / 2 + margin;
  const halfH = (height * view.pixel * grow) / 2 + margin;
  const [c, s] = cosSin(viewRotation(view));
  const reachX = Math.abs(c) * halfW + Math.abs(s) * halfH;
  const reachY = Math.abs(s) * halfW + Math.abs(c) * halfH;
  return [view.x - reachX, view.y - reachY, view.x + reachX, view.y + reachY];
}

/**
 * Whether a world box overlaps what the view shows, `margin` world units past the canvas's edges. The view is a turned
 * rectangle, so this is the separating-axis test on the box's axes (the world's) and the view's: a diagonal view does
 * not draw the tiles that only its bounding box holds.
 */
export function boxTouchesView(
  view: View,
  width: number,
  height: number,
  box: readonly [x0: number, y0: number, x1: number, y1: number],
  margin = 0,
): boolean {
  const worldBox = viewWorldBox(view, width, height, 1, margin);
  if (box[0] > worldBox[2] || box[2] < worldBox[0] || box[1] > worldBox[3] || box[3] < worldBox[1]) return false;
  const rotation = viewRotation(view);
  if (rotation === 0) return true;
  const [c, s] = cosSin(rotation);
  const halfBoxW = (box[2] - box[0]) / 2;
  const halfBoxH = (box[3] - box[1]) / 2;
  const [u, v] = toScreenOffset(view, (box[0] + box[2]) / 2 - view.x, (box[1] + box[3]) / 2 - view.y);
  const reachU = Math.abs(c) * halfBoxW + Math.abs(s) * halfBoxH;
  const reachV = Math.abs(s) * halfBoxW + Math.abs(c) * halfBoxH;
  return Math.abs(u) <= (width * view.pixel) / 2 + margin + reachU && Math.abs(v) <= (height * view.pixel) / 2 + margin + reachV;
}

/**
 * A rectangle of the screen (device pixels from the canvas's top left, dragged in any direction) as the polygon it is
 * in the world: its four corners, counter-clockwise on screen from the bottom left (so clockwise in the world under a
 * mirrored view). Under a turned view it is not an axis-aligned box, so a window selection must test against this polygon.
 */
export function deviceRectToWorldPolygon(
  view: View,
  width: number,
  height: number,
  rect: readonly [x0: number, y0: number, x1: number, y1: number],
): [[number, number], [number, number], [number, number], [number, number]] {
  const left = Math.min(rect[0], rect[2]);
  const right = Math.max(rect[0], rect[2]);
  const top = Math.min(rect[1], rect[3]);
  const bottom = Math.max(rect[1], rect[3]);
  const at = (x: number, y: number): [number, number] => deviceToWorld(view, width, height, [x, y]);
  return [at(left, bottom), at(right, bottom), at(right, top), at(left, top)];
}
