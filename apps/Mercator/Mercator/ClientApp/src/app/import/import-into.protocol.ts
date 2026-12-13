import type { ClipboardExtents } from '@mintplayer/mercator-cad';
import type { Ucs } from '@mintplayer/mercator-core';
import type { PointLabelNames } from '../viewer/points/point-label-names';
import type { ImportIntoOptions, ImportNote } from './import-into';

// The messages of import into an open drawing (styles PRD D45, S7): the file is read in a worker of its own (a DWG of the
// corpus takes seconds), which leaves the payload in IndexedDB, as the shape clipboard does, and answers with its metadata
// only; the page then asks the viewer's worker to paste it.

export interface ImportIntoRequest {
  readonly file: Blob;
  readonly options: ImportIntoOptions;
  /** The payload's id: the key the viewer's worker reads it by. */
  readonly id: string;
  /** What the layers of a Pythagoras drawing's point labels are called (surveying PRD D7). */
  readonly pointLabels: PointLabelNames;
}

export type ImportIntoResponse =
  | {
      readonly ok: true;
      readonly id: string;
      /** How many shapes the file's model space gives under the options. */
      readonly count: number;
      readonly extents: ClipboardExtents | null;
      readonly notes: readonly ImportNote[];
      /** The reader's own errors and warnings, counted. */
      readonly problems: number;
      readonly readMs: number;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Where the shapes go (D45): transformed from the file's CRS to the drawing's when both are known, else taken in the active
 * system. The page decides, since it knows the drawing's CRS and the system.
 */
export type ImportPlacement = { readonly kind: 'crs'; readonly to: string } | { readonly kind: 'system'; readonly ucs: Ucs };

/**
 * The viewer's worker's request to paste what an import left in IndexedDB, as one undoable command (the viewer protocol's
 * `importInto`). It is answered by `importPlaced` once the shapes are in the drawing, or with the reason they are not. A
 * `shapesPasted` with the same `seq` (the shapes, what was left out) comes before it.
 */
export interface ImportIntoViewRequest {
  readonly type: 'importInto';
  readonly seq: number;
  readonly owner: string;
  readonly name: string;
  readonly id: string;
  readonly placement: ImportPlacement;
  readonly unitScale: number;
}

/**
 * How the import was placed: `error` is how far (in drawing units) the fitted similarity strays from proj4 over the file's
 * extents, null when placed by system; `refused` is 'crs' when proj4 had no answer, 'empty' when the payload was gone or held nothing,
 * 'failed' when the shapes could not be written (the drawing is as it was).
 */
export interface ImportPlacedResponse {
  readonly type: 'importPlaced';
  readonly seq: number;
  readonly error: number | null;
  readonly refused: 'crs' | 'empty' | 'failed' | null;
  /** Where it is in the drawing; null when it was refused or has no extents. The page shows it when none of it is in view. */
  readonly box: readonly [minX: number, minY: number, maxX: number, maxY: number] | null;
}
