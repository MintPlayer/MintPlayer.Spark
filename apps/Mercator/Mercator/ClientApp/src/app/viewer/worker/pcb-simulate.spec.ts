import { instrumentTerminals, PcbInstrument, PcbInstrumentKind, XYZ } from '@mintplayer/mercator-cad';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { circuitChange } from '../simulation/circuit-change';
import type { SimulationInput } from '../simulation/simulation-input';
import { CHAIN, OpenDesign } from './pcb-design-test-kit';
import { simulationInput } from './pcb-simulate';

// What a design gives the simulator (docs/mercator_simulation_PRD.md D1, D5, D13, D22): the circuit, and where everything of it is on the sheets.

/** An instrument with its first terminal at a point. */
function instrumentAt(kind: PcbInstrumentKind, x: number, y: number): PcbInstrument {
  const made = Object.assign(new PcbInstrument(), { kind, designator: '', location: new XYZ(0, 0, 0) });
  const [{ at }] = instrumentTerminals(made);
  made.location = new XYZ(x - at[0], y - at[1], 0);
  return made;
}
const circuit = (open: OpenDesign): Promise<SimulationInput> => simulationInput(open.host, open.document, open.design);
const pinOf = (input: SimulationInput, designator: string, number: string) => {
  const part = input.parts.find((each) => each.designator === designator)!;
  return input.pins.find((pin) => pin.part === part.id && pin.number === number)!;
};

afterEach(() => vi.unstubAllGlobals());

describe('the circuit of a design', () => {
  it('has the parts, pins, wires and instruments where they are on the sheet', async () => {
    const open = new OpenDesign(CHAIN);
    // Its plus is on the first pin of R1.
    await open.put([instrumentAt(PcbInstrumentKind.Supply, 14.92, 50)]);
    const input = await circuit(open);
    expect(input.parts.map(({ designator }) => designator).sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
    const [first, second] = [pinOf(input, 'R1', '2'), pinOf(input, 'R2', '1')];
    expect([input.nets[first.net].name, second.net]).toEqual(['A', first.net]);
    expect(input.wires.some(({ net }) => net === first.net)).toBe(true);
    const [supply] = input.instruments;
    expect([supply.designator, supply.settings['volt'], supply.terminals[0].net]).toEqual(['VS1', '5V', pinOf(input, 'R1', '1').net]);
    expect(input.plan.instruments[0].nets[0]).toBe(supply.terminals[0].net);
    expect(input.parts.every(({ places }) => places.length === 1)).toBe(true);
  });

  it('has the settings a part was given, with an undo step', async () => {
    const open = new OpenDesign(CHAIN);
    const [part] = await open.ids('R1');
    const before = await circuit(open);
    await open.change({ op: 'partSettings', part, settings: [{ name: 'pin.1', value: 'high' }] });
    const after = await circuit(open);
    expect(after.parts.find(({ id }) => id === part)?.settings['pin.1']).toBe('high');
    // The other parts of the kind are as they were.
    expect(after.parts.filter(({ settings }) => settings['pin.1'] !== undefined)).toHaveLength(1);
    await open.undo();
    expect(circuitChange(before, await circuit(open))).toEqual({ change: 'none' });
  });

  it('keeps which ground counts, and undoes it', async () => {
    const open = new OpenDesign(CHAIN);
    await open.change({ op: 'simulationGround', net: 'B' });
    expect(open.design.simulationGround).toBe('B');
    await open.undo();
    expect(open.design.simulationGround).toBe('');
  });
});
