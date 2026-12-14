// A block's draw order as AutoCAD writes it (annotation PRD D13): a SORTENTSTABLE whose sort handles are a permutation of the handles of the
// block's own entities. Our own rule is wider (an entity is drawn by its sort handle, else by its own handle, and a tie is broken by the
// entity's place in the block), and DRAWORDER in the editor can leave a tie, a 0 (the back) or a fresh handle that is no entity's. A
// null handle is no handle, and the tie rule of AutoCAD is not known, so an export gives such a table the form AutoCAD's own tables have:
// the entities in our order, each holding the next of their own handles, ascending. A table that is already that, or that holds no zero,
// tie or foreign key, is left as it came.

/** An entity of a block as the order sees it: its handle, its place in the block's list, and its sorter's sort handle if it holds one. */
export interface OrderEntry {
  readonly handle: number;
  readonly place: number;
  readonly sortHandle: number | null;
}

/**
 * The sort handle each entity is written with, by the entry's index, when the table needs rewriting (a sort handle of 0, two entities
 * with one key, or a key that is the handle of no entity of the block); null when the table can stay as it is.
 */
export function permutedSortHandles(entries: readonly OrderEntry[]): Map<number, number> | null {
  const handles = new Set<number>();
  for (const { handle } of entries) handles.add(handle);
  const keys = new Set<number>();
  let rewrite = false;
  for (const { handle, sortHandle } of entries) {
    const key = sortHandle ?? handle;
    if (sortHandle !== null && (sortHandle === 0 || !handles.has(sortHandle))) rewrite = true;
    if (keys.has(key)) rewrite = true;
    keys.add(key);
  }
  if (!rewrite) return null;
  const order = entries.map((_, index) => index).sort((a, b) => {
    const x = entries[a];
    const y = entries[b];
    return (x.sortHandle ?? x.handle) - (y.sortHandle ?? y.handle) || x.place - y.place || a - b;
  });
  const ascending = [...handles].sort((a, b) => a - b);
  const result = new Map<number, number>();
  // A block whose entities share a handle (a drawing with none yet) has fewer handles than entities: it keeps its table.
  if (ascending.length !== entries.length) return null;
  order.forEach((index, rank) => result.set(index, ascending[rank]));
  return result;
}
