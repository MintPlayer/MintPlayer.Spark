import { worldAt, type View } from '@mintplayer/mercator-render';

/** A click shorter than this far from where it started, in CSS pixels, is a click and not a pan. */
const MAX_DRIFT = 6;

/**
 * "Pick on the drawing" for a cursor's hot spot (docs/mercator_image_icon_export_PRD.md D7): the user clicks one point and gets it in the
 * drawing's units. It changes no view, as `attachBoxPick` for a plot's window does not. Returns what cancels it (the pick then ends with null).
 * `done` is called once, with its listeners already gone.
 */
export function attachPointPick(canvas: HTMLCanvasElement, getView: () => View, done: (world: readonly [number, number] | null) => void): () => void {
  let attached = true;
  let start: { x: number; y: number; id: number } | null = null;
  const local = (e: PointerEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const end = (at: { x: number; y: number } | null): void => {
    if (!attached) return;
    attached = false;
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    if (at === null) done(null);
    else {
      const world = worldAt(getView(), canvas, [at.x, at.y]);
      done([world[0], world[1]]);
    }
  };
  const down = (e: PointerEvent): void => {
    start = { ...local(e), id: e.pointerId };
  };
  const up = (e: PointerEvent): void => {
    if (start === null || e.pointerId !== start.id) return;
    const at = local(e);
    const far = Math.max(Math.abs(at.x - start.x), Math.abs(at.y - start.y)) > MAX_DRIFT;
    start = null;
    if (!far) end(at);
  };
  const cancel = (): void => end(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  return cancel;
}
