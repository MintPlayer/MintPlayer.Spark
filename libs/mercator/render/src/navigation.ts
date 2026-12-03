import type { CadDocument } from '@mintplayer/mercator-cad';
import type { View } from './renderer';

/** How much more than the box a fitted view shows (PRD §5.22): 5 % to spare. */
export const FIT_MARGIN = 1.05;

/**
 * The view that shows a box whole in a canvas of `width` × `height` device pixels: centred on it, at the scale of its
 * tighter side, with 5 % to spare. Zoom extents, the zoom window and named views all fit this way (§5.22).
 */
export function fitView(box: readonly number[], width: number, height: number): View {
  const pixel = Math.max((box[2] - box[0]) / width, (box[3] - box[1]) / height, 1e-6) * FIT_MARGIN;
  return { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, pixel };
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
    const cx = view.target.x + view.center.x;
    const cy = view.target.y + view.center.y;
    views.push({
      name: view.name,
      box: [cx - view.width / 2, cy - view.height / 2, cx + view.width / 2, cy + view.height / 2],
      twisted: view.angle !== 0,
    });
  }
  return views;
}
