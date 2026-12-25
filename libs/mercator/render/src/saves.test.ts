import type { Operation, RecordObject } from '@mintplayer/mercator-cad';
import { EditSaves, joinedChange, type CellNumbers } from './saves';

// Saving edits (docs/mercator_PRD.md §5.36, M4b): what goes in a save, its cells' numbers, and the save that failed.

const record = (n: number): RecordObject => ({ $t: 'Line', $k: n });
const put = (handle: string): Operation => ({ op: 'put', handle, record: record(1) });
const remove = (handle: string): Operation => ({ op: 'remove', handle });
const head = (seed: number) => ({ header: { handleSeed: seed } });

/** A drawing with one cell at its model space's root, two lines in it. */
function saves(cells: CellNumbers[] = [{ cell: '1F:40:0:0', entities: 2, primitives: 10, box: [0, 0, 10, 10] }]): EditSaves {
  return new EditSaves({ version: 3, cells }, 100);
}

/** Draws an entity (and a record that travels with it) as a drawing tool's command does. */
function draw(s: EditSaves, handle: number, box: [number, number, number, number] | null, primitives = 1): string {
  const cell = s.cellFor('1F', box);
  s.placed(handle.toString(16).toUpperCase(), { cell, entity: true, primitives, box });
  s.placed((handle + 1).toString(16).toUpperCase(), { cell, entity: false, primitives: 0, box: null });
  return cell;
}

