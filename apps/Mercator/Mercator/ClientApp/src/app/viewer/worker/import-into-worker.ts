import type { ClipboardPayload, Similarity } from '@mintplayer/mercator-cad';
import { placementMatrix } from '../../import/import-into';
import type { ImportIntoViewRequest, ImportPlacedResponse } from '../../import/import-into.protocol';
import { readImport } from '../../import/import-store';

// The viewer worker's side of import into the open drawing (styles PRD D45): the payload the import worker left in
// IndexedDB is placed (the CRS transformed, or the active system's coordinates) and pasted as one command, so one undo takes
// the whole import back (S7: a file that fits in memory is one command).

/** What the worker lends: the paste of a payload through a matrix (`pastePayload`), and its posts. */
export interface ImportWorkerHost {
  paste(payload: ClipboardPayload, request: ImportIntoViewRequest, matrix: Similarity): Promise<void>;
  post(response: ImportPlacedResponse | { type: 'shapesPasted'; seq: number; handles: []; count: 0; skipped: []; refused: 'empty'; sourceCrs: string; targetCrs: string; crsUnknown: boolean }): void;
}

export async function handleImportInto(request: ImportIntoViewRequest, host: ImportWorkerHost): Promise<void> {
  const payload = await readImport(request.id);
  if (payload === null || payload.count === 0) {
    host.post({ type: 'importPlaced', seq: request.seq, error: null, refused: 'empty' });
    host.post({ type: 'shapesPasted', seq: request.seq, handles: [], count: 0, skipped: [], refused: 'empty', sourceCrs: '', targetCrs: '', crsUnknown: false });
    return;
  }
  const extents = payload.extents === null ? null : ([payload.extents.min[0], payload.extents.min[1], payload.extents.max[0], payload.extents.max[1]] as const);
  const placement = request.placement.kind === 'crs' ? { kind: 'crs' as const, from: payload.source.crs, to: request.placement.to } : request.placement;
  const placed = placementMatrix(placement, extents, request.unitScale);
  if (placed === null) {
    host.post({ type: 'importPlaced', seq: request.seq, error: null, refused: 'crs' });
    return;
  }
  host.post({ type: 'importPlaced', seq: request.seq, error: request.placement.kind === 'crs' ? placed.error : null, refused: null });
  await host.paste(payload, request, placed.matrix);
}
