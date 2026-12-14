import type { Operation, RecordObject } from '@mintplayer/mercator-cad';
import { EditSaves } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import type { StylesHost } from '../styles/styles-host';
import { placeOperations } from './sheet-modify';

// A new sheet's paper block has no stored cells (annotation PRD D9): what its command saves must put the layout and the block in the
// head, and every shape of the paper in a cell named after the block, so that the drawing opens again with the sheet and its texts.

const PAPER = 'A10';
const put = (handle: string, record: RecordObject): Operation => ({ op: 'put', handle, record });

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
