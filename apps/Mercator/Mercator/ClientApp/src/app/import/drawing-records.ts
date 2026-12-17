import { recordsFromContent, type CadRecords } from '@mintplayer/mercator-cad';
import { readCellRecords } from '@mintplayer/mercator-render';
import type { DrawingIndex } from '../viewer/view.protocol';

const api = (path: string): string => `/api/mercator/${path}`;

/** The records of a drawing of the user's: its head and every cell, whole, with the version they were read at. */
export async function recordsOfDrawing(key: string, signal?: AbortSignal): Promise<{ records: CadRecords; version: string }> {
  const answer = await fetch(api(`drawings/${encodeURIComponent(key)}`), { signal });
  if (!answer.ok) throw new Error(`${api(`drawings/${encodeURIComponent(key)}`)} answered ${answer.status}.`);
  const index = (await answer.json()) as DrawingIndex;
  const records = recordsFromContent(index);
  const cells = await Promise.all(
    index.cells.map(async (cell) => {
      const response = await fetch(api(`drawings/${encodeURIComponent(key)}/cells/${index.generation}/${encodeURIComponent(cell.cell)}`), { headers: { Accept: 'application/gzip' }, signal });
      if (!response.ok) throw new Error(`The cell ${cell.cell} answered ${response.status}.`);
      return readCellRecords(await response.arrayBuffer());
    }),
  );
  for (const cell of cells) for (const [handle, record] of cell) records.records.set(handle, record);
  return { records, version: String(index.version) };
}
