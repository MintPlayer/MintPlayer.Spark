import type { DrawingContent } from '@mintplayer/mercator-cad';
import type { LayerState, NamedView, PointSymbol, RasterCell, Tile } from '@mintplayer/mercator-render';

// The viewer's worker and its page (D33, PRD §5.17, S17). The worker fetches the drawing's index, its cells and its
// rasters, keeps them in the cache, and draws the cells into scenes; the page plans each view, holds what it shows
// within its budgets, and asks for what it lacks.

/** `GET /api/mercator/drawings/{key}`: the content, the cells' index and the rasters' index. */
export interface DrawingIndex extends DrawingContent {
  key: string;
  name: string;
  version: number;
  generation: string;
  complete: boolean;
  cells: { cell: string; entities: number; primitives: number; records: number; bytes: number; gzipBytes: number; version: number; box: [number, number, number, number] | null }[];
  rasters: { raster: string; count: number; type: string; version: number }[];
}

export type ViewRequest =
  | { type: 'open'; key: string; cache: boolean }
  /** What the view lacks, nearest first: the cells by their index in `opened.cells`, the rasters by `cellKey`. */
  | { type: 'want'; cells: number[]; rasters: string[] };

/** What opening took, in milliseconds. */
export interface ViewOpenStats {
  indexMs: number;
  indexBytes: number;
  headMs: number;
  blockCells: number;
  blockMs: number;
  cacheMs: number;
  cacheBytes: number;
}

/** One batch of cells drawn: how many, from where, and what each step took. */
export interface ViewBatchStats {
  cells: number;
  primitives: number;
  cached: number;
  fetchMs: number;
  parseMs: number;
  /** The scenes, in all; then its parts: opening the head, loading the blocks and the cells, drawing. */
  sceneMs: number;
  openMs: number;
  blocksMs: number;
  cellsMs: number;
  drawMs: number;
}

export type ViewResponse =
  | { type: 'progress'; label: string; done: number; total: number }
  | {
      type: 'opened';
      name: string;
      generation: string;
      /** Model space's cells. */
      cells: RasterCell[];
      /** Model space's rasters, by `cellKey`. */
      rasters: string[];
      linetypes: Float32Array;
      /** The drawing's layers as it has them, by the index primitives and raster pixels carry (§5.21). */
      layers: LayerState[];
      /** Model space's named views that a 2D view can show (§5.22). */
      views: NamedView[];
      /** The drawing's `$PDMODE` symbol, as its rasters were drawn with. */
      pointSymbol: PointSymbol;
      capPx: number;
      stats: ViewOpenStats;
    }
  | { type: 'atlas'; pixels: Uint8Array; version: number }
  | { type: 'cells'; cells: { cell: number; tiles: Tile[] }[]; stats: ViewBatchStats }
  /** A raster's images: its colours, and its layer ids (§5.21). */
  | { type: 'raster'; key: string; image: ImageBitmap; layer: ImageBitmap; cached: boolean; ms: number }
  /**
   * `fatal` when the drawing could not be opened; otherwise a batch failed, and the page asks again. `throttled` when the
   * server answered 429: the page waits, and does not count it as a failure.
   */
  | { type: 'failed'; message: string; fatal: boolean; throttled: boolean };
