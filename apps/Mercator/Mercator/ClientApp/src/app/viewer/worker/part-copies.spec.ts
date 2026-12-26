import type { Insert } from '@mintplayer/mercator-cad';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hexOf } from '../styles/styles-host';
import { numberCopies } from './part-copies';
import { onBoard, placedParts } from './pcb-board';
import { copiesOf } from './pcb-board-edits';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { sheetItems } from './pcb-sheet';

// docs/mercator_pcb_followups_PRD.md D33: a duplicated capacitor was still C1, the same part, so the netlist joined the wires of both.

afterEach(() => vi.unstubAllGlobals());

/** Copies of these parts' gates, as COPY and a paste make them, before they are numbered. */
async function gatesOf(open: OpenDesign, ...designators: string[]): Promise<Insert[]> {
  const gates = (await placedParts(open.host)).filter(({ entity }) => designators.includes(entity.pcb!.part!.designator) && !onBoard(open.document, entity));
  const copies = await Promise.all(
    gates.map(async ({ entity, records }) => {
      const handle = records[0][0];
      const { cell } = (await sheetItems(open.host, hexOf(entity.owner!.handle))).get(handle)!;
      return (await copiesOf(open.host, [{ handle, cell }]))[0].entity as Insert;
    }),
  );
  return copies.sort((a, b) => a.pcb!.part!.designator.localeCompare(b.pcb!.part!.designator));
}

const designators = (gates: readonly Insert[]): string[] => gates.map(({ pcb }) => pcb!.part!.designator);
const ids = (gates: readonly Insert[]): number[] => gates.map(({ pcb }) => pcb!.part!.id);
const shown = (gate: Insert): string | undefined => gate.attributes.find(({ tagName }) => tagName.toUpperCase() === 'DESIGNATOR')?.value;

describe('a copied schematic part', () => {
  it('is a new part, with the next free designator and its text', async () => {
    const open = new OpenDesign(CHAIN);
    const before = await open.ids('R1', 'R2', 'R3', 'R4');
    const next = open.design.nextId;
    const copies = await gatesOf(open, 'R1', 'R2');
    const text = shown(copies[0]);

    const command = await numberCopies(open.host, 'Copy', copies, false);

    expect(designators(copies)).toEqual(['R5', 'R6']);
    expect(ids(copies)).toEqual([next, next + 1]);
    expect(before).not.toContain(next);
    if (text !== undefined) expect(shown(copies[0])).toBe(text.replace('R1', 'R5'));
    // The counter goes along in the step, and an undo gives it back.
    expect(command!.operations.map(({ op }) => op)).toEqual(['header']);
    expect(command!.inverses.map(({ op }) => op)).toEqual(['header']);
  });

  it('is a part for each copy that ARRAY makes', async () => {
    const open = new OpenDesign(CHAIN);
    const copies = [...(await gatesOf(open, 'R1')), ...(await gatesOf(open, 'R1'))];
    await numberCopies(open.host, 'Array', copies, false);
    expect(designators(copies)).toEqual(['R5', 'R6']);
    expect(new Set(ids(copies)).size).toBe(2);
  });

  it('stays the part it was when that was cut, but not in another design', async () => {
    const open = new OpenDesign(CHAIN);
    const cut = await gatesOf(open, 'R1');
    const [id] = ids(cut);
    await open.eraseGates('R1');

    expect(await numberCopies(open.host, 'Paste', cut, false)).toBeNull();
    expect([ids(cut), designators(cut)]).toEqual([[id], ['R1']]);

    expect(await numberCopies(open.host, 'Paste', cut, true)).not.toBeNull();
    expect(ids(cut)).not.toEqual([id]);
  });
});