describe('a save (§5.36)', () => {
  it('sends a drawn entity\'s records to its cell, the cell\'s numbers grown, and the header\'s seed', () => {
    const s = saves();
    expect(s.unsaved).toBe(false);
    expect(s.take(head)).toBeNull();

    const cell = draw(s, 100, [20, 20, 30, 25], 4);
    expect(cell).toBe('1F:40:0:0');
    s.note([put('64'), put('65')], 102);
    expect(s.unsaved).toBe(true);

    const batch = s.take(head)!;
    expect(batch.version).toBe(3);
    expect(batch.ops).toEqual([
      { op: 'upsert', handle: '64', cell, value: record(1) },
      { op: 'upsert', handle: '65', cell, value: record(1) },
      { op: 'head', value: head(102) },
    ]);
    expect(batch.cells).toEqual([{ cell, entities: 3, primitives: 14, box: [0, 0, 30, 25] }]);
    expect(batch.entityCount).toBe(3);
    // One save at a time.
    expect(s.take(head)).toBeNull();

    s.saved(4);
    expect(s.version).toBe(4);
    expect(s.unsaved).toBe(false);

    // The next save starts from the saved numbers, and sends the header again only when the seed moved.
    draw(s, 102, [1, 1, 2, 2]);
    s.note([put('66')], 104);
    const next = s.take(head)!;
    expect(next.version).toBe(4);
    expect(next.cells).toEqual([{ cell, entities: 4, primitives: 15, box: [0, 0, 30, 25] }]);
    expect(next.entityCount).toBe(4);
    s.saved(5);
    s.note([remove('66')], 104);
    expect(s.take(head)!.ops.some((op) => op.op === 'head')).toBe(false);
  });

  it('sends the head alone for a header change (styles PRD D29, D37), and again after the save failed', () => {
    const s = saves();
    s.note([{ op: 'header', set: { userCoordinateSystemName: 'Survey' }, unset: [] }], 100);
    expect(s.unsaved).toBe(true);
    expect(s.take(head)!.ops).toEqual([{ op: 'head', value: head(100) }]);
    expect(s.unsaved).toBe(true);
    s.failed();
    expect(s.take(head)!.ops).toEqual([{ op: 'head', value: head(100) }]);
    s.saved(4);
    expect(s.unsaved).toBe(false);
    expect(s.take(head)).toBeNull();
  });

  it('sends nothing for an entity undone before it was saved, and deletes one undone after', () => {
    const s = saves();
    const cell = draw(s, 100, [20, 20, 30, 25], 4);
    s.note([put('64'), put('65')], 102);
    s.note([remove('65'), remove('64')], 102);
    expect(s.take(head)).toBeNull();
    expect(s.unsaved).toBe(false);

    // Redone, saved, then undone: the cell's numbers go back; its box stays, as the editor may not hold all of it.
    s.note([put('64'), put('65')], 102);
    s.take(head);
    s.saved(4);
    s.note([remove('65'), remove('64')], 102);
    const batch = s.take(head)!;
    expect(batch.ops).toEqual([
      { op: 'delete', handle: '65', cell },
      { op: 'delete', handle: '64', cell },
    ]);
    expect(batch.cells).toEqual([{ cell, entities: 2, primitives: 10, box: [0, 0, 30, 25] }]);
    expect(batch.entityCount).toBe(2);
  });

  // A sheet command counted a new entity as 1 primitive; a later session measured the title block it was and took 25 off a cell of 10.
  // The server refuses a negative count, and the save was tried again for ever (annotation PRD D41).
  it('never sends a cell a negative count of primitives, when what goes was measured otherwise than the cell was counted', () => {
    const s = saves();
    s.loaded('20', { cell: '1F:40:0:0', entity: true, primitives: 25, box: [2, 2, 4, 4] });
    s.note([remove('20')], 100);
    const batch = s.take(head)!;
    expect(batch.ops).toEqual([{ op: 'delete', handle: '20', cell: '1F:40:0:0' }]);
    expect(batch.cells).toEqual([{ cell: '1F:40:0:0', entities: 1, primitives: 0, box: [0, 0, 10, 10] }]);
  });

  it('takes a failed save again, under the edits made while it was on its way', () => {
    const s = saves();
    draw(s, 100, [20, 20, 30, 25]);
    s.note([put('64'), put('65')], 102);
    s.take(head);
    draw(s, 102, [1, 1, 2, 2]);
    s.note([put('66'), put('67')], 104);
    s.note([remove('65')], 104);
    s.failed();

    const batch = s.take(head)!;
    expect(batch.version).toBe(3);
    expect(batch.ops.map((op) => (op.op === 'head' ? 'head' : `${op.op} ${op.handle}`))).toEqual(['upsert 64', 'upsert 66', 'upsert 67', 'head']);
    expect(batch.cells[0].entities).toBe(4);
  });

  // A split tree: one cell of 2^20 units from the origin (it covers [0, 1048576) twice), nothing elsewhere.
  const deep: CellNumbers = { cell: '1F:20:524288:524288', entities: 3000, primitives: 3000, box: [0, 0, 100, 100] };
  const far: [number, number, number, number] = [5e6, 5e6, 5e6 + 1, 5e6 + 1];

  it('puts a new entity where the tree has no cell in a new cell, which starts from nothing', () => {
    const s = saves([deep]);
    // Inside the cell's node, an entity joins it.
    expect(s.cellFor('1F', [5000, 5000, 5001, 5001])).toBe(deep.cell);

    const cell = draw(s, 100, far, 2);
    expect(cell).not.toBe(deep.cell);
    s.note([put('64'), put('65')], 102);
    const batch = s.take(head)!;
    expect(batch.cells).toEqual([{ cell, entities: 1, primitives: 2, box: far }]);
    expect(batch.entityCount).toBe(3001);
    // The next one nearby joins it.
    expect(s.cellFor('1F', [5e6 + 2, 5e6 + 2, 5e6 + 3, 5e6 + 3])).toBe(cell);
  });

  it('says what a save changed, for the rasters over it: its cells and the boxes of what it added or removed', () => {
    const s = saves([deep]);
    const cell = draw(s, 100, far, 2);
    s.note([put('64'), put('65')], 102);
    s.take(head);
    expect(s.saved(4)).toEqual({ version: 4, cells: [cell], boxes: [far] });
    expect(s.cellsOf('1F').map((c) => c.cell)).toEqual([deep.cell, cell]);
    expect(s.cellsOf('2A')).toEqual([]);

    // Undone and saved: its box again, and the cell it leaves empty is no longer the layout's.
    s.note([remove('65'), remove('64')], 102);
    s.take(head);
    expect(s.saved(5)).toEqual({ version: 5, cells: [cell], boxes: [far] });
    expect(s.cellsOf('1F').map((c) => c.cell)).toEqual([deep.cell]);
    // Nothing on its way, nothing saved.
    expect(s.saved(6)).toBeNull();
  });

  it('takes another tab\'s save from the live channel: its version, its cells\' numbers and its new cells', () => {
    const s = saves([deep]);
    // The cell the other tab made, where this one would have made it too.
    const made = saves([deep]).cellFor('1F', far);
    s.remote({
      version: 4,
      ops: [{ op: 'upsert', handle: '64', cell: made, value: record(1) }],
      cells: [{ cell: made, entities: 1, primitives: 3, box: far }],
      entityCount: 3001,
    });
    expect(s.version).toBe(4);
    expect(s.unsaved).toBe(false);

    // Its cell is the tree's now; the entity after it in this tab counts from its numbers.
    const near: [number, number, number, number] = [5e6 + 2, 5e6 + 2, 5e6 + 3, 5e6 + 3];
    const cell = s.cellFor('1F', near);
    expect(cell).toBe(made);
    s.placed('70', { cell, entity: true, primitives: 1, box: near });
    s.note([put('70')], 113);
    const batch = s.take(head)!;
    expect(batch.version).toBe(4);
    expect(batch.cells).toEqual([{ cell, entities: 2, primitives: 4, box: [5e6, 5e6, 5e6 + 3, 5e6 + 3] }]);
    expect(batch.entityCount).toBe(3002);
    // Another tab's record is on the server, in the cell its save named.
    expect(s.cellOf('64')).toBe(made);
  });

  it('saves a change of what another tab made: in its cell, with what travels with it, and the head\'s in the head', () => {
    const s = saves();
    const cell = '1F:40:0:0';
    s.remote(
      {
        version: 4,
        ops: [
          { op: 'upsert', handle: '64', cell, value: { $t: 'Insert', $k: 5 } },
          { op: 'upsert', handle: '65', cell, value: { $t: 'AttributeEntity', owner: { $h: '64' } } },
          { op: 'upsert', handle: '66', cell: null, value: { $t: 'Layer' } },
        ],
        cells: [{ cell, entities: 3, primitives: 16, box: [0, 0, 10, 10] }],
        entityCount: 3,
      },
      (handle) => (handle === '64' ? { primitives: 6, box: [4, 4, 5, 5] } : null),
    );
    // It is moved: the rasters over where it was are drawn again too.
    s.reshaped('64', [6, 6, 7, 7]);
    s.note([put('64'), put('66')], 100);
    const moved = s.take(head)!;
    expect(moved.ops.map((op) => (op.op === 'head' ? null : [op.op, op.handle, op.cell]))).toEqual([['upsert', '66', null], ['upsert', '64', cell]]);
    expect(moved.entityCount).toBe(3);
    expect(s.saved(5)!.boxes).toEqual([[6, 6, 7, 7], [4, 4, 5, 5]]);

    s.note([remove('64'), remove('65')], 100);
    const erased = s.take(head)!;
    expect(erased.ops).toEqual([{ op: 'delete', handle: '64', cell }, { op: 'delete', handle: '65', cell }]);
    expect(erased.cells).toEqual([{ cell, entities: 2, primitives: 10, box: [0, 0, 10, 10] }]);
    expect(erased.entityCount).toBe(2);
  });
});

