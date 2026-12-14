import type { PointLabelNames } from '../viewer/points/point-label-names';
import type { Bd72Grid } from '@mintplayer/mercator-core';
import type { ConvertJob } from './convert-records';

// The messages between the import and its worker (docs/mercator_PRD.md D13, D32, D33), apart from both: the worker
// compiles with the webworker lib, the page with the DOM.

/**
 * The streaming import (D33, S14): the file is read in slices, its entities go into cells in the browser's private file
 * system (OPFS), and the head is chunked as the server stores it, all in the OPFS directory `directory`, which the page
 * names so that it can remove it after an abort. `keep` leaves what the import made there for the upload to read;
 * otherwise the worker removes the directory.
 */
export interface StreamImportRequest {
  /** The file to read, or null for a conversion, which reads the drawing that `writeStoredDrawing` left in `directory`. */
  file: Blob | null;
  /** Converts the stored drawing to another coordinate system instead (surveying PRD D26). */
  convert?: ConvertJob;
  /** NGI's grid, for a conversion that crosses BD72. The page reads it, because a worker can't (`loadBd72Grid`). */
  grid?: Bd72Grid;
  directory: string;
  keep: boolean;
  /** What the layers of a Pythagoras drawing's point labels are called (surveying PRD D7). */
  pointLabels: PointLabelNames;
  /**
   * Draws the layouts' rasters after the cells (D33, S16) with T, R and B (PRD §5.16); left out or empty, none are
   * drawn. The first limits' rasters are kept; each further one is a candidate the spike measures on the same cells,
   * drawn into a file of its own and removed.
   */
  rasters?: RasterLimits[];
}

/**
 * A raster over `t` primitives is kept, one over `r` is composed from its children, a batch holds at most `b` (§5.16).
 * `verify` decodes the first few kept rasters again and compares them with what was drawn.
 */
export interface RasterLimits {
  t: number;
  r: number;
  b: number;
  verify?: boolean;
}

/**
 * The rasters an import draws (docs/mercator_PRD.md §5.16, measured on the corpus): a node over 4,096 primitives has one,
 * one over 65,536 is composed from its children, and a batch loads at most 262,144. The viewer's redraw after a save
 * draws with the same (§5.36), so its plan is the import's.
 */
export const IMPORT_RASTERS: RasterLimits = { t: 4096, r: 65_536, b: 262_144 };

/** What the raster pass drew and took (S16). */
export interface RasterStats {
  layouts: number;
  /** Rasters kept, those drawn from the vectors and those composed, and children drawn only to compose a parent. */
  stored: number;
  fromVectors: number;
  composed: number;
  forComposition: number;
  batches: number;
  /** The primitives of the largest batch's cells, as the import counted them. */
  largestBatchPrimitives: number;
  /** The entities the batches loaded together: a cell that reaches several batches' squares loads with each. */
  loadedEntities: number;
  /**
   * The primitives of the batches' cells as the import counted them, to set beside `primitives`, what their scenes held
   * (a fill counts its vertices here and its triangles there).
   */
  countedPrimitives: number;
  /** The blocks' cells, loaded with every batch (an INSERT draws its block). */
  blockCells: number;
  blockEntities: number;
  /** The kept rasters' images, and their type: image/webp, or image/png where the browser writes no WebP. */
  colourBytes: number;
  layerBytes: number;
  type: string | null;
  /** What the batches' scenes held: segments, arcs, points, glyphs and fill triangles (an INSERT brings its block's). */
  primitives: number;
  /** Each batch's primitives per entity, to see whether entities measure a raster's cost fairly. */
  primitivesPerEntity: { p50: number; p90: number; max: number } | null;
  /**
   * With `verify`, the first `checked` kept rasters decoded again: the layer images compared byte for byte, the colour
   * images (stored unpremultiplied) once premultiplied again.
   */
  verify: { checked: number; layerExact: boolean; colourMismatches: number; colourMaxDiff: number } | null;
  planMs: number;
  loadMs: number;
  sceneMs: number;
  drawMs: number;
  composeMs: number;
  encodeMs: number;
  totalMs: number;
}

/**
 * How far the worker is (D34). A DXF is read front to back twice, so each pass counts bytes of the file: `head` for the
 * tables and blocks, `entities` for the entities. A DWG is read by pages on demand, so a position says little: it
 * reports only `entities`, as a count with no total. The cells count the entities written into them.
 */
export interface StreamImportProgress {
  progress: 'head' | 'entities' | 'cells' | 'rasters';
  done: number;
  total: number | null;
  /** The rasters: which of the request's limits are being drawn. */
  candidate?: number;
}

