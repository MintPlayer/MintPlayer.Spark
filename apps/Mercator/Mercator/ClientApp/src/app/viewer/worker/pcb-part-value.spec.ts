import { replaceCommand, type Insert } from '@mintplayer/mercator-cad';
import { ownValue, setOwnValue, showValue } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexOf } from '../styles/styles-host';
import { annotationModify } from './annotation-modify';
import { onBoard, placedParts } from './pcb-board';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { pcbBom } from './pcb-fab';
import { pcbFabBoard } from './pcb-fab-board';

// #944: a value typed on a sheet is the part's own. The parts list and the fab files read it, on every copy of the part, and one undo takes it back.

/** The chain of resistors, with a symbol that shows its value. */
const WITH_VALUES = CHAIN.replace('</symbol></symbols>', '<text x="-2" y="3" size="1.778" layer="96">&gt;VALUE</text></symbol></symbols>');

async function placed(): Promise<OpenDesign> {
  const open = new OpenDesign(WITH_VALUES);
  await open.placeAll();
  return open;
}

/** A part's own value on its gate and on its footprint. */
async function values(open: OpenDesign, designator: string): Promise<{ gate: string | null; footprint: string | null }> {
  const copies = (await placedParts(open.host)).filter(({ entity }) => entity.pcb!.part!.designator === designator);
  const of = (board: boolean): string | null => ownValue(copies.find(({ entity }) => onBoard(open.document, entity) === board)!.entity.pcb!.part!);
  return { gate: of(false), footprint: of(true) };
}

/** What ATTEDIT does with a part's gate. */
async function attedit(open: OpenDesign, designator: string, value: string): Promise<void> {
  const copy = (await placedParts(open.host)).find(({ entity }) => entity.pcb!.part!.designator === designator && !onBoard(open.document, entity))!;
  const owner = hexOf(copy.entity.owner!.handle);
  // A selected shape names the cell it is stored in.
  const cell = open.host.view.cells.findIndex((one) => one.owner === owner);
  const request = { type: 'modify', seq: 1, owner, name: 'ATTEDIT', entities: [{ handle: copy.records[0][0], cell }] };
  await annotationModify(open.host, request as never, { kind: 'attribute', op: { op: 'fill', values: { VALUE: value } } });
}

const bom = async (open: OpenDesign): Promise<Record<string, string>> =>
  Object.fromEntries((await pcbBom(open.host, open.document, open.design, open.board(''))).map(({ designator, parameters }) => [designator, parameters['Value'] ?? '']));

afterEach(() => vi.unstubAllGlobals());

describe('a value typed on a sheet', () => {
  it('is in the parts list and on the board, and one undo takes it back', async () => {
    const open = await placed();
    const before = await values(open, 'R1');
    await attedit(open, 'R1', '5k1');
    await attedit(open, 'R2', '10k');

    expect(await values(open, 'R1')).toEqual({ gate: '5k1', footprint: '5k1' });
    expect(await bom(open)).toMatchObject({ R1: '5k1', R2: '10k' });
    const fab = await pcbFabBoard(open.host, open.document, open.design, open.board(''), 'Test');
    expect(Object.fromEntries(fab.parts.map(({ designator, value }) => [designator, value]))).toMatchObject({ R1: '5k1', R2: '10k' });

    await open.undo();
    await open.undo();
    expect(await values(open, 'R1')).toEqual(before);
  });

  it('that is emptied leaves the part its component’s value, on the board too', async () => {
    const open = await placed();
    await attedit(open, 'R1', '5k1');
    await attedit(open, 'R1', '');
    expect(await values(open, 'R1')).toEqual({ gate: null, footprint: null });
  });

  it('is on the footprint that is placed after it', async () => {
    const open = new OpenDesign(WITH_VALUES);
    await attedit(open, 'R1', '5k1');
    await open.placeAll();
    expect(await values(open, 'R1')).toEqual({ gate: '5k1', footprint: '5k1' });
  });

  it('reaches a frozen board when it is thawed', async () => {
    const open = await placed();
    const { footprint } = await values(open, 'R1');
    await open.change({ op: 'freeze', frozen: true });
    await attedit(open, 'R1', '5k1');
    expect(await values(open, 'R1')).toEqual({ gate: '5k1', footprint });
    await open.change({ op: 'freeze', frozen: false });
    expect(await values(open, 'R1')).toEqual({ gate: '5k1', footprint: '5k1' });
  });

  it('given to a footprint goes to the gate', async () => {
    const open = await placed();
    const copy = (await placedParts(open.host)).find(({ entity }) => entity.pcb!.part!.designator === 'R1' && onBoard(open.document, entity))!;
    setOwnValue(copy.entity.pcb!.part!, '5k1');
    showValue(copy.entity as Insert, '5k1');
    const owner = hexOf(copy.entity.owner!.handle);
    const command = open.host.recorded(await open.host.associated(owner, replaceCommand('Value', [copy])));
    await open.host.applyEdit(command.operations, [owner], 0);
    expect(await values(open, 'R1')).toEqual({ gate: '5k1', footprint: '5k1' });
  });
});
