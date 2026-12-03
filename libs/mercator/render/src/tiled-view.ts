import { cellBounds, cellKey, childNode } from './cells';
import type { TiledFrame } from './renderer';
import { standIn, type ViewIndex, type ViewPlan } from './view-tiles';

/**
 * A page's tiled view of a layout (D33, PRD §5.17, S17): which cells' scenes and which rasters it holds, what a view's
 * plan lacks, the frame that draws what it holds, and what goes when it holds too much. It decides; the page uploads what
 * its worker sends, and the evictor drops what this lets go.
 */

/** How much a page holds: the cells' vertex data, and the rasters' textures. */
export interface ViewBudgets {
  vertexBytes: number;
  rasterBytes: number;
}

/** 256 MB of vertex data, and 128 MB of rasters: 512 colour images of 256 × 256 (§5.17). */
export const VIEW_BUDGETS: ViewBudgets = { vertexBytes: 256 * 2 ** 20, rasterBytes: 128 * 2 ** 20 };

/** What lets a cell's scene or a raster go: the renderer, as a rule. */
export interface ViewEvictor {
  deleteTileSet(key: string): void;
  deleteRaster(key: string): void;
}

/** The key of a cell's tile set: the cell's index in the view's index. */
export const cellSetKey = (cell: number): string => `c${cell}`;

/** A view's frame, and what it lacks, nearest the view's centre first. */
export interface TiledViewFrame {
  frame: TiledFrame;
  missingCells: number[];
  /** The rasters by `cellKey`. */
  missingRasters: string[];
}

interface Held {
  bytes: number;
  /** The frame that last drew it. */
  used: number;
  /** The order it loaded in: of two drawn last in the same frame, the earlier goes first. */
  loaded: number;
}

type Square = readonly [number, number, number, number];

export class TiledView {
  private readonly cells = new Map<number, Held>();
  private readonly rasters = new Map<string, Held>();
  private frames = 0;
  private loads = 0;
  private cellBytes = 0;
  private imageBytes = 0;

  constructor(
    readonly index: ViewIndex,
    private readonly evictor: ViewEvictor,
    readonly budgets: ViewBudgets = VIEW_BUDGETS,
  ) {}

  /** The vertex data held. */
  get vertexBytes(): number {
    return this.cellBytes;
  }

  /** The rasters held. */
  get rasterBytes(): number {
    return this.imageBytes;
  }

  hasCell(cell: number): boolean {
    return this.cells.has(cell);
  }

  hasRaster(key: string): boolean {
    return this.rasters.has(key);
  }

  /** A cell's scene is held, as `cellSetKey(cell)`. */
  cellLoaded(cell: number, bytes: number): void {
    this.cellBytes += bytes - (this.cells.get(cell)?.bytes ?? 0);
    this.cells.set(cell, { bytes, used: this.frames, loaded: this.loads++ });
  }

  /** A raster is held, by its `cellKey`. */
  rasterLoaded(key: string, bytes: number): void {
    this.imageBytes += bytes - (this.rasters.get(key)?.bytes ?? 0);
    this.rasters.set(key, { bytes, used: this.frames, loaded: this.loads++ });
  }

  /**
   * The frame of a view's plan. A raster tile draws its raster; a vector tile draws its cells once they have all
   * loaded. Until then a raster tile shows its children's rasters if all are held, and either tile the part of its
   * nearest held ancestor raster that covers it, or what children it has. Then, over a budget, what was drawn longest
   * ago goes, never what this frame draws.
   */
  frame(plan: ViewPlan): TiledViewFrame {
    const frame = ++this.frames;
    const rasters: TiledFrame['rasters'][number][] = [];
    const squares: Square[] = [];
    const sets: string[] = [];
    const drawnCells = new Set<number>();
    const missingCells: number[] = [];
    const wanted = new Set<number>();
    const missingRasters: string[] = [];
    const held = (key: string) => this.rasters.has(key);
    const touch = (map: Map<unknown, Held>, key: unknown) => {
      const entry = map.get(key);
      if (entry !== undefined) entry.used = frame;
    };
    // Sharper first: on a zoom out, the children's rasters, when every one the index has is held; then the nearest held
    // ancestor's crop; then whichever children are held. A vector tile has no child rasters.
    const standInFor = (tile: ViewPlan['tiles'][number], square: Square) => {
      const children = [0, 1, 2, 3].map((c) => childNode(tile.node, c)).filter((node) => this.index.rasters.has(cellKey(node)));
      const heldChildren = children.filter((node) => held(cellKey(node)));
      const drawChildren = () => {
        for (const node of heldChildren) {
          const key = cellKey(node);
          touch(this.rasters, key);
          rasters.push({ key, square: cellBounds(node) });
        }
      };
      if (heldChildren.length > 0 && heldChildren.length === children.length) return drawChildren();
      const stand = standIn(tile.node, this.index, held);
      if (stand === null) return drawChildren();
      const key = cellKey(stand.node);
      touch(this.rasters, key);
      rasters.push({ key, square, crop: stand.crop });
    };

    for (const tile of plan.tiles) {
      const square = cellBounds(tile.node);
      if (tile.raster) {
        const key = cellKey(tile.node);
        if (this.rasters.has(key)) {
          touch(this.rasters, key);
          rasters.push({ key, square });
        } else {
          missingRasters.push(key);
          standInFor(tile, square);
        }
        continue;
      }
      const lacking = tile.cells.filter((cell) => !this.cells.has(cell));
      if (lacking.length === 0) {
        squares.push(square);
        for (const cell of tile.cells) {
          touch(this.cells, cell);
          if (drawnCells.has(cell)) continue;
          drawnCells.add(cell);
          sets.push(cellSetKey(cell));
        }
        continue;
      }
      for (const cell of lacking) {
        if (wanted.has(cell)) continue;
        wanted.add(cell);
        missingCells.push(cell);
      }
      // A held cell this tile waits with is still in use: it must not go before its neighbours load.
      for (const cell of tile.cells) touch(this.cells, cell);
      standInFor(tile, square);
    }

    this.cellBytes = this.evict(this.cells, this.cellBytes, this.budgets.vertexBytes, frame, (cell) => this.evictor.deleteTileSet(cellSetKey(cell)));
    this.imageBytes = this.evict(this.rasters, this.imageBytes, this.budgets.rasterBytes, frame, (key) => this.evictor.deleteRaster(key));
    return { frame: { rasters, vectors: { squares, sets } }, missingCells, missingRasters };
  }

  // Lets go of what was drawn longest ago, then loaded earliest, until within the budget; never what `frame` drew.
  private evict<K>(map: Map<K, Held>, bytes: number, budget: number, frame: number, drop: (key: K) => void): number {
    if (bytes <= budget) return bytes;
    const candidates = [...map].filter(([, held]) => held.used < frame).sort(([, a], [, b]) => a.used - b.used || a.loaded - b.loaded);
    for (const [key, held] of candidates) {
      if (bytes <= budget) break;
      map.delete(key);
      bytes -= held.bytes;
      drop(key);
    }
    return bytes;
  }
}
