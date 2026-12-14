import { Circle, LwPolyline, XY, XYZ, type Entity, type Layout, type Viewport } from '@mintplayer/mercator-cad';
import { sheetOf } from '@mintplayer/mercator-render';

// How a viewport's numbers map between the paper and the model (annotation PRD D9; as the render library reads them, `viewportViewOf` and
// `viewportPass`): a view's centre (group 12, 22) is counted in the turned system, relative to the target (17, 27, 37), so the model point
// at the middle of the frame is `target + R(-twist) * centre`. A positive twist turns the content counter-clockwise on paper, so a vector
// on the paper `d` is the model vector `R(-twist) * d * scale`. Every plan that pans, zooms, resizes or turns a view goes through here.

/** The sheet's millimetres per paper unit (1 when the sheet has no size); a view's scale counts paper in millimetres. */
export const mmPerUnitOf = (layout: Layout): number => (sheetOf(layout) as { readonly mmPerUnit?: number } | null)?.mmPerUnit ?? 1;

/** The model point at the middle of the view's frame. */
export function viewCentreOf(view: Pick<Viewport, 'viewCenter' | 'viewTarget' | 'twistAngle'>): [number, number] {
  const [c, s] = [Math.cos(view.twistAngle), Math.sin(view.twistAngle)];
  return [view.viewTarget.x + c * view.viewCenter.x + s * view.viewCenter.y, view.viewTarget.y - s * view.viewCenter.x + c * view.viewCenter.y];
}

/** Makes `point` of the model the middle of the view's frame, for the view's own twist. */
export function setViewCentre(view: Pick<Viewport, 'viewCenter' | 'viewTarget' | 'twistAngle'>, point: readonly [number, number]): void {
  const [c, s] = [Math.cos(view.twistAngle), Math.sin(view.twistAngle)];
  const [dx, dy] = [point[0] - view.viewTarget.x, point[1] - view.viewTarget.y];
  view.viewCenter = new XY(c * dx - s * dy, s * dx + c * dy);
}

/** The model vector of a vector on the paper: turned by minus the twist, times the scale (model units per paper unit). */
export function paperVectorToModel(twist: number, scale: number, dx: number, dy: number): [number, number] {
  const [c, s] = [Math.cos(twist), Math.sin(twist)];
  return [(c * dx + s * dy) * scale, (-s * dx + c * dy) * scale];
}

/** The model point under a point of the paper. */
export function paperToModel(view: Pick<Viewport, 'center' | 'height' | 'viewHeight' | 'viewCenter' | 'viewTarget' | 'twistAngle'>, paper: readonly [number, number]): [number, number] {
  const [cx, cy] = viewCentreOf(view);
  const [mx, my] = paperVectorToModel(view.twistAngle, view.viewHeight / view.height, paper[0] - view.center.x, paper[1] - view.center.y);
  return [cx + mx, cy + my];
}

/** Moves the shape that clips a view by a vector on the paper; false for a shape that no view is clipped by. */
export function moveBoundary(boundary: Entity, by: readonly [number, number]): boolean {
  return mapBoundary(boundary, (x, y) => [x + by[0], y + by[1]], 1);
}

/** Maps a boundary shape through a point map of the paper, a circle's radius by `radiusScale`; false for a shape of another kind. */
export function mapBoundary(boundary: Entity, map: (x: number, y: number) => readonly [number, number], radiusScale: number): boolean {
  if (boundary instanceof LwPolyline) {
    for (const vertex of boundary.vertices) {
      const [x, y] = map(vertex.location.x, vertex.location.y);
      vertex.location = new XY(x, y);
    }
    return true;
  }
  if (boundary instanceof Circle) {
    const [x, y] = map(boundary.center.x, boundary.center.y);
    boundary.center = new XYZ(x, y, boundary.center.z);
    boundary.radius *= radiusScale;
    return true;
  }
  return false;
}

/** Carries a frame's clip shape with the frame: from `from` (x0, y0, x1, y1) to `to`, the shape scaled with it (a circle by the smaller ratio, so it stays inside). */
export function carryBoundary(boundary: Entity, from: readonly [number, number, number, number], to: readonly [number, number, number, number]): boolean {
  const [fw, fh] = [from[2] - from[0], from[3] - from[1]];
  const [rx, ry] = [(to[2] - to[0]) / fw, (to[3] - to[1]) / fh];
  return mapBoundary(boundary, (x, y) => [to[0] + (x - from[0]) * rx, to[1] + (y - from[1]) * ry], Math.min(rx, ry));
}
