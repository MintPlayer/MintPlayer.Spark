import { Circle, LwPolyline, Viewport, XY, XYZ } from '@mintplayer/mercator-cad';
import type { PlanRefusal } from '@mintplayer/mercator-snap';
import type { ViewEdit } from '../sheets/sheet-info';

// A view edited by hand (annotation PRD D9; M5), apart from the worker's plumbing so a spec can run it on a bare viewport.

/** Moves a boundary shape of a view by a vector; false for a shape that no view is clipped by. */
function moveBoundary(boundary: NonNullable<Viewport['boundary']>, by: readonly [number, number]): boolean {
  if (boundary instanceof LwPolyline) {
    for (const vertex of boundary.vertices) vertex.location = new XY(vertex.location.x + by[0], vertex.location.y + by[1]);
    return true;
  }
  if (boundary instanceof Circle) {
    boundary.center = new XYZ(boundary.center.x + by[0], boundary.center.y + by[1], boundary.center.z);
    return true;
  }
  return false;
}

/**
 * A view as the user left it by hand: its frame, and what it shows (D9). The render library's reading of a viewport is the model: its
 * centre is the model point at the frame's middle, turned by the twist. A locked view refuses a change of what it shows, as AutoCAD's
 * display lock does; its frame it takes. A clipped view moves, but is not resized (its clip would have to be redrawn).
 */
export function applyViewEdit(viewport: Viewport, edit: ViewEdit): PlanRefusal | null {
  const [w, h] = [edit.box[2] - edit.box[0], edit.box[3] - edit.box[1]];
  if (!(w > 1e-6) || !(h > 1e-6)) return { refused: 'small' };
  if (!(edit.scale > 0) || !Number.isFinite(edit.scale) || !Number.isFinite(edit.centre[0]) || !Number.isFinite(edit.centre[1])) return { refused: 'scale' };
  if (edit.show && (viewport.status & 16384) !== 0) return { refused: 'locked' };
  const [cx, cy] = [(edit.box[0] + edit.box[2]) / 2, (edit.box[1] + edit.box[3]) / 2];
  if (viewport.boundary !== null) {
    if (Math.abs(w - viewport.width) > 1e-9 * Math.max(1, w) || Math.abs(h - viewport.height) > 1e-9 * Math.max(1, h)) return { refused: 'boundary' };
    if (!moveBoundary(viewport.boundary, [cx - viewport.center.x, cy - viewport.center.y])) return { refused: 'boundary' };
  }
  viewport.width = w;
  viewport.height = h;
  viewport.center = new XYZ(cx, cy, viewport.center.z);
  viewport.viewHeight = h * edit.scale;
  if (edit.twist !== undefined && Number.isFinite(edit.twist)) viewport.twistAngle = edit.twist;
  // The view centre is in the turned system, which `viewportViewOf` reads back as target + R(-twist) · centre.
  const [c, s] = [Math.cos(viewport.twistAngle), Math.sin(viewport.twistAngle)];
  const [dx, dy] = [edit.centre[0] - viewport.viewTarget.x, edit.centre[1] - viewport.viewTarget.y];
  viewport.viewCenter = new XY(c * dx - s * dy, s * dx + c * dy);
  return null;
}
