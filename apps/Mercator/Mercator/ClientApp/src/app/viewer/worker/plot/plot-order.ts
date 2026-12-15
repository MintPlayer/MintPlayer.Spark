import { Entity, SheetViewports, SortEntitiesTable, sortEntitiesTableEntryName, type BlockRecord, type PartialDocument, type RecordObject } from '@mintplayer/mercator-cad';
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
// A plot reads one block more than once (six views of a sheet read model space six times), so the light pass is kept (CellOrder) and a
// view reads only the cells whose box meets its window, which keeps the relative order of what it gives.
//
// The edit layer is the last "cell" (index = number of cells): an entity it changed stands at its own place and sorter, and a new one
// comes at its own place (a new entity's place is beyond the others'). A DRAWORDER that is not saved yet moves `$k` in the edit
// layer's record, so it counts as far as a saved one does: `entitiesInOrder` too orders by sort handle first when a block has a draw
// order table.
//
// A sheet's viewports: a VIEWPORT's id is its place among its block's viewports, and 1 is the paper's own (`representsPaper`), which
// the plot leaves out. Both count `block.entities`, which held only the bucket while it was read and nothing while it was yielded, so
// the paper's own was plotted as a view: its frame (as high as the paper stood upright, up past the page of a sheet in landscape) and
// the model at 1:1 inside it (annotation PRD D44). The light pass therefore notes the viewports by their places (`SheetViewports`),
// and while a sheet's entities are yielded its list holds them all: the bucket's own, and stand-ins for the others.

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

/** What is read of one cell: its records, by its index (the last index is the edit layer). */
export type CellReader = (index: number) => Promise<CellRecords>;

/** A rectangle of the block's world: minX, minY, maxX, maxY. */
export type WorldWindow = readonly [number, number, number, number];

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The plot was cancelled.', 'AbortError');
};

/**
 * The draw order of one layout's entities, found once per plot by the light pass and used by every view of it. `entities` then reads
 * the cells (not the whole drawing) of a window, in the same relative order as the whole: the order of a part of a sorted list.
 */
export class CellOrder {
  private constructor(
    private readonly block: BlockRecord,
    private readonly partial: PartialDocument,
    private readonly cells: number,
    private readonly read: CellReader,
    private readonly handles: Column,
    private readonly where: Column,
    /** The entities' numbers (indices of the columns) in draw order. */
    private readonly order: Uint32Array,
    /** The block's viewports by their places: what `block.entities` holds while its entities are yielded. */
    private readonly viewports: SheetViewports,
  ) {}

  /** The light pass: every cell once, four numbers per entity. `cells` counts the edit layer too. */
  static async build(block: BlockRecord, partial: PartialDocument, cells: number, read: CellReader, signal?: AbortSignal): Promise<CellOrder> {
    const { table, named } = stayedSorters(block);
    let sorted = named;
    const handles = new Column();
    const places = new Column();
    const sortHandles = new Column();
    const where = new Column();
    // The edit layer, read last, has the session's places.
    const viewports = new SheetViewports();
    for (let i = 0; i < cells; i++) {
      throwIfAborted(signal);
      for (const [handle, record] of await read(i)) {
        const place = record['$k'];
        if (typeof place !== 'number') continue;
        viewports.note(handle, record);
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
    const keys = new Float64Array(count);
    if (table && sorted) for (let n = 0; n < count; n++) keys[n] = Number.isNaN(sortHandles.at(n)) ? handles.at(n) : sortHandles.at(n);
    const order = new Uint32Array(count);
    for (let n = 0; n < count; n++) order[n] = n;
    order.sort((a, b) => keys[a] - keys[b] || places.at(a) - places.at(b) || a - b);
    return new CellOrder(block, partial, cells, read, handles, where, order, viewports);
  }

  /**
   * The entities in draw order, a bucket at a time. `wanted(cell)` leaves out the cells that lie outside a window; an entity of a
   * cell that is left out is not given, the others keep their order.
   */
  async *entities(wanted: (cell: number) => boolean, signal?: AbortSignal, bucket = ORDER_BUCKET): AsyncGenerator<Entity> {
    const { order, where, handles, partial, read, block, viewports } = this;
    const inside = new Uint8Array(this.cells);
    for (let i = 0; i < this.cells; i++) inside[i] = wanted(i) ? 1 : 0;
    const list = inside.every((v) => v === 1) ? order : order.filter((entry) => inside[where.at(entry)] === 1);
    // The block's own list: put back before each bucket is read (a load merges into it) and when the stream ends (D44).
    const before = block.entities;
    try {
      for (let start = 0; start < list.length; start += bucket) {
        block.entities = before;
        const end = Math.min(list.length, start + bucket);
        const cellsOf = new Map<number, Set<string>>();
        for (let n = start; n < end; n++) {
          const entry = list[n];
          const cell = where.at(entry);
          let set = cellsOf.get(cell);
          if (set === undefined) cellsOf.set(cell, (set = new Set()));
          set.add(handles.at(entry).toString(16).toUpperCase());
        }
        const held = new Map<number, Entity>();
        for (const cell of [...cellsOf.keys()].sort((a, b) => a - b)) {
          throwIfAborted(signal);
          const records: CellRecords = await read(cell);
          if (records.length === 0) continue;
          partial.load(records);
          try {
            for (const handle of cellsOf.get(cell)!) {
              const object = partial.object(handle);
              if (object instanceof Entity && partial.isLoaded(handle)) held.set(parseInt(handle, 16), object);
            }
          } finally {
            partial.remove(records.map(([handle]: [string, RecordObject]) => handle));
          }
        }
        // A sheet's viewports in their places while the bucket is drawn: the bucket's own, and stand-ins for the others.
        if (viewports.size > 0) block.entities = viewports.list(held);
        for (let n = start; n < end; n++) {
          const entity = held.get(handles.at(list[n]));
          if (entity !== undefined) yield entity;
        }
        throwIfAborted(signal);
      }
    } finally {
      block.entities = before;
    }
  }
}

/** Whether a cell's box meets a window (a cell without a known box always does). */
export const meets = (box: WorldWindow | null, window: WorldWindow): boolean =>
  box === null || !(box[2] < window[0] || box[0] > window[2] || box[3] < window[1] || box[1] > window[3]);
