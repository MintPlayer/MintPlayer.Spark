import type { CadDocument, Command, Entity, Operation, RecordObject } from '@mintplayer/mercator-cad';
import { EditSaves } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import type { StylesHost } from '../styles/styles-host';
import { placeLoadedRecords, placeOperations } from './sheet-modify';

// A new sheet's paper block has no stored cells (annotation PRD D9): what its command saves must put the layout and the block in the
// head, and every shape of the paper in a cell named after the block, so that the drawing opens again with the sheet and its texts.

const PAPER = 'A10';
const put = (handle: string, record: RecordObject): Operation => ({ op: 'put', handle, record });

describe('where a sheet command saves what it read from the cells (D38)', () => {
  // A drawing opened again: its sheet's views are in the cell of the sheet's block, and this session has touched none of them. The page
  // found it so: a view's scale changed after a reload went to the head as well, and the drawing no longer opened ("Record 27F is loaded
  // twice"); a view removed so had no place, and the save refused.
  const CELL = `${PAPER}:40:0:0`;
  const inCell = new Set(['A20', 'A21', 'A23']);
  const remove = (handle: string): Operation => ({ op: 'remove', handle });

  it('saves a changed view and a removed one in their cell, an attribute with its insert, and only the layout in the head', async () => {
    const saves = new EditSaves({ version: 1, cells: [{ cell: CELL, entities: 3, primitives: 3, box: [0, 0, 420, 297] }] }, 0x1000);
    const asked: string[][] = [];
    const host = {
      view: { saves },
      // As the worker does: the records a cell of these blocks holds get that cell.
      placeLoaded: async (owners: readonly string[], handles: readonly string[]) => {
        asked.push([...owners]);
        for (const handle of handles) if (owners.includes(PAPER) && inCell.has(handle)) saves.loaded(handle, { cell: CELL, entity: true, primitives: 1, box: null });
      },
    } as unknown as StylesHost;
    // The insert of the title block was read by a selection: the session knows its cell.
    saves.loaded('A23', { cell: CELL, entity: true, primitives: 1, box: null });
    const command: Command = {
      name: 'test',
      operations: [
        put('A20', { $t: 'Viewport', $k: 2, owner: { $h: PAPER }, scale: 250 }),
        remove('A21'),
        put('A22', { $t: 'AttributeEntity', $k: 3, owner: { $h: 'A23' }, value: '2' }),
        remove('A11'),
      ],
      inverses: [
        put('A11', { $t: 'Layout', name: 'Sheet 1', owner: { $h: 'D1' }, block: { $h: PAPER } }),
        put('A22', { $t: 'AttributeEntity', $k: 3, owner: { $h: 'A23' }, value: '1' }),
        put('A21', { $t: 'Viewport', $k: 3, owner: { $h: PAPER } }),
        put('A20', { $t: 'Viewport', $k: 2, owner: { $h: PAPER }, scale: 500 }),
      ],
    };

    await placeLoadedRecords(host, command, 0x1000);
    placeOperations(host, command.operations, 0x1000);
    expect(asked).toEqual([[PAPER, 'A23', 'D1']]);
    saves.note(command.operations, 0x1000);
    const batch = saves.take(() => ({}))!;
    const op = (handle: string) => batch.ops.find((one) => one.op !== 'head' && one.handle === handle) as { op: string; cell: string | null };
    expect(op('A20')).toEqual(expect.objectContaining({ op: 'upsert', cell: CELL }));
    expect(op('A21')).toEqual(expect.objectContaining({ op: 'delete', cell: CELL }));
    expect(op('A22')).toEqual(expect.objectContaining({ op: 'upsert', cell: CELL }));
    expect(op('A11')).toEqual(expect.objectContaining({ op: 'delete', cell: null }));
  });
});

describe('where a new sheet is saved', () => {
  const saves = new EditSaves({ version: 1, cells: [] }, 0x100);
  const host = { view: { saves } } as unknown as StylesHost;
  const operations = [
    put('A10', { $t: 'BlockRecord', name: '*Paper_Space1' }),
    put('A11', { $t: 'Layout', name: 'Sheet 1', block: { $h: 'A10' } }),
    put('A12', { $t: 'Viewport', $k: 0, owner: { $h: PAPER } }),
    put('A13', { $t: 'TextEntity', $k: 1, owner: { $h: PAPER }, value: 'Title' }),
  ];

  it('puts the layout and its block in the head, and the shapes in a cell of the block', () => {
    placeOperations(host, operations, 0x100);
    expect(saves.cellOf('A10')).toBeNull();
    expect(saves.cellOf('A11')).toBeNull();
    for (const handle of ['A12', 'A13']) expect(saves.cellOf(handle)).toMatch(new RegExp(`^${PAPER}:`));
  });

  it('saves them: the shapes go to the same cell, and the head records go with no cell', () => {
    saves.note(operations, 0x120);
    const batch = saves.take(() => ({}))!;
    const cellOf = (handle: string) => batch.ops.find((op) => op.op !== 'head' && op.handle === handle) as { cell: string | null };
    expect(cellOf('A10').cell).toBeNull();
    expect(cellOf('A12').cell).toBe(cellOf('A13').cell);
    expect(cellOf('A13').cell).toMatch(new RegExp(`^${PAPER}:`));
    // The cell is named, so the index lists it under the sheet's own block when the drawing opens again.
    expect(batch.cells.map((cell) => cell.cell)).toContain(cellOf('A13').cell);
  });
});

describe('how a sheet command counts what it makes (D41)', () => {
  // A later session measures what it reads and takes that off the cell when the shape goes. Counted as 1, a title block of 120
  // primitives made the cell's count negative when its sheet was deleted after a reload, and the server refused the save.
  it('measures each new shape as a save measures one, and counts the cell and its box by it', () => {
    const saves = new EditSaves({ version: 1, cells: [] }, 0x100);
    const operations = [
      put('A10', { $t: 'BlockRecord', name: '*Paper_Space1' }),
      put('A12', { $t: 'Viewport', $k: 0, owner: { $h: PAPER } }),
      put('A13', { $t: 'Insert', $k: 1, owner: { $h: PAPER } }),
    ];
    const shapes = [0xa12, 0xa13].map((handle) => ({ handle }));
    const document = { blockRecords: { entries: () => [{ entities: shapes }] } } as unknown as CadDocument;
    const measured = new Map<string, { primitives: number; box: [number, number, number, number] }>([
      ['A12', { primitives: 4, box: [10, 10, 410, 287] }],
      ['A13', { primitives: 120, box: [300, 10, 415, 60] }],
    ]);
    const host = { view: { saves }, measure: (_: CadDocument, entity: Entity) => measured.get(entity.handle.toString(16).toUpperCase())! } as unknown as StylesHost;
    placeOperations(host, operations, 0x100, document);
    saves.note(operations, 0x120);
    const batch = saves.take(() => ({}))!;
    expect(batch.cells).toEqual([expect.objectContaining({ entities: 2, primitives: 124, box: [10, 10, 415, 287] })]);
  });
});
