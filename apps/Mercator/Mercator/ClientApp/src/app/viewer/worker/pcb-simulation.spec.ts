import type { SimulationSource } from '@mintplayer/mercator-snap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PcbSimulationFacts } from '../annotate/annotation.protocol';
import { onBoard, placedParts } from './pcb-board';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { exportSimulation } from './pcb-library';
import { partModel, simulationFacts, simulationText } from './pcb-simulation';
import { splitFacts } from './pcb-split';

// A part's simulation model in a design (docs/mercator_simulation_PRD.md D16, D20, D35): on its component, or on the part alone.

const TEXT = '.subckt MINE in out\nr1 in out 1k\n.ends';
const mine = (entry = 'mine'): SimulationSource => ({
  kind: 8,
  part: '',
  settings: [],
  pins: [
    { unit: 0, node: 'in', gate: 'G$1', pin: '1' },
    { unit: 0, node: 'out', gate: 'G$1', pin: '2' },
  ],
  text: { name: 'Mine', entry, text: TEXT, libraryId: '' },
});

const gate = async (open: OpenDesign, designator: string) => (await placedParts(open.host)).find(({ entity }) => entity.pcb!.part!.designator === designator && !onBoard(open.document, entity))!;
const facts = async (open: OpenDesign, ...designators: string[]): Promise<PcbSimulationFacts> => {
  const handles = await Promise.all(designators.map(async (designator) => (await gate(open, designator)).records[0][0]));
  return (await simulationFacts(open.host, open.document, open.design, handles))!;
};
const own = async (open: OpenDesign, designator: string) => (await gate(open, designator)).entity.pcb!.part!.simulation;

afterEach(() => vi.unstubAllGlobals());

describe('the simulation model of a part', () => {
  it('is what Mercator proposes, until one is chosen', async () => {
    const open = new OpenDesign(CHAIN);
    const found = await facts(open, 'R1');
    expect([found.chosen, found.own, found.current.kind, found.pins.length, found.symbols.length]).toEqual([false, false, 2, 2, 1]);
    expect(found.alike).toBeGreaterThan(1);
    expect(found.choices.length).toBeGreaterThan(30);
    expect(partModel(open.document, open.design, [(await gate(open, 'R1')).entity])?.origin).toBe('value');
    expect(await simulationFacts(open.host, open.document, open.design, [])).toBeNull();
    expect(partModel(open.document, open.design, [])).toBeNull();
  });

  it('is chosen for every part of the component, its text once in the design, and one undo takes it back', async () => {
    const open = new OpenDesign(CHAIN);
    await open.change({ op: 'simulation', parts: await open.ids('R1'), all: true, model: mine() });
    expect(open.design.models.map(({ name, text }) => [name, text])).toEqual([['Mine', TEXT]]);
    const other = await facts(open, 'R2');
    expect([other.chosen, other.own, other.current]).toEqual([true, false, mine()]);
    await open.undo();
    expect([open.design.models, (await facts(open, 'R2')).chosen]).toEqual([[], false]);
  });

  it('is chosen for one part alone; the others keep theirs, and choosing for all takes it away', async () => {
    const open = new OpenDesign(CHAIN);
    const parts = await open.ids('R1');
    await open.change({ op: 'simulation', parts, all: false, model: mine() });
    expect([(await own(open, 'R1'))?.chosen, await own(open, 'R2'), (await facts(open, 'R1', 'R2')).own]).toEqual([true, null, true]);
    await open.change({ op: 'simulation', parts, all: true, model: { kind: 1, part: '', settings: [], pins: [], text: null } });
    expect([await own(open, 'R1'), open.design.models, (await facts(open, 'R1')).current.kind]).toEqual([null, [], 1]);
    // The proposal again, for this part alone, while the component has a choice.
    await open.change({ op: 'simulation', parts, all: false, model: null });
    expect([(await own(open, 'R1'))?.kind, (await own(open, 'R1'))?.chosen]).toEqual([2, false]);
  });

  it('stays when a part goes to another board, and when the design is split', async () => {
    const open = new OpenDesign(CHAIN);
    await open.change({ op: 'simulation', parts: await open.ids('R1'), all: true, model: mine() });
    await open.change({ op: 'simulation', parts: await open.ids('R3'), all: false, model: mine('other') });
    const models = async () => Promise.all(['R1', 'R3'].map(async (designator) => (await facts(open, designator)).current.text?.entry));
    await open.send(['R3', 'R4'], { name: 'Display', copperLayers: 2 });
    expect(await models()).toEqual(['mine', 'other']);

    await open.undo();
    const board = open.design.boards[0];
    const half = { width: 0, height: 0, closed: false };
    const proposal = (await splitFacts(open.host, open.document, open.design, board, { boards: [half, half], balance: 'between', fixed: [], kept: null }))!;
    const boards = proposal.boards.map(({ parts, width, height }, at) => ({ name: `Half ${at + 1}`, width, height, parts: parts.map(({ part }) => part) }));
    expect(await open.boards({ do: 'split', name: 'Halves', kept: proposal.kept, boards })).toEqual(['pcbSplitMade:2']);
    expect(await models()).toEqual(['mine', 'other']);
  });

  it('goes to the library only when it was chosen', async () => {
    const open = new OpenDesign(CHAIN);
    const [component] = open.design.components;
    component.libraryId = 'pcbcomponents/1';
    expect(exportSimulation(open.host, 'pcbcomponents/1')).toBeNull();
    await open.change({ op: 'simulation', parts: await open.ids('R1'), all: true, model: mine() });
    const known = open.design.components.find(({ libraryId }) => libraryId === 'pcbcomponents/1');
    expect([known?.changedLocally, exportSimulation(open.host, 'pcbcomponents/1')]).toEqual([true, mine()]);
  });

  it('reads a text for the component it is for', () => {
    const open = new OpenDesign(CHAIN);
    const { id } = open.design.components[0];
    expect(simulationText(open.document, open.design, { component: id, text: TEXT, entry: '' })?.picked?.pins.map(({ node, pin }) => [node, pin])).toEqual([['in', '1'], ['out', '2']]);
    expect(simulationText(open.document, open.design, { component: 999, text: TEXT, entry: '' })).toBeNull();
  });
});
