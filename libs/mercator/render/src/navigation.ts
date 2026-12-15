import type { CadDocument } from '@mintplayer/mercator-cad';
import type { View } from './renderer';

/** How much more than the box a fitted view shows (PRD §5.22): 5 % to spare. */
export const FIT_MARGIN = 1.05;

/**
 * The view that shows a box whole in a canvas of `width` × `height` device pixels: centred on it, at the scale of its
 * tighter side, with 5 % to spare. Zoom extents, the zoom window and named views all fit this way (§5.22). Under a
 * turned view (`rotation`, styles PRD D9) the box is fitted in the turned screen, so its corners may reach further.
 */
export function fitView(box: readonly number[], width: number, height: number, rotation = 0): View {
  if (rotation !== 0) {
    return fitPoints([[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]], width, height, rotation);
  }
  const pixel = Math.max((box[2] - box[0]) / width, (box[3] - box[1]) / height, 1e-6) * FIT_MARGIN;
  return { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, pixel };
}

/**
 * The view, turned by `rotation`, that shows these points whole. A zoom window's polygon under a turned view is a
 * rectangle of the screen, and it fits as one.
 */
export function fitPoints(points: readonly (readonly [number, number])[], width: number, height: number, rotation: number): View {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  // Measured from the first point, so a Lambert magnitude does not eat the precision.
  const [ox, oy] = points[0];
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (const [x, y] of points) {
    const u = (x - ox) * c + (y - oy) * s;
    const v = -(x - ox) * s + (y - oy) * c;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const pixel = Math.max((u1 - u0) / width, (v1 - v0) / height, 1e-6) * FIT_MARGIN;
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2;
  const view: View = { x: ox + u * c - v * s, y: oy + u * s + v * c, pixel };
  return rotation === 0 ? view : { ...view, rotation };
}

/** Whether any of a box is on screen: the canvas of `width` × `height` device pixels, as the view shows the drawing on it. */
export function boxInView(view: View, box: readonly number[], width: number, height: number): boolean {
  const c = Math.cos(view.rotation ?? 0);
  const s = Math.sin(view.rotation ?? 0);
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => [x - view.x, y - view.y]);
  const across = corners.map(([x, y]) => (x * c + y * s) / view.pixel);
  const up = corners.map(([x, y]) => (-x * s + y * c) / view.pixel);
  return Math.min(...across) <= width / 2 && Math.max(...across) >= -width / 2 && Math.min(...up) <= height / 2 && Math.max(...up) >= -height / 2;
}

/** A named view of model space (the VIEW table, §5.22): its name and the box it shows. */
export interface NamedView {
  name: string;
  box: [number, number, number, number];
  /** It has a twist, which the viewer does not show: it shows its centre and size, unrotated. */
  twisted: boolean;
}

/** A VIEW's flag for a paper-space view: DXF code 70 bit 1, and DWG's "pspace" bit as the reader stores it. */
const PAPER_SPACE_VIEW = 1;

/**
 * The drawing's named views of model space, or of paper space for the layouts' tabs (§5.23), that look straight down
 * (§5.22), in the table's order. A view's centre is in its display coordinates, whose origin is its target. A view that
 * looks another way cannot be shown in 2D.
 */
export function namedViewsOf(document: CadDocument, space: 'model' | 'paper' = 'model'): NamedView[] {
  const views: NamedView[] = [];
  for (const view of document.views.entries()) {
    if (((view.flags & PAPER_SPACE_VIEW) !== 0) !== (space === 'paper')) continue;
    const { x, y, z } = view.direction;
    // Straight down is along +Z; a direction left at zero was never set, and is a plan view too.
    if (x !== 0 || y !== 0 || z < 0) continue;
    // The center is in the view's turned system (DXF display coordinates): the target plus the center turned back by the twist.
    const [c, s] = view.angle === 0 ? [1, 0] : [Math.cos(view.angle), Math.sin(view.angle)];
    const cx = view.target.x + c * view.center.x + s * view.center.y;
    const cy = view.target.y - s * view.center.x + c * view.center.y;
    views.push({
      name: view.name,
      box: [cx - view.width / 2, cy - view.height / 2, cx + view.width / 2, cy + view.height / 2],
      twisted: view.angle !== 0,
    });
  }
  return views;
}
