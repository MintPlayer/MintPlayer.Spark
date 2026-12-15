import { cellBounds, cellKey, FLOOR_LEVEL, ROOT_LEVEL, type CellNode } from './cells';
import { RASTER_SIZE, reaches, topNode, type RasterCell } from './rasters';
import { boxTouchesView, viewWorldBox } from './view-math';

/**
 * The tiles of a view (D33, PRD §5.17, S17). A view draws the nodes of one level: the one whose raster pixel spans one
 * to two of the screen's. Each node in view is a tile, drawn from its stored raster when it has one, else from the
 * vectors of the cells that reach it. A node without a raster draws at most T primitives of its own, so a frame of about
 * 40 tiles draws about 40T from the vectors, whatever the drawing's size.
 */

const SHIFT = 2 ** 39;

/** A layout's index as a view reads it: its cells, the nodes with a stored raster, its top node and its extent. */
export interface ViewIndex {
  cells: readonly RasterCell[];
  /** The nodes with a stored raster, by `cellKey`; a save's redraw adds and removes them (§5.36). */
  rasters: Set<string>;
  /** The smallest node that holds every box; null when no cell has a box. */
  top: CellNode | null;
  /** The cells' boxes together; null when no cell has one. */
  extent: [number, number, number, number] | null;
}

/** The index of a layout: its cells, and the keys of the nodes that have a stored raster. */
export function viewIndexOf(cells: readonly RasterCell[], rasters: Iterable<string>): ViewIndex {
  return { cells, rasters: new Set(rasters), top: topNode(cells), extent: extentOfCells(cells) };
}

/**
 * The cells' boxes together; null when no cell has one. A save that measures a cell again changes its box (annotation PRD
 * D32), and the page takes the index's extent anew from this.
 */
export function extentOfCells(cells: readonly RasterCell[]): [number, number, number, number] | null {
  let extent: [number, number, number, number] | null = null;
  for (const { box } of cells) {
    if (box === null) continue;
    if (extent === null) extent = [box[0], box[1], box[2], box[3]];
    else {
      extent[0] = Math.min(extent[0], box[0]);
      extent[1] = Math.min(extent[1], box[1]);
      extent[2] = Math.max(extent[2], box[2]);
      extent[3] = Math.max(extent[3], box[3]);
    }
  }
  return extent;
}

/**
 * What a view shows: its centre, the units per device pixel, its rotation (`View.rotation`) and its size in device
 * pixels.
 */
export interface ViewRect {
  x: number;
  y: number;
  pixel: number;
  rotation?: number;
  width: number;
  height: number;
}

/** A node in view. */
export interface ViewTile {
  node: CellNode;
  /** Drawn from its stored raster; otherwise from `cells`. */
  raster: boolean;
  /** The cells that reach it, as indices of the index's cells, when it is drawn from the vectors. */
  cells: number[];
  /** Their primitives. */
  primitives: number;
}

export interface ViewPlan {
  /** The level drawn: the view's, or the top node's when the view is above it. */
  level: number;
  /** The tiles, nearest the view's centre first, so their data is asked for first. */
  tiles: ViewTile[];
  /** Every cell a tile draws from the vectors, once, in index order. */
  cells: number[];
}

/** The level whose raster pixel spans one to two of the screen's: ⌈log₂(256 p)⌉, within the tree's levels. */
export function viewLevel(pixel: number): number {
  if (!(pixel > 0)) return FLOOR_LEVEL;
  return Math.min(ROOT_LEVEL, Math.max(FLOOR_LEVEL, Math.ceil(Math.log2(RASTER_SIZE * pixel))));
}

/**
 * The tiles of a view. Above the top node the view draws the top's level, its raster scaled down. A node in view that
 * nothing reaches is left out. `margin` is how far past its box a cell draws, in pixels (`rasterMargin`), as the
 * rasters were drawn.
 */
export function planView(index: ViewIndex, view: ViewRect, margin = 0): ViewPlan {
  const { top, extent } = index;
  const level = top === null ? viewLevel(view.pixel) : Math.min(viewLevel(view.pixel), top.level);
  if (top === null || extent === null) return { level, tiles: [], cells: [] };
  const side = 2 ** level;
  const pad = (margin * side) / RASTER_SIZE;
  // The view cut to where anything is drawn, so a view far above the drawing walks only the nodes that hold it.
  // A turned view is cut to its bounding box here, and each node is tested against the turned rectangle below.
  const seen = viewWorldBox(view, view.width, view.height);
  const x0 = Math.max(seen[0], extent[0] - pad);
  const y0 = Math.max(seen[1], extent[1] - pad);
  const x1 = Math.min(seen[2], extent[2] + pad);
  const y1 = Math.min(seen[3], extent[3] + pad);
  if (!(x0 < x1 && y0 < y1)) return { level, tiles: [], cells: [] };
  // A node only touching the view's edge is not in it.
  const ix0 = Math.floor((x0 + SHIFT) / side);
  const iy0 = Math.floor((y0 + SHIFT) / side);
  const ix1 = Math.ceil((x1 + SHIFT) / side) - 1;
  const iy1 = Math.ceil((y1 + SHIFT) / side) - 1;

  const tiles: (ViewTile & { distance: number })[] = [];
  const drawn = new Set<number>();
  for (let iy = iy0; iy <= iy1; iy++) {
    for (let ix = ix0; ix <= ix1; ix++) {
      const node: CellNode = { level, ix, iy };
      const square = cellBounds(node);
      if (!boxTouchesView(view, view.width, view.height, square)) continue;
      const distance = Math.hypot((square[0] + square[2]) / 2 - view.x, (square[1] + square[3]) / 2 - view.y);
      if (index.rasters.has(cellKey(node))) {
        tiles.push({ node, raster: true, cells: [], primitives: 0, distance });
        continue;
      }
      const cells: number[] = [];
      let primitives = 0;
      index.cells.forEach((cell, i) => {
        if (!reaches(cell.box, square, pad)) return;
        cells.push(i);
        primitives += cell.primitives;
        drawn.add(i);
      });
      if (cells.length > 0) tiles.push({ node, raster: false, cells, primitives, distance });
    }
  }
  tiles.sort((a, b) => a.distance - b.distance);
  return {
    level,
    tiles: tiles.map(({ distance: _, ...tile }) => tile),
    cells: [...drawn].sort((a, b) => a - b),
  };
}

/** The ancestor raster that stands in for a tile while its own data loads, and the part of it the tile covers. */
export interface StandIn {
  node: CellNode;
  /** The tile's square within the ancestor's, from 0 to 1: [minX, minY, maxX, maxY], y up. */
  crop: [number, number, number, number];
}

/**
 * The nearest ancestor with a raster, up to the top node; null when none has one. `has` narrows "has a raster" to, say,
 * the rasters a page holds.
 */
export function standIn(node: CellNode, index: ViewIndex, has: (key: string) => boolean = (key) => index.rasters.has(key)): StandIn | null {
  const highest = index.top?.level ?? ROOT_LEVEL;
  for (let level = node.level + 1; level <= highest; level++) {
    const scale = 2 ** (level - node.level);
    const ancestor: CellNode = { level, ix: Math.floor(node.ix / scale), iy: Math.floor(node.iy / scale) };
    if (!has(cellKey(ancestor))) continue;
    const a = cellBounds(ancestor);
    const n = cellBounds(node);
    const size = a[2] - a[0];
    return { node: ancestor, crop: [(n[0] - a[0]) / size, (n[1] - a[1]) / size, (n[2] - a[0]) / size, (n[3] - a[1]) / size] };
  }
  return null;
}
