import type { Entity, RecordObject } from '@mintplayer/mercator-cad';
import type { StylesHost } from './styles-host';

// The shapes of every layout that a command on a definition has to change too: a symbol's INSERTs whose scale follows its size,
// the planes drawn with a pattern. They can be anywhere in the drawing, so every cell is read, and only the lines of its text
// that can hold one are parsed.

/** A shape as it stands, and a copy of it to change: what `replaceCommand` takes. */
export interface PlacedCopy {
  readonly records: [string, RecordObject][];
  readonly entity: Entity;
}

const CELLS_AT_ONCE = 6;

/**
 * The shapes that `isWanted` by their record, in the cells and in what this session changed. `marks` are pieces of text of which
 * such a record holds one, as its cell writes it: handles and type names, which no reader escapes.
 */
export async function placedCopies(host: StylesHost, marks: readonly string[], isWanted: (record: RecordObject) => boolean, onlyCells?: ReadonlySet<number>): Promise<PlacedCopy[]> {
  const { view } = host;
  const found = new Map<string, PlacedCopy>();
  const take = async (entities: readonly { handle: string; cell: number | null }[]): Promise<void> => {
    if (entities.length === 0) return;
    // As they are now: a shape this session changed may not be one any more.
    for (const { records } of await host.readShapes(entities, true)) {
      const [handle, record] = records[0];
      if (!found.has(handle) && isWanted(record)) found.set(handle, { records, entity: view.builder.detached(records)[0] as Entity });
    }
  };

  for (let from = 0; from < view.cells.length; from += CELLS_AT_ONCE) {
    const cells = view.cells.slice(from, from + CELLS_AT_ONCE).filter((_, at) => onlyCells === undefined || onlyCells.has(from + at));
    if (cells.length === 0) continue;
    const texts = await Promise.all(cells.map(({ name }) => host.cellText(name)));
    for (const [at, text] of texts.entries()) {
      const number = view.cells.indexOf(cells[at]);
      const lines = text.split('\n').filter((line) => marks.some((mark) => line.includes(mark)));
      const records = lines.map((line) => JSON.parse(line) as [string, RecordObject]);
      await take(records.filter(([, record]) => typeof record['$k'] === 'number' && isWanted(record)).map(([handle]) => ({ handle, cell: number })));
    }
  }
  for (const owner of view.layoutOwners) {
    const edited = view.builder.placesOf(owner, null).filter(({ handle }) => !found.has(handle));
    await take(edited.flatMap(({ handle }) => {
      const record = view.builder.record(handle);
      return record !== undefined && isWanted(record) ? [{ handle, cell: null }] : [];
    }));
  }
  return [...found.values()];
}