// docs/mercator_multi_board_PRD.md §8.2 item 4.
describe('another tab\'s save while changes wait here', () => {
  const layers = (...names: string[]): RecordObject => ({ $t: 'Table', items: names.map((name) => ({ $h: name })), byName: { $m: names.map((name, at) => [name, at]) as never } });
  const open = (): EditSaves => {
    const s = new EditSaves({ version: 3, cells: [] }, 100, [['3', layers('A')], ['A', { $t: 'Layer', name: 'A' }]]);
    s.loaded('3', { cell: null, entity: false, primitives: 0, box: null });
    return s;
  };
  const layer = (name: string): Operation => ({ op: 'put', handle: name, record: { $t: 'Layer', name } });
  const list = (...names: string[]): Operation => ({ op: 'put', handle: '3', record: layers(...names) });
  const inHead = { cell: null, entity: false, primitives: 0, box: null };

  it('joins the lists, here and in the next save, also in one that is on its way and will be refused', () => {
    const s = open();
    s.placed('B', inHead);
    s.note([layer('B'), list('A', 'B')], 100);
    expect(s.listOf('3')).toEqual(layers('A', 'B'));
    s.take(head);
    const { operations, renamed } = s.overtaken([layer('C'), list('A', 'C')]);
    expect(renamed).toBe(false);
    expect(operations).toEqual([layer('C'), list('A', 'C', 'B')]);
    expect(s.listOf('3')).toEqual(layers('A', 'C', 'B'));
    // The server refused it: it was made on the drawing before the other's save.
    s.failed();
    s.remote({ version: 4, ops: [], cells: [], entityCount: null });
    const again = s.take(head)!;
    expect(again.version).toBe(4);
    expect(again.ops).toEqual([
      { op: 'upsert', handle: 'B', cell: null, value: { $t: 'Layer', name: 'B' } },
      { op: 'upsert', handle: '3', cell: null, value: layers('A', 'C', 'B') },
    ]);
    // What the server has now is what the next one is compared with.
    s.saved(5);
    expect(s.overtaken([list('A', 'B')]).operations).toEqual([list('A', 'B')]);
  });

  it('knows what another tab may know: what is on the server, and what goes there now', () => {
    const s = open();
    s.placed('B', inHead);
    s.note([layer('B'), list('A', 'B')], 100);
    expect([s.mayBeKnown('3'), s.mayBeKnown('B')]).toEqual([true, false]);
    s.take(head);
    expect(s.mayBeKnown('B')).toBe(true);
    s.failed();
    expect(s.mayBeKnown('B')).toBe(false);
  });

  it('can\'t be joined when one puts something on what the other takes away', () => {
    const line = (handle: string, on: string): Operation => ({ op: 'put', handle, record: { $t: 'Line', $k: 1, layer: { $h: on } } });
    const draws = open();
    draws.placed('70', { cell: '1F:40:0:0', entity: true, primitives: 1, box: null });
    draws.note([line('70', 'A')], 100);
    expect(draws.breaks([remove('A'), list()])).toBe(true);
    expect(draws.breaks([remove('C'), list('A')])).toBe(false);

    const deletes = open();
    deletes.loaded('A', inHead);
    deletes.note([remove('A'), list()], 100);
    expect(deletes.breaks([line('71', 'A')])).toBe(true);
    expect(deletes.breaks([line('71', 'C'), list('A', 'C')])).toBe(false);
    // Also when that is on its way.
    deletes.take(head);
    expect(deletes.breaks([line('71', 'A')])).toBe(true);
  });

  it('keeps the header\'s members that this tab changed', () => {
    const s = open();
    s.note([{ op: 'header', set: { lineTypeScale: 2 }, unset: [] }], 100);
    const both: Operation = { op: 'header', set: { lineTypeScale: 5, pointStyle: 1 }, unset: ['currentLayerName'] };
    expect(s.overtaken([both]).operations).toEqual([{ op: 'header', set: { pointStyle: 1 }, unset: ['currentLayerName'] }]);
    expect(s.overtaken([{ op: 'header', set: { lineTypeScale: 5 }, unset: [] }]).operations).toEqual([]);
  });
});

