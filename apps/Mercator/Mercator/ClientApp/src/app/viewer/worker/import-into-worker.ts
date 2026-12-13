import type { ClipboardPayload, Similarity } from '@mintplayer/mercator-cad';
import { placementMatrix } from '../../import/import-into';
import type { ImportIntoViewRequest, ImportPlacedResponse } from '../../import/import-into.protocol';

// The viewer worker's side of import into the open drawing (styles PRD D45): the payload the import worker left in
// IndexedDB is placed (the CRS transformed, or the active system's coordinates) and pasted as one command, so one undo takes
// the whole import back (S7: a file that fits in memory is one command).

/** What the worker lends: the stored payload (`readImport`), its paste through a matrix (`pastePayload`), and its posts. */
export interface ImportWorkerHost {
  read(id: string): Promise<ClipboardPayload | null>;
  paste(payload: ClipboardPayload, request: ImportIntoViewRequest, matrix: Similarity): Promise<void>;
  post(response: ImportPlacedResponse): void;
}

export async function handleImportInto(request: ImportIntoViewRequest, host: ImportWorkerHost): Promise<void> {
  const payload = await host.read(request.id);
  if (payload === null || payload.count === 0) {
    host.post({ type: 'importPlaced', seq: request.seq, error: null, refused: 'empty', box: null });
    return;
  }
  const extents = payload.extents === null ? null : ([payload.extents.min[0], payload.extents.min[1], payload.extents.max[0], payload.extents.max[1]] as const);
  const placement = request.placement.kind === 'crs' ? { kind: 'crs' as const, from: payload.source.crs, to: request.placement.to } : request.placement;
  const placed = placementMatrix(placement, extents, request.unitScale);
  if (placed === null) {
    host.post({ type: 'importPlaced', seq: request.seq, error: null, refused: 'crs', box: null });
    return;
  }
  // The page keeps its dialog open until this answer, so it comes after the paste: an import that fails says so there.
  try {
    await host.paste(payload, request, placed.matrix);
  } catch (error) {
    host.post({ type: 'importPlaced', seq: request.seq, error: null, refused: 'failed', box: null });
    throw error;
  }
  const box = extents === null ? null : placedBox(extents, placed.matrix);
  host.post({ type: 'importPlaced', seq: request.seq, error: request.placement.kind === 'crs' ? placed.error : null, refused: null, box });
}

/** Where the file's extents are in the drawing. */
function placedBox([x0, y0, x1, y1]: readonly [number, number, number, number], [a, b, c, d, e, f]: Similarity): [number, number, number, number] {
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const xs = corners.map(([x, y]) => a * x + c * y + e);
  const ys = corners.map(([x, y]) => b * x + d * y + f);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
