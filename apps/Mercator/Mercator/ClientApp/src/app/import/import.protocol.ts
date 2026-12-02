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
