import { fitView } from './navigation';
import type { View } from './renderer';

/** Where a canvas's view is kept: the renderer's, or a page's own. */
export interface ViewHolder {
  getView(): View;
  setView(view: View): void;
}

// What the gestures read of a canvas and its events. In these terms, not the DOM's, so the package still compiles in a
// worker, which imports it whole.
interface PointerLike {
  pointerId: number;
  clientX: number;
  clientY: number;
}

interface WheelLike {
  clientX: number;
  clientY: number;
  deltaY: number;
  preventDefault(): void;
}

export interface GestureCanvas {
  width: number;
  height: number;
  getBoundingClientRect(): { left: number; top: number };
  setPointerCapture(pointerId: number): void;
  addEventListener(type: 'wheel', listener: (e: WheelLike) => void, options?: { passive: boolean }): void;
  addEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerleave', listener: (e: PointerLike) => void): void;
  removeEventListener(type: 'wheel', listener: (e: WheelLike) => void): void;
  removeEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerleave', listener: (e: PointerLike) => void): void;
}

/** A canvas's size in device pixels: what turns its CSS pixels into the drawing's coordinates. */
type CanvasSize = Pick<GestureCanvas, 'width' | 'height'>;

const pixelRatio = (): number => (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;

/** The drawing's point under a CSS pixel of the canvas, from its top left. */
export function worldAt(view: View, canvas: CanvasSize, css: readonly [number, number]): [number, number] {
  const ratio = pixelRatio();
  return [view.x + (css[0] * ratio - canvas.width / 2) * view.pixel, view.y - (css[1] * ratio - canvas.height / 2) * view.pixel];
}

/** Where a point of the drawing is on the canvas, in CSS pixels from its top left. */
export function cssAt(view: View, canvas: CanvasSize, world: readonly [number, number]): [number, number] {
  const ratio = pixelRatio();
  return [((world[0] - view.x) / view.pixel + canvas.width / 2) / ratio, ((view.y - world[1]) / view.pixel + canvas.height / 2) / ratio];
}

export interface GestureOptions {
  /** The closest and the farthest a view goes, in units per device pixel. */
  minPixel?: number;
  maxPixel?: number;
}

/**
 * Pans and zooms a canvas's view by hand: the wheel zooms about the cursor, one pointer pans, two pointers pinch, and
 * the world point under them stays put. `changed` follows every move. Returns what takes the gestures off again.
 */
export function attachViewGestures(canvas: GestureCanvas, holder: ViewHolder, changed: () => void, options: GestureOptions = {}): () => void {
  const minPixel = options.minPixel ?? 1e-5;
  const maxPixel = options.maxPixel ?? 1000;
  const devicePixelRatio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;
  const pointers = new Map<number, { x: number; y: number }>();
  const world = (view: View, px: number, py: number): [number, number] => [
    view.x + (px * devicePixelRatio - canvas.width / 2) * view.pixel,
    view.y - (py * devicePixelRatio - canvas.height / 2) * view.pixel,
  ];
  const zoomAbout = (px: number, py: number, factor: number): void => {
    const view = holder.getView();
    const [wx, wy] = world(view, px, py);
    const pixel = Math.min(maxPixel, Math.max(minPixel, view.pixel * factor));
    holder.setView({ x: wx - (px * devicePixelRatio - canvas.width / 2) * pixel, y: wy + (py * devicePixelRatio - canvas.height / 2) * pixel, pixel });
  };
  const local = (e: PointerLike | WheelLike): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const wheel = (e: WheelLike): void => {
    e.preventDefault();
    const p = local(e);
    zoomAbout(p.x, p.y, Math.exp(e.deltaY * 0.0015));
    changed();
  };
  const down = (e: PointerLike): void => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
  };
  const move = (e: PointerLike): void => {
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const next = local(e);
    if (pointers.size === 1) {
      const view = holder.getView();
      holder.setView({ ...view, x: view.x - (next.x - previous.x) * devicePixelRatio * view.pixel, y: view.y + (next.y - previous.y) * devicePixelRatio * view.pixel });
    } else if (pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      if (before > 0 && after > 0) zoomAbout((next.x + other.x) / 2, (next.y + other.y) / 2, before / after);
    }
    pointers.set(e.pointerId, next);
    changed();
  };
  const up = (e: PointerLike): void => {
    pointers.delete(e.pointerId);
  };
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  return () => {
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', up);
  };
}

/** A point on the canvas: in CSS pixels from its top left, and in the drawing. */
export interface PickedPoint {
  css: [number, number];
  world: [number, number];
}

export interface PointPickerCallbacks {
  /** A click: one pointer, pressed and released within `PICK_SLOP`. */
  pick(point: PickedPoint): void;
  /** The cursor at every move, in the view as that move left it; null once it leaves the canvas. */
  hover(point: PickedPoint | null): void;
}

