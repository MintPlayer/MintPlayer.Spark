import { Entity, SortEntitiesTable, sortEntitiesTableEntryName, type BlockRecord, type PartialDocument, type RecordObject } from '@mintplayer/mercator-cad';
import type { CellRecords } from '@mintplayer/mercator-render';

// The draw order of a layout's entities across its cells (annotation PRD D13, F4). A plot must draw in the drawing's order, but the
// entities live in cells that are read one at a time. A filled area of a later cell must not cover the lines of an earlier one.
//
// How, and why this way: two passes over the cells, and no special case for small drawings.
//   1. A light pass reads every cell once and keeps, per entity, four numbers in typed arrays (no objects): its sort key, its place
//      (`$k`), and the index of its cell. The key is `entitiesInOrder`'s rule (render/draw-order.ts): the sort handle of its sorter
//      (`$d`) or else its own handle, ties by place. A block without any sorter keeps the list order, which is the place. So the
//      plot and `documentSource` give the same order: the plot library's output is equal to the one from memory.
//   2. The entities are sorted, and cut in buckets of `bucket` entities. For each bucket only the cells that hold its entities are
//      read, and only its entities are kept (a removed record leaves the document, an object that another still refers to stays
//      valid). They are yielded in order, then forgotten. A drawing of at most `bucket` entities is one bucket: every cell is read
//      twice in all. A bigger one reads, per bucket, the cells its entities are in: a drawing whose draw order follows its cells
//      (the usual one: handles go up with the cells) reads each cell about twice, a shuffled one up to once per bucket more.
// The alternative, a cursor over every cell with a heap, would keep a whole cell per cell in memory. Buckets bound the memory by
// `bucket` entities, whatever the drawing.
//
// The edit layer is the last "cell" (index = number of cells): an entity it changed stands at its own place and sorter, and a new one
// comes at its own place (a new entity's place is beyond the others'). A DRAWORDER that is not saved yet moves `$k` in the edit
// layer's record, so it counts as far as a saved one does: `entitiesInOrder` too orders by sort handle first when a block has a draw
// order table.

/** The number of entities one bucket holds. About 100 MB at most for a typical entity. */
export const ORDER_BUCKET = 100_000;

/** Typed arrays that grow: the entities' numbers, with no object per entity. */
class Column {
  private data = new Float64Array(1024);
  length = 0;

  push(value: number): void {
    if (this.length === this.data.length) {
      const bigger = new Float64Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    this.data[this.length++] = value;
  }

  at(index: number): number {
    return this.data[index];
  }
}

/** Whether the block's draw order table is its own and names something: then every key is a sort handle or a handle. */
function stayedSorters(block: BlockRecord): { table: boolean; named: boolean } {
  const own = block.xDictionary?.get(sortEntitiesTableEntryName);
  if (!(own instanceof SortEntitiesTable) || !(own.blockOwner === null || own.blockOwner === block || own.blockOwner.handle === block.handle)) {
    return { table: false, named: false };
  }
  return { table: true, named: own.sorters.some((sorter) => (sorter.entity?.handle ?? 0) !== 0) };
}

/** What is read of one cell: a name, or null for the edit layer's unsaved records. */
export type CellReader = (index: number) => Promise<CellRecords>;

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The plot was cancelled.', 'AbortError');
};

/**
 * The entities of a layout's block in the drawing's draw order, across `cells` cells. `read(i)` gives the records of cell `i`
 * (the last index is the edit layer). The generator loads a cell into `partial` while it reads it and removes it again.
 */
export async function* entitiesAcrossCells(
  block: BlockRecord,
  partial: PartialDocument,
  cells: number,
  read: CellReader,
  signal?: AbortSignal,
  bucket = ORDER_BUCKET,
): AsyncGenerator<Entity> {
  const { table, named } = stayedSorters(block);
  let sorted = named;
  const handles = new Column();
  const places = new Column();
  const sortHandles = new Column();
  const where = new Column();
  for (let i = 0; i < cells; i++) {
    throwIfAborted(signal);
    for (const [handle, record] of await read(i)) {
      const place = record['$k'];
      if (typeof place !== 'number') continue;
      const order = record['$d'];
      const sortHandle = Array.isArray(order) && typeof order[1] === 'number' ? order[1] : NaN;
      if (!Number.isNaN(sortHandle)) sorted = true;
      handles.push(parseInt(handle, 16));
      places.push(place);
      sortHandles.push(sortHandle);
      where.push(i);
    }
  }
  const count = handles.length;
  // A key is the sort handle, else the handle, when the block has a table that names anything; else every key is equal and the place decides.
  const keyOf = (n: number): number => {
    if (!table || !sorted) return 0;
    const sortHandle = sortHandles.at(n);
    return Number.isNaN(sortHandle) ? handles.at(n) : sortHandle;
  };
  const keys = new Float64Array(count);
  for (let n = 0; n < count; n++) keys[n] = keyOf(n);
  const order = new Uint32Array(count);
  for (let n = 0; n < count; n++) order[n] = n;
  order.sort((a, b) => keys[a] - keys[b] || places.at(a) - places.at(b) || a - b);

  for (let start = 0; start < count; start += bucket) {
    const end = Math.min(count, start + bucket);
    const wanted = new Map<number, Set<string>>();
    for (let n = start; n < end; n++) {
      const entry = order[n];
      const cell = where.at(entry);
      let set = wanted.get(cell);
      if (set === undefined) wanted.set(cell, (set = new Set()));
      set.add(handles.at(entry).toString(16).toUpperCase());
    }
    const held = new Map<number, Entity>();
    for (const cell of [...wanted.keys()].sort((a, b) => a - b)) {
      throwIfAborted(signal);
      const records: CellRecords = await read(cell);
      if (records.length === 0) continue;
      partial.load(records);
      try {
        for (const handle of wanted.get(cell)!) {
          const object = partial.object(handle);
          if (object instanceof Entity && partial.isLoaded(handle)) held.set(parseInt(handle, 16), object);
        }
      } finally {
        partial.remove(records.map(([handle]: [string, RecordObject]) => handle));
      }
    }
    for (let n = start; n < end; n++) {
      const entity = held.get(handles.at(order[n]));
      if (entity !== undefined) yield entity;
    }
    throwIfAborted(signal);
  }
}
