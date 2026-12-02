// The messages between the import and its worker (docs/mercator_PRD.md D13, D32, D33), apart from both: the worker
// compiles with the webworker lib, the page with the DOM.

/**
 * The streaming import (D33, S14): the file is read in slices, its entities go into cells in the browser's private file
 * system (OPFS), and the head is chunked as the server stores it, all in the OPFS directory `directory`, which the page
 * names so that it can remove it after an abort. `keep` leaves what the import made there for the upload to read;
 * otherwise the worker removes the directory.
 */
export interface StreamImportRequest {
  file: Blob;
  directory: string;
  keep: boolean;
}

/**
 * How far the worker is (D34). A DXF is read front to back twice, so each pass counts bytes of the file: `head` for the
 * tables and blocks, `entities` for the entities. A DWG is read by pages on demand, so a position says little: it
 * reports only `entities`, as a count with no total. The cells count the entities written into them.
 */
export interface StreamImportProgress {
  progress: 'head' | 'entities' | 'cells';
  done: number;
  total: number | null;
}

/** What a streaming import made and took. Counts and sizes only: a real survey's names stay out of it. */
export type StreamImportResponse =
  | {
      ok: true;
      format: 'dwg' | 'dxf';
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
      // Entities whose box waited for a block defined after them.
      fixups: number;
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
    }
  | { ok: false; error: string };

/** A cell in the cells file: its block record (or its pack of small blocks), its key in the tree, and its place. */
export interface ImportManifestCell {
  owner: string | null;
  pack: number | null;
  key: string;
  entities: number;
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
 * `chunks` (the head's chunks, one after another) and `cells` (each cell's records, gzip'd, one after another).
 */
export interface ImportManifest {
  format: 'dwg' | 'dxf';
  owners: { handle: string; entities: number; bytes: number; tree: boolean }[];
  cells: ImportManifestCell[];
  chunkDepth: number;
  chunks: ImportManifestChunk[];
}
