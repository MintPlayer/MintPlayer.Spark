import { BlockRecord, CadDictionary, Line, SortEntitiesTable, sortEntitiesTableEntryName, type Entity } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { BlockOrders, entitiesInOrder } from './draw-order';

function entities(block: BlockRecord, handles: number[]): Line[] {
  return handles.map((handle) => {
    const line = new Line();
    line.handle = handle;
    line.owner = block;
    block.entities.push(line);
    return line;
  });
}

function withTable(block: BlockRecord, sorters: [Entity, number][], owned = true): SortEntitiesTable {
  const table = new SortEntitiesTable();
  if (owned) table.blockOwner = block;
  for (const [entity, handle] of sorters) table.add(entity, handle);
  const dictionary = new CadDictionary();
  dictionary.add(sortEntitiesTableEntryName, table);
  block.xDictionary = dictionary;
  return table;
}

describe('entitiesInOrder', () => {
  it('is the block\'s own order without a table', () => {
    const block = new BlockRecord('*Model_Space');
    const lines = entities(block, [5, 3, 9]);
    expect(entitiesInOrder(block)).toEqual(lines);
  });

  it('puts an entity by its sort handle, and one the table does not name by its own handle', () => {
    const block = new BlockRecord('*Model_Space');
    const [a, b, c, d] = entities(block, [10, 20, 30, 40]);
    // DRAWORDER brought a to the front (a high sort handle) and b to the back (a low one); c and d keep their handles.
    withTable(block, [[a, 100], [b, 1]]);
    expect(entitiesInOrder(block)).toEqual([b, c, d, a]);
  });

  it('keeps the block\'s order for equal sort handles, and takes the first sorter naming an entity', () => {
    const block = new BlockRecord('*Model_Space');
    const [a, b] = entities(block, [10, 20]);
    withTable(block, [[a, 50], [b, 50], [a, 1]]);
    expect(entitiesInOrder(block)).toEqual([a, b]);
  });

  it('ignores a table that belongs to another block, and does not change the block', () => {
    const block = new BlockRecord('*Model_Space');
    const [a, b] = entities(block, [10, 20]);
    const other = new BlockRecord('*Paper_Space');
    other.handle = 99;
    const table = withTable(block, [[a, 100]]);
    table.blockOwner = other;
    expect(entitiesInOrder(block)).toEqual([a, b]);
    expect(block.entities).toEqual([a, b]);
  });

  it('keeps a block definition sorted once, gives the block\'s own list without a table, and sorts again when the block changes', () => {
    const orders = new BlockOrders();
    const plain = new BlockRecord('Plain');
    entities(plain, [1, 2]);
    expect(orders.of(plain)).toBe(plain.entities);
    const block = new BlockRecord('Marker');
    const [a, b] = entities(block, [10, 20]);
    const table = withTable(block, [[a, 100], [b, 1]]);
    const first = orders.of(block);
    expect(first).toEqual([b, a]);
    expect(orders.of(block)).toBe(first);
    const [c] = entities(block, [30]);
    table.sorters = [...table.sorters];
    table.add(c, 0);
    expect(orders.of(block)).toEqual([c, b, a]);
  });
});
