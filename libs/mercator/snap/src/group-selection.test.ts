import { BlockRecord, blockModelSpaceName, CadDocument, Layer, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { packSnaps, SnapCellSet } from './cell-snaps';
import type { MeasureContext } from './measure-tool';
import { selectionOfGroups } from './order-groups';
import { EntityGeometry } from './primitives';
import { SelectionSet } from './selection';

// Group selection (PICKSTYLE 1, PRD §5.41): a pick of a member selects the group's members the page holds.

const X = 150_000;
const Y = 170_000;

function lines(ids: string[]): ReturnType<typeof packSnaps> {
  const document = new CadDocument();
  const layer = new Layer('0');
  document.layers.add(layer);
  const model = new BlockRecord(blockModelSpaceName);
  document.blockRecords.add(model);
  const pairs: [string, Line][] = ids.map((id, i) => {
    const line = new Line();
    line.startPoint = new XYZ(X, Y + i * 10, 0);
    line.endPoint = new XYZ(X + 4, Y + i * 10, 0);
    line.layer = layer;
    line.owner = model;
    model.entities.push(line);
    return [id, line];
  });
  return packSnaps(new EntityGeometry(new DrawContext(document), 'all'), pairs);
}

describe('group selection (§5.41)', () => {
  // Cell 4 holds A, B and C, one above the other; cell 5 holds D. The edit layer of '11' holds E.
  const snaps = new SnapCellSet();
  snaps.add(4, lines(['A', 'B', 'C']));
  snaps.add(5, lines(['D']));
  snaps.setEdits('11', lines(['E']));
  const where = (drawn: number[]): MeasureContext => ({ radius: 0.1, snaps, drawn, edits: '11' });

  it('finds the entities among the cells and the edit layer, with the cell each came from', () => {
    expect(snaps.locate(['B', 'D', 'E', 'Z'], [4, 5], '11')).toEqual([
      { handle: 'B', cell: 4 },
      { handle: 'D', cell: 5 },
      { handle: 'E', cell: null },
    ]);
  });

  it('leaves out what the page does not draw', () => {
    expect(snaps.locate(['B', 'D'], [4], undefined)).toEqual([{ handle: 'B', cell: 4 }]);
  });

  it('selects every member of the group a pick is in, in the cells it draws', () => {
    const groups = [{ handle: '50', name: 'ONE', description: '', selectable: true, members: ['A', 'C', 'D'] }];
    const selection = new SelectionSet();
    selection.expand = (entity, context) => snaps.locate(selectionOfGroups(groups, entity.handle), context.drawn, context.edits);
    selection.click([X + 2, Y], where([4, 5]));
    expect([...selection.handles].sort()).toEqual(['A', 'C', 'D']);
    expect(selection.entities().find((e) => e.handle === 'D')?.cell).toBe(5);
  });

  it('takes the whole group out with a Ctrl pick, and a window takes groups whole too', () => {
    const groups = [{ handle: '50', name: 'ONE', description: '', selectable: true, members: ['A', 'C'] }];
    const selection = new SelectionSet();
    selection.expand = (entity, context) => snaps.locate(selectionOfGroups(groups, entity.handle), context.drawn, context.edits);
    selection.click([X + 2, Y], where([4]));
    selection.click([X + 2, Y], where([4]), 'toggle');
    expect(selection.size).toBe(0);
    // A crossing that touches only B and C (the line at Y + 10 and Y + 20) takes A with C.
    selection.drag([X + 3, Y + 25], [X + 1, Y + 8], where([4]));
    expect([...selection.handles].sort()).toEqual(['A', 'B', 'C']);
  });

  it('is plain without the hook, as before', () => {
    const selection = new SelectionSet();
    selection.click([X + 2, Y], where([4]));
    expect([...selection.handles]).toEqual(['A']);
  });
});
