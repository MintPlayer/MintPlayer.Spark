// The messages between the import and its worker (docs/mercator_PRD.md D13, D32), apart from both: the worker compiles
// with the webworker lib, the page with the DOM.

/** A file to import: its bytes (transferred) and the drawing's version the body replaces. */
export interface ImportRequest {
  bytes: ArrayBuffer;
  version: number;
}

/** The import body, gzip'd, and what it took to make it. */
export type ImportResponse =
  | {
      ok: true;
      format: 'dwg' | 'dxf';
      body: Blob;
      bodyBytes: number;
      entityCount: number;
      recordCount: number;
      errors: number;
      notifications: number;
      readMs: number;
      encodeMs: number;
      // Chromium's performance.memory after the read and after the body, where the worker has it; null elsewhere.
      heapAfterReadBytes: number | null;
      heapAfterBodyBytes: number | null;
    }
  | { ok: false; error: string };

/**
 * The streaming import (D33, S14): the file is read in slices, its entities go into cells in the browser's private file
 * system (OPFS), and the head is built in memory. `keep` leaves the cells in OPFS, in the directory the answer names.
 */
export interface StreamImportRequest {
  file: Blob;
  keep: boolean;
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
      headGzipBytes: number;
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