/** The formats an import reads: AutoCAD's two, and Pythagoras' drawing (styles PRD D49). `stored` is a conversion's own. */
export type ImportFormat = 'dwg' | 'dxf' | 'pyt' | 'stored';

/** What a conversion did (surveying PRD D26): the window shows it before anything is replaced. */
export interface ConversionReport {
  /** The entities converted, those of converted blocks included. */
  converted: number;
  /** Of those in model space, how many lie outside NGI's grid, where only the seven-parameter shift is left. */
  outside: number;
  /** The entities in model space. */
  model: number;
  /** How far the worst shape is from the points it should go through, in drawing units, and what it is. */
  largest: { deviation: number; typeName: string } | null;
  /** The kinds that can't be converted, with how many there are: they are left out. */
  refused: { typeName: string; count: number }[];
}

/**
 * The format of a file by its first bytes, as Latin-1 text: a DWG starts with its version, `AC1015` and on, and a
 * Pythagoras drawing with `SFS_ADW1`, or `SFS_ADW0` before Pythagoras 15; anything else is read as a DXF.
 */
export function importFormatOfHead(head: string): ImportFormat {
  if (/^SFS_ADW[01]/.test(head)) return 'pyt';
  return /^AC\d{4}/.test(head) ? 'dwg' : 'dxf';
}

/** What a streaming import made and took. Counts and sizes only: a real survey's names stay out of it. */
export type StreamImportResponse =
  | {
      ok: true;
      format: ImportFormat;
      directory: string | null;
      entityCount: number;
      // Block records with entities: those with a tree (the layouts and the large blocks), and the packed small blocks.
      owners: number;
      trees: number;
      packedBlocks: number;
      packs: number;
      cells: number;
      largestCellEntities: number;
      largestCellBytes: number;
      cellsGzipBytes: number;
      spoolBytes: number;
      // The head's records in chunks, as the upload sends them, and the depth they are chunked at.
      headRecords: number;
      headChunks: number;
      headBytes: number;
      chunkDepth: number;
      // Entities whose box and count waited for a block defined after them, or for one whose own entities waited.
      fixups: number;
      // Linked vertices no longer at their node's point (D11's re-import check, §5.42): another CAD moved them. CHECKNODES selects them.
      staleLinks: number;
      external: boolean;
      errors: number;
      notifications: number;
      // The reading, both passes; the head pass alone (null when the drawing had no head pass); the head's encoding; the
      // trees and cells, and of that the cells' reads from the spool.
      readMs: number;
      headPassMs: number | null;
      headMs: number;
      treeMs: number;
      cellReadMs: number;
      totalMs: number;
      // Each of the request's raster limits, in order: the first kept, the rest measured.
      rasters: (RasterStats & { limits: RasterLimits })[] | null;
      /** What a conversion did; null for an import. */
      conversion: ConversionReport | null;
    }
  | { ok: false; error: string };

/** A raster in the rasters file: its layout, its node's key, its count, and where its two images lie, and their type. */
export interface ImportManifestRaster {
  owner: string;
  key: string;
  count: number;
  fromVectors: boolean;
  type: string;
  colourAt: number;
  colourBytes: number;
  layerAt: number;
  layerBytes: number;
}

/** A cell in the cells file: its block record (or its pack of small blocks), its key in the tree, and its place. */
export interface ImportManifestCell {
  owner: string | null;
  pack: number | null;
  key: string;
  entities: number;
  /** What its entities draw (§5.16): segments, arcs, points, glyphs and fill vertices, an INSERT's block's included. */
  primitives: number;
  bytes: number;
  gzipBytes: number;
  at: number;
  box: [number, number, number, number] | null;
}

/** A head chunk in the chunks file. */
export interface ImportManifestChunk {
  key: string;
  at: number;
  bytes: number;
}

/**
 * What a kept import left in OPFS for the upload (`manifest.json`): beside it, `head.json` (the head's own members),
 * `chunks` (the head's chunks, one after another), `cells` (each cell's records, gzip'd, one after another) and, when
 * any node draws over T primitives, `rasters` (each raster's two images, one after another, §5.16).
 */
export interface ImportManifest {
  format: ImportFormat;
  owners: { handle: string; entities: number; bytes: number; tree: boolean }[];
  cells: ImportManifestCell[];
  chunkDepth: number;
  chunks: ImportManifestChunk[];
  rasters: ImportManifestRaster[];
}