/** A press that moves further than this, in CSS pixels, is a drag: it pans, and picks nothing (§5.24). */
export const PICK_SLOP = 4;

/**
 * Picks points on a canvas for the measuring tools (PRD §5.24), beside the view gestures: a click picks, while a drag
 * still pans, a pinch zooms, and the wheel zooms. Attach it after the gestures, so a move reads the view the move left.
 * Returns what takes it off again.
 */
export function attachPointPicker(canvas: GestureCanvas, holder: ViewHolder, callbacks: PointPickerCallbacks): () => void {
  const pressed = new Map<number, { x: number; y: number; far: boolean }>();
  // A press is a click while it is the only one, from its start to its end.
  let pinched = false;
  const at = (e: PointerLike): PickedPoint => {
    const rect = canvas.getBoundingClientRect();
    const css: [number, number] = [e.clientX - rect.left, e.clientY - rect.top];
    return { css, world: worldAt(holder.getView(), canvas, css) };
  };
  const down = (e: PointerLike): void => {
    const { css } = at(e);
    pressed.set(e.pointerId, { x: css[0], y: css[1], far: false });
    if (pressed.size > 1) pinched = true;
  };
  const move = (e: PointerLike): void => {
    const point = at(e);
    const press = pressed.get(e.pointerId);
    if (press && Math.max(Math.abs(point.css[0] - press.x), Math.abs(point.css[1] - press.y)) > PICK_SLOP) press.far = true;
    callbacks.hover(point);
  };
  const up = (e: PointerLike): void => {
    const press = pressed.get(e.pointerId);
    pressed.delete(e.pointerId);
    if (press === undefined) return;
    const point = at(e);
    const far = press.far || Math.max(Math.abs(point.css[0] - press.x), Math.abs(point.css[1] - press.y)) > PICK_SLOP;
    if (!far && !pinched) callbacks.pick(point);
    if (pressed.size === 0) pinched = false;
  };
  const cancel = (e: PointerLike): void => {
    pressed.delete(e.pointerId);
    if (pressed.size === 0) pinched = false;
  };
  const leave = (): void => callbacks.hover(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('pointerleave', leave);
  return () => {
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('pointerleave', leave);
  };
}

/** A zoom window's rectangle in CSS pixels from the canvas's top left, as dragged: [x0, y0, x1, y1]. */
export type ZoomWindowRectangle = readonly [x0: number, y0: number, x1: number, y1: number];

export interface ZoomWindowCallbacks {
  /** The window while it is dragged, for the page to draw; null once it ends. */
  rectangle(rectangle: ZoomWindowRectangle | null): void;
  /** The window ended: fitted, too small, or cancelled. Its listeners are gone by then. */
  done(): void;
}

/** A drag shorter than this, in CSS pixels, is no window (§5.22). */
export const ZOOM_WINDOW_MIN_DRAG = 4;

/**
 * Zoom window, as AutoCAD's `ZOOM W` (PRD §5.22): the next drag draws a window, and releasing it fits the view to the
 * window. One window per call; the page turns its view gestures off meanwhile. Returns what cancels it.
 */
export function attachZoomWindow(canvas: GestureCanvas, holder: ViewHolder, callbacks: ZoomWindowCallbacks): () => void {
  const devicePixelRatio = (globalThis as { devicePixelRatio?: number }).devicePixelRatio ?? 1;
  let start: { x: number; y: number; pointerId: number } | null = null;
  let attached = true;
  const local = (e: PointerLike): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const world = (view: View, p: { x: number; y: number }): [number, number] => [
    view.x + (p.x * devicePixelRatio - canvas.width / 2) * view.pixel,
    view.y - (p.y * devicePixelRatio - canvas.height / 2) * view.pixel,
  ];
  const end = (window: [{ x: number; y: number }, { x: number; y: number }] | null): void => {
    if (!attached) return;
    attached = false;
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    if (window !== null) {
      const view = holder.getView();
      const [ax, ay] = world(view, window[0]);
      const [bx, by] = world(view, window[1]);
      holder.setView(fitView([Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)], canvas.width, canvas.height));
    }
    callbacks.rectangle(null);
    callbacks.done();
  };
  const down = (e: PointerLike): void => {
    if (start !== null) return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    start = { ...p, pointerId: e.pointerId };
    callbacks.rectangle([p.x, p.y, p.x, p.y]);
  };
  const move = (e: PointerLike): void => {
    if (start === null || e.pointerId !== start.pointerId) return;
    const p = local(e);
    callbacks.rectangle([start.x, start.y, p.x, p.y]);
  };
  const up = (e: PointerLike): void => {
    if (start === null || e.pointerId !== start.pointerId) return;
    const p = local(e);
    const far = Math.max(Math.abs(p.x - start.x), Math.abs(p.y - start.y)) >= ZOOM_WINDOW_MIN_DRAG;
    end(far ? [start, p] : null);
  };
  const cancel = (): void => end(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return cancel;
}