describe('a save of loaded records (§5.37)', () => {
  it('deletes an erased record from the cell it was loaded from, its count off the cell, and puts it back on undo', () => {
    const s = saves();
    expect(s.cellOf('2A')).toBeUndefined();
    s.loaded('2A', { cell: '1F:40:0:0', entity: true, primitives: 4, box: [1, 1, 2, 2] });
    s.loaded('2B', { cell: '1F:40:0:0', entity: false, primitives: 0, box: null });
    expect(s.cellOf('2A')).toBe('1F:40:0:0');
    s.note([remove('2A'), remove('2B')], 100);
    const erase = s.take(head)!;
    expect(erase.ops).toEqual([
      { op: 'delete', handle: '2A', cell: '1F:40:0:0' },
      { op: 'delete', handle: '2B', cell: '1F:40:0:0' },
    ]);
    expect(erase.cells).toEqual([{ cell: '1F:40:0:0', entities: 1, primitives: 6, box: [0, 0, 10, 10] }]);
    expect(erase.entityCount).toBe(1);
    expect(s.saved(4)).toEqual({ version: 4, cells: ['1F:40:0:0'], boxes: [[1, 1, 2, 2]] });

    s.note([put('2A'), put('2B')], 100);
    const undo = s.take(head)!;
    expect(undo.ops.map((op) => op.op)).toEqual(['upsert', 'upsert']);
    expect(undo.cells).toEqual([{ cell: '1F:40:0:0', entities: 2, primitives: 10, box: [0, 0, 10, 10] }]);
  });

  it('puts a changed loaded record back in its own cell, counted once', () => {
    const s = saves();
    s.loaded('2A', { cell: '1F:40:0:0', entity: true, primitives: 4, box: [1, 1, 2, 2] });
    s.note([put('2A')], 100);
    const batch = s.take(head)!;
    expect(batch.ops).toEqual([{ op: 'upsert', handle: '2A', cell: '1F:40:0:0', value: record(1) }]);
    expect(batch.cells).toEqual([]);
    expect(batch.entityCount).toBe(2);
  });

  it('redraws the rasters over a moved record\'s old box and its new, and grows its cell to the new (M5b)', () => {
    const s = saves();
    s.loaded('2A', { cell: '1F:40:0:0', entity: true, primitives: 4, box: [1, 1, 2, 2] });
    s.reshaped('2A', [11, 1, 12, 2]);
    s.note([put('2A')], 100);
    const batch = s.take(head)!;
    expect(batch.cells).toEqual([{ cell: '1F:40:0:0', entities: 2, primitives: 10, box: [0, 0, 12, 10] }]);
    // A failed save keeps the old box for the next.
    s.failed();
    s.take(head);
    expect(s.saved(4)).toEqual({ version: 4, cells: ['1F:40:0:0'], boxes: [[11, 1, 12, 2], [1, 1, 2, 2]] });
    // Moved back (an undo): the next save's boxes are the two again, and the cell's box holds it already. It left the side
    // the cell's box had grown to, so the cell is stated, to be measured again (annotation PRD D32).
    s.reshaped('2A', [1, 1, 2, 2]);
    s.note([put('2A')], 100);
    expect(s.take(head)!.cells).toEqual([{ cell: '1F:40:0:0', entities: 2, primitives: 10, box: [0, 0, 12, 10] }]);
    expect(s.loose).toEqual(['1F:40:0:0']);
    expect(s.saved(5)!.boxes).toEqual([[1, 1, 2, 2], [11, 1, 12, 2]]);
    // The same box again, or a record the session holds no place for, changes nothing.
    s.reshaped('2A', [1, 1, 2, 2]);
    s.note([put('2A')], 100);
    s.take(head);
    expect(s.saved(6)!.boxes).toEqual([[1, 1, 2, 2]]);
    s.reshaped('99', [0, 0, 1, 1]);
    expect(s.cellOf('99')).toBeUndefined();
  });

  it('measures a cell again when a save erases an entity at a side of its box, and the measured box goes with the save (annotation PRD D32)', () => {
    const s = saves();
    const cell = '1F:40:0:0';
    // The cell's box is [0, 0, 10, 10]: one line reaches its right side, another lies well inside it.
    s.loaded('2A', { cell, entity: true, primitives: 4, box: [8, 4, 10, 5] });
    s.loaded('2B', { cell, entity: true, primitives: 1, box: [4, 4, 5, 5] });
    expect(s.loose).toEqual([]);

    // Erasing the one inside cannot shrink the box: nothing is measured.
    s.note([remove('2B')], 100);
    expect(s.take(head)!.cells).toEqual([{ cell, entities: 1, primitives: 9, box: [0, 0, 10, 10] }]);
    expect(s.loose).toEqual([]);
    s.saved(4);

    // Erasing the one at the side: the cell is measured, and its box goes with the save and stays the cell's.
    s.note([remove('2A')], 100);
    const batch = s.take(head)!;
    expect(s.loose).toEqual([cell]);
    s.tightened(cell, [0, 0, 6, 6]);
    expect(batch.cells).toEqual([{ cell, entities: 0, primitives: 5, box: [0, 0, 6, 6] }]);
    s.saved(5);
    expect(s.loose).toEqual([]);
    draw(s, 100, [1, 1, 2, 2]);
    s.note([put('64'), put('65')], 102);
    expect(s.take(head)!.cells).toEqual([{ cell, entities: 1, primitives: 6, box: [0, 0, 6, 6] }]);
  });

  it('leaves a cell without a box when a save takes the last entity out of it, also one well inside the box (3D views PRD F47)', () => {
    const s = saves();
    const cell = '1F:40:0:0';
    s.loaded('2A', { cell, entity: true, primitives: 4, box: [4, 4, 5, 5] });
    s.loaded('2B', { cell, entity: true, primitives: 1, box: [5, 5, 6, 6] });
    s.note([remove('2A'), remove('2B')], 100);
    expect(s.take(head)!.cells).toEqual([{ cell, entities: 0, primitives: 5, box: null }]);
    expect(s.loose).toEqual([]);
  });

  it('measures a cell again when a save moves an entity away from near a side of its box, and again after a failed save', () => {
    const s = saves();
    const cell = '1F:40:0:0';
    // Within a hundredth of the box's size of its top, so it may be what the box reaches to.
    s.loaded('2A', { cell, entity: true, primitives: 4, box: [1, 9.92, 2, 9.95] });
    s.reshaped('2A', [1, 4, 2, 5]);
    s.note([put('2A')], 100);
    // The move states the cell, so that the measured box can go with it.
    expect(s.take(head)!.cells.map(({ cell: name }) => name)).toEqual([cell]);
    expect(s.loose).toEqual([cell]);
    s.failed();
    expect(s.loose).toEqual([]);
    const again = s.take(head)!;
    expect(s.loose).toEqual([cell]);
    // Nothing left with a box; a cell the save does not state changes nothing.
    s.tightened('1F:40:1:1', [0, 0, 1, 1]);
    s.tightened(cell, null);
    expect(again.cells).toEqual([{ cell, entities: 2, primitives: 10, box: null }]);
    s.saved(4);
    // A record of this session's own, never saved and erased again, sends nothing and measures nothing.
    draw(s, 200, [0, 0, 10, 10]);
    s.note([put('C8'), remove('C8')], 202);
    expect(s.take(head)?.cells ?? []).toEqual([]);
    expect(s.loose).toEqual([]);
  });

  it('sends at most `max` operations a save, the head with the first, and the rest in the next', () => {
    const s = saves();
    for (let i = 0; i < 5; i++) s.placed(`${70 + i}`, { cell: '1F:40:0:0', entity: true, primitives: 1, box: [i, 0, i + 1, 1] });
    s.note([0, 1, 2, 3, 4].map((i) => put(`${70 + i}`)), 105);
    const first = s.take(head, 3)!;
    expect(first.ops.map((op) => (op.op === 'head' ? 'head' : op.handle))).toEqual(['70', '71', 'head']);
    expect(first.cells).toEqual([{ cell: '1F:40:0:0', entities: 4, primitives: 12, box: [0, 0, 10, 10] }]);
    expect(s.unsaved).toBe(true);
    expect(s.take(head, 3)).toBeNull();
    s.saved(4);
    const second = s.take(head, 3)!;
    expect(second.version).toBe(4);
    expect(second.ops.map((op) => (op.op === 'head' ? 'head' : op.handle))).toEqual(['72', '73', '74']);
    expect(second.cells).toEqual([{ cell: '1F:40:0:0', entities: 7, primitives: 15, box: [0, 0, 10, 10] }]);
    s.saved(5);
    expect(s.unsaved).toBe(false);
  });

  const handles = (batch: { ops: { op: string; handle?: string }[] }) => batch.ops.map((op) => op.handle ?? op.op);

  it('never parts an entity from the records that travel with it (surveying PRD S2)', () => {
    const s = saves();
    const cell = '1F:40:0:0';
    for (const n of [0, 1]) {
      s.placed(`7${n}`, { cell, entity: true, primitives: 1, box: [0, 0, 1, 1] });
      for (const part of ['A', 'B']) s.placed(`7${n}${part}`, { cell, entity: false, primitives: 0, box: null, with: `7${n}` });
    }
    const points = ['70', '70A', '70B', '71', '71A', '71B'];
    s.note(points.map(put), 100);
    // Room for five: the second point waits whole.
    expect(handles(s.take(head, 5)!)).toEqual(['70', '70A', '70B']);
    s.saved(4);
    expect(handles(s.take(head, 5)!)).toEqual(['71', '71A', '71B']);
    s.saved(5);
    // Its undo removes the attributes before their point.
    s.note([...points].reverse().map(remove), 100);
    expect(handles(s.take(head, 5)!)).toEqual(['71', '71A', '71B']);
    s.saved(6);
    expect(handles(s.take(head, 5)!)).toEqual(['70', '70A', '70B']);
    s.saved(7);
    // A change of the point alone moves it behind its attributes, and they still go together.
    s.note([put('70'), put('70A'), put('71'), put('71A'), put('70')], 100);
    expect(handles(s.take(head, 3)!)).toEqual(['70', '70A']);
    s.saved(8);
    expect(handles(s.take(head, 3)!)).toEqual(['71', '71A']);
  });

  it('saves the corners an entity gets later with it, in its cell, and deletes them when that is undone', () => {
    const s = saves();
    const corner = (handle: string): Operation => ({ op: 'put', handle, record: { $t: 'Vertex3D', owner: { $h: '64' } } });
    const cell = draw(s, 100, [1, 1, 2, 2]);
    s.note([put('64')], 101);
    s.take(head);
    s.saved(4);

    // The flat polyline becomes a 3D one under its own handle: a record per corner, which no command placed.
    s.note([put('64'), corner('70'), corner('71')], 114);
    const batch = s.take(head)!;
    expect(batch.ops.map((op) => (op.op === 'head' ? op.op : [op.op, op.handle, op.cell]))).toEqual([
      ['upsert', '64', cell],
      ['upsert', '70', cell],
      ['upsert', '71', cell],
      'head',
    ]);
    expect(batch.cells).toEqual([{ cell, entities: 3, primitives: 11, box: [0, 0, 10, 10] }]);
    s.saved(5);

    s.note([remove('70'), remove('71'), put('64')], 114);
    expect(s.take(head)!.ops.map((op) => (op.op === 'head' ? op.op : [op.op, op.handle, op.cell]))).toEqual([
      ['upsert', '64', cell],
      ['delete', '70', cell],
      ['delete', '71', cell],
    ]);
  });

  it('still refuses a record whose owner it does not know either', () => {
    const s = saves();
    s.note([{ op: 'put', handle: '70', record: { $t: 'Vertex3D', owner: { $h: '6F' } } }], 113);
    expect(() => s.take(head)).toThrow('has no place');
  });

  it('drops a large edit undone before it was saved at once, and sends what comes after it', () => {
    const s = saves();
    for (const n of [0, 1, 2, 3, 4]) s.placed(`7${n}`, { cell: '1F:40:0:0', entity: true, primitives: 1, box: [0, 0, 1, 1] });
    s.note(['70', '71', '72', '73'].map(put), 100);
    s.note([...['70', '71', '72', '73'].map(remove), put('74')], 100);
    expect(handles(s.take(head, 2)!)).toEqual(['74']);
    s.saved(4);
    expect(s.unsaved).toBe(false);
  });

  it('parts one that is larger than a save', () => {
    const s = saves();
    s.placed('70', { cell: '1F:40:0:0', entity: true, primitives: 1, box: [0, 0, 1, 1] });
    for (const n of [1, 2, 3]) s.placed(`7${n}`, { cell: '1F:40:0:0', entity: false, primitives: 0, box: null, with: '70' });
    s.note(['70', '71', '72', '73'].map(put), 100);
    expect(handles(s.take(head, 3)!)).toEqual(['70', '71', '72']);
    s.saved(4);
    expect(handles(s.take(head, 3)!)).toEqual(['73']);
  });

  it('sends the head\'s new records before what refers to them, and removes them after it', () => {
    const s = saves();
    const layer = { cell: null, entity: false, primitives: 0, box: null };
    s.placed('80', layer);
    s.loaded('5', layer);
    for (const n of [0, 1, 2]) s.placed(`7${n}`, { cell: '1F:40:0:0', entity: true, primitives: 1, box: [0, 0, 1, 1] });
    s.note([put('70'), put('71'), put('72'), put('80'), put('5')], 100);
    expect(handles(s.take(head, 3)!)).toEqual(['80', '5', '70']);
    s.saved(4);
    expect(handles(s.take(head, 3)!)).toEqual(['71', '72']);
    s.saved(5);
    s.note([remove('80'), put('5'), remove('70'), remove('71'), remove('72')], 100);
    expect(handles(s.take(head, 3)!)).toEqual(['5', '70', '71']);
    s.saved(6);
    expect(s.unsaved).toBe(true);
    expect(handles(s.take(head, 3)!)).toEqual(['72', '80']);
    s.saved(7);
    expect(s.unsaved).toBe(false);
  });

  it('joins the changes of saves whose rasters are drawn again at once', () => {
    const first = { version: 4, cells: ['a', 'b'], boxes: [[0, 0, 1, 1]] as [number, number, number, number][] };
    expect(joinedChange(null, first)).toBe(first);
    expect(joinedChange(first, { version: 5, cells: ['b', 'c'], boxes: [[2, 2, 3, 3]] })).toEqual({ version: 5, cells: ['a', 'b', 'c'], boxes: [[0, 0, 1, 1], [2, 2, 3, 3]] });
  });

  it('stops a save at `maxBytes` of records (D34), and sends a record larger than that alone', () => {
    const s = saves();
    for (let i = 0; i < 4; i++) s.placed(`${70 + i}`, { cell: '1F:40:0:0', entity: true, primitives: 1, box: [i, 0, i + 1, 1] });
    s.note([0, 1, 2, 3].map((i) => put(`${70 + i}`)), 100);
    const size = JSON.stringify(record(1)).length;
    const first = s.take(head, 100, size * 2)!;
    expect(first.ops.map((op) => (op.op === 'head' ? 'head' : op.handle))).toEqual(['70', '71']);
    s.saved(4);
    expect(s.take(head, 100, 1)!.ops.map((op) => (op.op === 'head' ? 'head' : op.handle))).toEqual(['72']);
    s.saved(5);
    expect(s.take(head)!.ops.map((op) => (op.op === 'head' ? 'head' : op.handle))).toEqual(['73']);
  });
});

