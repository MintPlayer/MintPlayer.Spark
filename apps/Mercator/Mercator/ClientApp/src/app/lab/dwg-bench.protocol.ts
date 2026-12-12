// The messages between /lab/dwg and its worker (S13), apart from both: the worker compiles with the webworker lib, the
// page with the DOM.

/** A request from `/lab/dwg`: the file's bytes and how many times to read them. */
export interface DwgBenchRequest {
  bytes: ArrayBuffer;
  runs: number;
}

/** What the worker answers: each read's milliseconds and what the last read found. */
export type DwgBenchResponse =
  | {
      ok: true;
      readMs: number[];
      entities: number;
      blockRecords: number;
      layers: number;
      errors: number;
      notifications: number;
      // Chromium's performance.memory, where the worker has it; null elsewhere.
      usedHeapBytes: number | null;
    }
  | { ok: false; error: string };
