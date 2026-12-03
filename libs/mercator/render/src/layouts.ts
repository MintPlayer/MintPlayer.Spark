import { ViewportStatusFlags, type BlockRecord, type Layout, type Viewport } from '@mintplayer/mercator-cad';
import type { TiledPass, View } from './renderer';
import type { ViewRect } from './view-tiles';

/** A layout's tab (PRD §5.23): its name, and its block record's handle, as the server names its cells and rasters. */
export interface LayoutTab {
  name: string;
  owner: string;
  model: boolean;
}

/**
 * The layouts as AutoCAD's tabs: model space first, then the paper layouts by their tab order. A layout's block is its
 * `associatedBlock`, or else the block record whose `layoutHandle` names it: a DXF's layouts keep none (§5.23, measured
 * on the kept DXF). A layout with neither has no tab.
 */
export function layoutTabsOf(layouts: readonly Layout[], blocks: readonly BlockRecord[]): LayoutTab[] {
  const byLayout = new Map(blocks.filter((block) => block.layoutHandle !== 0).map((block) => [block.layoutHandle, block]));
  return layouts
    .map((layout) => ({ layout, block: layout.associatedBlock ?? byLayout.get(layout.handle) ?? null, model: !layout.isPaperSpace() }))
    .filter((tab): tab is { layout: Layout; block: BlockRecord; model: boolean } => tab.block !== null)
    .sort((a, b) => Number(b.model) - Number(a.model) || a.layout.tabOrder - b.layout.tabOrder)
    .map(({ layout, block, model }) => ({ name: layout.name, owner: block.handle.toString(16).toUpperCase(), model }));
}

/** What a viewport shows (§5.23): its rectangle on paper, and the model view in it. */
export interface ViewportView {
  /** The rectangle in paper units: [minX, minY, maxX, maxY]. */
  box: [number, number, number, number];
  /** The model point at the rectangle's centre. */
  centre: [number, number];
  /** Model units per paper unit. */
  scale: number;
  /** The layers it freezes (VPFREEZE), by name. */
  frozenLayers: string[];
  /** It has a twist, which the viewer does not show. */
  twisted: boolean;
}

/** The paper space's own viewport (ID 1), which shows the sheet, not model space. */
const PAPER_VIEWPORT_ID = 1;

/**
 * A viewport's view of model space, or null for one the viewer does not show (§5.23): the paper space's own, one that
 * is off, one without size, and one that looks other than straight down. Its centre is in its display coordinates,
 * whose origin is its target.
 */
export function viewportViewOf(viewport: Viewport): ViewportView | null {
  if (viewport.id() === PAPER_VIEWPORT_ID) return null;
  if (viewport.activeStatus <= 0 || (viewport.status & ViewportStatusFlags.ViewportOff) !== 0) return null;
  if (!(viewport.width > 0 && viewport.height > 0 && viewport.viewHeight > 0)) return null;
  const { x, y, z } = viewport.viewDirection;
  if (x !== 0 || y !== 0 || z < 0) return null;
  const halfW = viewport.width / 2;
  const halfH = viewport.height / 2;
  return {
    box: [viewport.center.x - halfW, viewport.center.y - halfH, viewport.center.x + halfW, viewport.center.y + halfH],
    centre: [viewport.viewTarget.x + viewport.viewCenter.x, viewport.viewTarget.y + viewport.viewCenter.y],
    scale: viewport.viewHeight / viewport.height,
    frozenLayers: viewport.frozenLayers.map((layer) => layer.name),
    twisted: viewport.twistAngle !== 0,
  };
}

/**
 * How model space is drawn through a viewport, at a paper view on a canvas of `width` × `height` device pixels (§5.23):
 * the part of the viewport on screen to plan, and the pass, whose view is for the whole canvas and whose scissor is that
 * part. Null when the viewport is off screen. The canvas's own viewport is never resized, so a viewport larger than the
 * GPU's largest viewport still draws.
 */
export function viewportPass(viewport: ViewportView, paper: View, width: number, height: number): { plan: ViewRect; pass: TiledPass } | null {
  // The rectangle in device pixels from the bottom left, as the scissor counts.
  const left = (viewport.box[0] - paper.x) / paper.pixel + width / 2;
  const right = (viewport.box[2] - paper.x) / paper.pixel + width / 2;
  const bottom = (viewport.box[1] - paper.y) / paper.pixel + height / 2;
  const top = (viewport.box[3] - paper.y) / paper.pixel + height / 2;
  const x0 = Math.max(0, Math.floor(left));
  const y0 = Math.max(0, Math.floor(bottom));
  const x1 = Math.min(width, Math.ceil(right));
  const y1 = Math.min(height, Math.ceil(top));
  if (x1 <= x0 || y1 <= y0) return null;
  const pixel = paper.pixel * viewport.scale;
  // The model view of the whole canvas that puts the viewport's centre at its rectangle's centre.
  const view = {
    x: viewport.centre[0] - ((left + right) / 2 - width / 2) * pixel,
    y: viewport.centre[1] - ((bottom + top) / 2 - height / 2) * pixel,
    pixel,
  };
  const plan = {
    x: view.x + ((x0 + x1) / 2 - width / 2) * pixel,
    y: view.y + ((y0 + y1) / 2 - height / 2) * pixel,
    pixel,
    width: x1 - x0,
    height: y1 - y0,
  };
  return { plan, pass: { view, scissor: [x0, y0, x1 - x0, y1 - y0] } };
}
