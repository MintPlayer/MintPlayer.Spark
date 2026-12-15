import { worldAt, type View } from '@mintplayer/mercator-render';

/** A rectangle of the drawing, `[minX, minY, maxX, maxY]`. */
export type WorldBox = readonly [number, number, number, number];

/** A drag, or two clicks, shorter than this in CSS pixels is no window. */
const MIN_PICK = 4;

export interface BoxPickCallbacks {
  /** The window while it is picked, in CSS pixels of the canvas, for the page to draw; null once it ends. */
  rectangle(rectangle: readonly [number, number, number, number] | null): void;
  /** The window, in the drawing, or null when the pick was cancelled or too small. Its listeners are gone by then. */
  done(box: WorldBox | null): void;
}

/** The part of the drawing a view shows now (annotation PRD D13: "the screen" as a plot's area). */
export function visibleBoxOf(view: View, canvas: HTMLCanvasElement): WorldBox {
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  const corners = [worldAt(view, canvas, [0, 0]), worldAt(view, canvas, [width, 0]), worldAt(view, canvas, [0, height]), worldAt(view, canvas, [width, height])];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * "Choose on the drawing" for a plot's window (annotation PRD D13): the user drags a window, or clicks two corners, and gets it
 * in the drawing's units. It changes no view. Returns what cancels it. A touch screen uses the two clicks.
 */
export function attachBoxPick(canvas: HTMLCanvasElement, getView: () => View, callbacks: BoxPickCallbacks): () => void {
  let first: { x: number; y: number } | null = null;
  let dragging: { pointerId: number } | null = null;
  let attached = true;
  const local = (e: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const end = (corners: [{ x: number; y: number }, { x: number; y: number }] | null): void => {
    if (!attached) return;
    attached = false;
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    let box: WorldBox | null = null;
    if (corners !== null) {
      const view = getView();
      const a = worldAt(view, canvas, [corners[0].x, corners[0].y]);
      const b = worldAt(view, canvas, [corners[1].x, corners[1].y]);
      box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    }
    callbacks.rectangle(null);
    callbacks.done(box);
  };
  const far = (a: { x: number; y: number }, b: { x: number; y: number }): boolean => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= MIN_PICK;
  const down = (e: PointerEvent): void => {
    if (dragging !== null) return;
    const p = local(e);
    if (first === null) {
      first = p;
      dragging = { pointerId: e.pointerId };
      canvas.setPointerCapture(e.pointerId);
      callbacks.rectangle([p.x, p.y, p.x, p.y]);
    } else {
      // The second click of the two-corner way.
      end(far(first, p) ? [first, p] : null);
    }
  };
  const move = (e: PointerEvent): void => {
    if (first === null) return;
    const p = local(e);
    callbacks.rectangle([first.x, first.y, p.x, p.y]);
  };
  const up = (e: PointerEvent): void => {
    if (dragging === null || e.pointerId !== dragging.pointerId || first === null) return;
    dragging = null;
    const p = local(e);
    // A drag ends the window; a click leaves the first corner and waits for the second.
    if (far(first, p)) end([first, p]);
  };
  const cancel = (): void => end(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return cancel;
}
