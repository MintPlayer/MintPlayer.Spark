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
  /** The cells the frame draws as vectors, by their number in the index: what the page asks snaps for (§5.24). */
  drawnCells: number[];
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
  private frameCount = 0;
  private loads = 0;
  private cellBytes = 0;
  private imageBytes = 0;

  /**
   * `prefix` goes before every key the renderer sees (the frame's and the evictor's), so the views of two layouts can
   * share one renderer (§5.23). The worker's names, `missingRasters` and the keys given to `rasterLoaded`, go without.
   */
  constructor(
    readonly index: ViewIndex,
    private readonly evictor: ViewEvictor,
    readonly budgets: ViewBudgets = VIEW_BUDGETS,
    readonly prefix = '',
  ) {}

  /** A cell's tile set, as the renderer holds it. */
  setKey(cell: number): string {
    return this.prefix + cellSetKey(cell);
  }

  /** A raster, as the renderer holds it, from its `cellKey`. */
  rasterKey(key: string): string {
    return this.prefix + key;
  }

  /** Lets go of everything it holds: its layout's tab closed (§5.23). */
  release(): void {
    for (const cell of this.cells.keys()) this.evictor.deleteTileSet(this.setKey(cell));
    for (const key of this.rasters.keys()) this.evictor.deleteRaster(this.rasterKey(key));
    this.cells.clear();
    this.rasters.clear();
    this.cellBytes = 0;
    this.imageBytes = 0;
  }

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
    this.cells.set(cell, { bytes, used: this.frameCount, loaded: this.loads++ });
  }

  /** A raster is held, by its `cellKey`. */
  rasterLoaded(key: string, bytes: number): void {
    this.imageBytes += bytes - (this.rasters.get(key)?.bytes ?? 0);
    this.rasters.set(key, { bytes, used: this.frameCount, loaded: this.loads++ });
  }

  /**
   * A raster drawn again after a save, or removed (§5.36), by its `cellKey`: the one held goes, so the next frame asks
   * for it anew, and the index says whether one is stored. Without one, its tile draws from its cells.
   */
  rasterChanged(key: string, stored: boolean): void {
    const held = this.rasters.get(key);
    if (held !== undefined) {
      this.evictor.deleteRaster(this.rasterKey(key));
      this.imageBytes -= held.bytes;
      this.rasters.delete(key);
    }
    if (stored) this.index.rasters.add(key);
    else this.index.rasters.delete(key);
  }

  /**
   * The frame of a view's plan. A raster tile draws its raster; a vector tile draws its cells once they have all
   * loaded. Until then a raster tile shows its children's rasters if all are held, and either tile the part of its
   * nearest held ancestor raster that covers it, or what children it has. Then, over a budget, what was drawn longest
   * ago goes, never what this frame draws.
   */
  frame(plan: ViewPlan): TiledViewFrame {
    return this.frames([plan])[0];
  }

  /**
   * The frames of several plans drawn in one frame, as a layout's viewports show model space (§5.23): nothing any of
   * them draws goes, and what goes, goes once, after all of them.
   */
  frames(plans: readonly ViewPlan[]): TiledViewFrame[] {
    const frame = ++this.frameCount;
    const frames = plans.map((plan) => this.planned(plan, frame));
    this.cellBytes = this.evict(this.cells, this.cellBytes, this.budgets.vertexBytes, frame, (cell) => this.evictor.deleteTileSet(this.setKey(cell)));
    this.imageBytes = this.evict(this.rasters, this.imageBytes, this.budgets.rasterBytes, frame, (key) => this.evictor.deleteRaster(this.rasterKey(key)));
    return frames;
  }

  private planned(plan: ViewPlan, frame: number): TiledViewFrame {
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
          rasters.push({ key: this.rasterKey(key), square: cellBounds(node) });
        }
      };
      if (heldChildren.length > 0 && heldChildren.length === children.length) return drawChildren();
      const stand = standIn(tile.node, this.index, held);
      if (stand === null) return drawChildren();
      const key = cellKey(stand.node);
      touch(this.rasters, key);
      rasters.push({ key: this.rasterKey(key), square, crop: stand.crop });
    };

    for (const tile of plan.tiles) {
      const square = cellBounds(tile.node);
      if (tile.raster) {
        const key = cellKey(tile.node);
        if (this.rasters.has(key)) {
          touch(this.rasters, key);
          rasters.push({ key: this.rasterKey(key), square });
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
          sets.push(this.setKey(cell));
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
    return { frame: { rasters, vectors: { squares, sets } }, drawnCells: [...drawnCells], missingCells, missingRasters };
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
