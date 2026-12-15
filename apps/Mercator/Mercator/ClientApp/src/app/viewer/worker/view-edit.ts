import { XYZ, type Viewport } from '@mintplayer/mercator-cad';
import { moveBoundary, resizeView, setViewCentre, viewCentreOf, zoomThroughView, type PlanRefusal } from '@mintplayer/mercator-snap';
import type { ViewEdit } from '../sheets/sheet-info';

// A view edited by hand (annotation PRD D9; M5), apart from the worker's plumbing so a spec can run it on a bare viewport. It has no
// arithmetic of its own: the page sends the state the gesture ended in, and this turns it into the snap library's operations on the view
// as it is in the document now (move, resize, zoom through, centre), so a view is changed by one set of rules.

const close = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The paper point of the new frame that did not move in a resize: the edge two frames share, else the middle. */
function anchorOf(was: readonly [number, number, number, number], box: readonly [number, number, number, number]): [number, number] {
  const pick = (a0: number, a1: number, b0: number, b1: number): number => (close(a0, b0) ? b0 : close(a1, b1) ? b1 : (b0 + b1) / 2);
  return [pick(was[0], was[2], box[0], box[2]), pick(was[1], was[3], box[1], box[3])];
}

/**
 * A view as the user left it by hand: its frame, and what it shows (D9). A locked view refuses a change of what it shows, as AutoCAD's
 * display lock does; its frame it takes. A clipped view's clip moves and is scaled with its frame.
 */
export function applyViewEdit(viewport: Viewport, edit: ViewEdit): PlanRefusal | null {
  const [w, h] = [edit.box[2] - edit.box[0], edit.box[3] - edit.box[1]];
  if (!(w > 1e-6) || !(h > 1e-6)) return { refused: 'small' };
  if (!(edit.scale > 0) || !Number.isFinite(edit.scale) || !Number.isFinite(edit.centre[0]) || !Number.isFinite(edit.centre[1])) return { refused: 'scale' };
  if (edit.show && (viewport.status & 16384) !== 0) return { refused: 'locked' };
  const was: [number, number, number, number] = [viewport.center.x - viewport.width / 2, viewport.center.y - viewport.height / 2, viewport.center.x + viewport.width / 2, viewport.center.y + viewport.height / 2];
  const sameSize = close(w, viewport.width) && close(h, viewport.height);
  if (sameSize) {
    // A move: the frame and its clip go by the same vector, what it shows stays.
    const by: [number, number] = [(edit.box[0] + edit.box[2]) / 2 - viewport.center.x, (edit.box[1] + edit.box[3]) / 2 - viewport.center.y];
    if (viewport.boundary !== null && !moveBoundary(viewport.boundary, by)) return { refused: 'boundary' };
    viewport.center = new XYZ(viewport.center.x + by[0], viewport.center.y + by[1], viewport.center.z);
  } else if (!resizeView(viewport, edit.box, anchorOf(was, edit.box))) return { refused: 'small' };
  if (edit.twist !== undefined && Number.isFinite(edit.twist)) viewport.twistAngle = edit.twist;
  if (!edit.show && edit.twist === undefined) return null;
  // What it shows: zoom about the middle of the frame (the model point there stays), then put the wanted point there.
  const factor = viewport.viewHeight / (viewport.height * edit.scale);
  if (!close(factor, 1) && !zoomThroughView(viewport, factor, [viewport.center.x, viewport.center.y])) return { refused: 'locked' };
  const [cx, cy] = viewCentreOf(viewport);
  if (!close(cx, edit.centre[0]) || !close(cy, edit.centre[1]) || edit.twist !== undefined) setViewCentre(viewport, edit.centre);
  return null;
}