describe('cells that look different (library update PRD S4)', () => {
  const cell = '1F:40:0:0';
  /** What a replaced definition's save holds: the head's records only (the block, its shapes), in no cell. */
  const definitionSaved = (s: EditSaves) => {
    s.placed('80', { cell: null, entity: false, primitives: 0, box: null });
    s.note([put('80')], 100);
  };

  it('names a cell in a save although no operation is in it, with the cell\'s numbers and its box grown to the redrawn boxes', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30]]);
    const batch = s.take(head)!;
    expect(batch.ops).toEqual([{ op: 'upsert', handle: '80', cell: null, value: record(1) }]);
    expect(batch.cells).toEqual([{ cell, entities: 2, primitives: 10, box: [0, 0, 30, 30] }]);
  });

  it('reports the cell and its boxes as what must be redrawn, once the save went through', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30], [40, 40, 50, 50]]);
    s.take(head);
    expect(s.saved(4)).toEqual({ version: 4, cells: [cell], boxes: [[20, 20, 30, 30], [40, 40, 50, 50]] });
  });

  it('leaves a cell\'s count of entities as it is: none of its records changed', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[1, 1, 2, 2]]);
    const batch = s.take(head)!;
    expect(batch.cells[0].entities).toBe(2);
    expect(batch.entityCount).toBe(2);
  });

  it('keeps a cell\'s box that already holds the boxes', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[1, 1, 2, 2]]);
    expect(s.take(head)!.cells[0].box).toEqual([0, 0, 10, 10]);
  });

  it('ignores a redrawn box that is null', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [null, [20, 20, 30, 30], null]);
    s.take(head);
    expect(s.saved(4)!.boxes).toEqual([[20, 20, 30, 30]]);
  });

  it('joins the boxes of several calls for one cell', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30]]);
    s.redrawn(cell, [[40, 40, 50, 50]]);
    const batch = s.take(head)!;
    expect(batch.cells[0].box).toEqual([0, 0, 50, 50]);
    expect(s.saved(4)!.boxes).toEqual([[20, 20, 30, 30], [40, 40, 50, 50]]);
  });

  it('names every cell that was redrawn', () => {
    const other: CellNumbers = { cell: '1F:40:1:0', entities: 1, primitives: 1, box: [100, 0, 110, 10] };
    const s = saves([{ cell, entities: 2, primitives: 10, box: [0, 0, 10, 10] }, other]);
    definitionSaved(s);
    s.redrawn(cell, [[1, 1, 2, 2]]);
    s.redrawn(other.cell, [[105, 5, 106, 6]]);
    s.take(head);
    expect(s.saved(4)!.cells).toEqual([cell, other.cell]);
  });

  it('names the cell once: the save after it does not name it again', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30]]);
    s.take(head);
    s.saved(4);
    definitionSaved(s);
    const next = s.take(head)!;
    expect(next.cells).toEqual([]);
    expect(s.saved(5)).toEqual({ version: 5, cells: [], boxes: [] });
  });

  it('names the cell again in the next save when the save failed', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30]]);
    s.take(head);
    s.failed();
    const again = s.take(head)!;
    expect(again.cells).toEqual([{ cell, entities: 2, primitives: 10, box: [0, 0, 30, 30] }]);
    expect(s.saved(4)).toEqual({ version: 4, cells: [cell], boxes: [[20, 20, 30, 30]] });
  });

  it('keeps the boxes of a failed save under those redrawn since', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn(cell, [[20, 20, 30, 30]]);
    s.take(head);
    s.redrawn(cell, [[40, 40, 50, 50]]);
    s.failed();
    s.take(head);
    expect(s.saved(4)!.boxes).toEqual([[20, 20, 30, 30], [40, 40, 50, 50]]);
  });

  it('does not name a cell the server does not have: it is saved with its records, or is gone', () => {
    const s = saves();
    definitionSaved(s);
    s.redrawn('1F:40:9:9', [[20, 20, 30, 30]]);
    const batch = s.take(head)!;
    expect(batch.cells).toEqual([]);
    expect(s.saved(4)).toEqual({ version: 4, cells: [], boxes: [] });
  });

  it('names a cell that also holds records of the save once, the records\' boxes first', () => {
    const s = saves();
    const made = draw(s, 100, [20, 20, 30, 25]);
    s.note([put('64'), put('65')], 100);
    s.redrawn(made, [[40, 40, 50, 50]]);
    const batch = s.take(head)!;
    expect(batch.cells).toEqual([{ cell: made, entities: 3, primitives: 11, box: [0, 0, 50, 50] }]);
    expect(s.saved(4)!.boxes).toEqual([[20, 20, 30, 25], [40, 40, 50, 50]]);
  });

  it('sends nothing for a redrawn cell alone: a save needs an operation or a header change', () => {
    const s = saves();
    s.redrawn(cell, [[20, 20, 30, 30]]);
    expect(s.take(head)).toBeNull();
  });
});
