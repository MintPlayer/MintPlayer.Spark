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
  addEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', listener: (e: PointerLike) => void): void;
  removeEventListener(type: 'wheel', listener: (e: WheelLike) => void): void;
  removeEventListener(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', listener: (e: PointerLike) => void): void;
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
