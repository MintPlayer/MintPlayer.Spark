import { Insert, replaceCommand, transformEntity, translation } from '@mintplayer/mercator-cad';
import { offGridJoints } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexOf } from '../styles/styles-host';
import { onBoard, placedParts } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import { pcbDangling } from './pcb-check';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { connectionPoints, sheetItems } from './pcb-sheet';
import { settleOnSheet } from './sheet-grid';

// docs/mercator_pcb_followups_PRD.md D32: a part that MOVE leaves between two points of the grid goes to the grid, where WIRE reaches it.
// The chain's sheet is an imported one, off the grid as a whole.

afterEach(() => vi.unstubAllGlobals());

/** A part's gate on its sheet, as an edit copies it. */
async function gateOf(open: OpenDesign, designator: string) {
  const gate = (await placedParts(open.host)).find(({ entity }) => entity.pcb!.part!.designator === designator && !onBoard(open.document, entity))!;
  const owner = hexOf(gate.entity.owner!.handle);
  const handle = gate.records[0][0];
  const cell = (await sheetItems(open.host, owner)).get(handle)!.cell;
  const [copy] = await copiesOf(open.host, [{ handle, cell }]);
  return { owner, handle, copy, insert: copy.entity as Insert };
}

describe('a part moved on a sheet', () => {
  it('lands on the grid with its texts, and its wires stay on it', async () => {
    const open = new OpenDesign(CHAIN);
    const { owner, handle, copy, insert } = await gateOf(open, 'R1');
    const loose = (await pcbDangling(open.host, owner)).ends.length;
    const texts = insert.attributes.map(({ insertPoint }) => insertPoint.x - insert.insertPoint.x);

    transformEntity(insert, translation(3.3, 4.4));
    await settleOnSheet(open.host, owner, [copy], false);
    expect(offGridJoints(connectionPoints(insert))).toEqual([]);
    insert.attributes.forEach(({ insertPoint }, i) => expect(insertPoint.x - insert.insertPoint.x).toBeCloseTo(texts[i], 9));

    const command = open.host.recorded(await open.host.associated(owner, replaceCommand('Move', [copy])));
    await open.host.applyEdit(command.operations, [owner], 0);
    const after = await pcbDangling(open.host, owner);
    expect(after.ends.length).toBe(loose);
    const pins = connectionPoints((await sheetItems(open.host, owner)).get(handle)!.entity);
    expect(offGridJoints(pins)).toEqual([]);
    // The parts that did not move are where they were imported, and the page is told where a wire can join them.
    expect(after.offGrid.length).toBeGreaterThan(0);
  });

  it('stays where it is when the edit did not move it', async () => {
    const open = new OpenDesign(CHAIN);
    const { owner, copy, insert } = await gateOf(open, 'R1');
    const { x, y } = insert.insertPoint;
    await settleOnSheet(open.host, owner, [copy], false);
    expect([insert.insertPoint.x, insert.insertPoint.y]).toEqual([x, y]);
  });
});
