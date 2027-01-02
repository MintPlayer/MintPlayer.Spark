import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { PcbInstrumentKind } from '@mintplayer/mercator-cad';
import { PlacedInstrument, PlacedPart, PlacedPin, PlacedSetting, Plan } from '@mintplayer/mercator-simulation';
import type { SimulatedInstrument, SimulatedPart, SimulationInput } from './simulation-input';
import type { CircuitReport } from './simulation.protocol';

// A circuit for the tests of the simulation: 5 V over two resistors of 1k, with a voltmeter over the second. Net 0 is ground, 1 is VIN and 2 is OUT.

const SHEET = 'A1';

export interface DividerOptions {
  readonly values?: readonly [string, string];
  readonly volt?: string;
  readonly settings?: Readonly<Record<string, string>>;
}

function resistor(id: number, value: string, a: number, b: number, settings: Readonly<Record<string, string>>): PlacedPart {
  const part = new PlacedPart(id, ModelKind.Resistor, value);
  part.pins = [new PlacedPin(id * 100, 0, 'a', a), new PlacedPin(id * 100 + 1, 0, 'b', b)];
  part.settings = Object.entries(settings).map(([name, text]) => new PlacedSetting(name, text));
  return part;
}

function placed(id: number, kind: number, nets: number[], settings: Readonly<Record<string, string>>): PlacedInstrument {
  const instrument = new PlacedInstrument(id, kind);
  instrument.nets = nets;
  instrument.settings = Object.entries(settings).map(([name, text]) => new PlacedSetting(name, text));
  return instrument;
}

/** R1 lies from (0,0) to (10,0), R2 from (20,0) to (30,0); a wire joins them. */
export function divider({ values = ['1k', '1k'], volt = '5V', settings = {} }: DividerOptions = {}): SimulationInput {
  const plan = new Plan(3, 0);
  plan.parts = [resistor(1, values[0], 1, 2, settings), resistor(2, values[1], 2, 0, {})];
  plan.instruments = [placed(0, PcbInstrumentKind.Supply, [1, 0], { volt }), placed(1, PcbInstrumentKind.Multimeter, [2, 0], { function: 'voltDc' })];
  const part = (id: number, value: string, x: number, own: Readonly<Record<string, string>>): SimulatedPart => ({
    id,
    designator: `R${id}`,
    value,
    component: 'RES',
    kind: ModelKind.Resistor,
    model: '',
    settings: own,
    operated: null,
    places: [{ handle: `${id}0`, owner: SHEET, box: [x, -1, x + 10, 1] }],
  });
  const instrument = (handle: string, designator: string, kind: PcbInstrumentKind, own: Readonly<Record<string, string>>, nets: readonly number[], x: number): SimulatedInstrument => ({
    handle,
    owner: SHEET,
    designator,
    kind,
    settings: own,
    box: [x, 20, x + 10, 30],
    terminals: nets.map((net, i) => ({ name: i === 0 ? '+' : '-', net, x: x + 10 * i, y: 20 })),
  });
  const pin = (id: number, of: number, number: string, net: number, x: number) => ({ id, part: of, number, name: number, net, owner: SHEET, x, y: 0 });
  return {
    plan,
    nets: [
      { name: 'GND', ground: true },
      { name: 'VIN', ground: false },
      { name: 'OUT', ground: false },
    ],
    grounds: [0],
    unwired: [],
    lost: [],
    supplies: [],
    parts: [part(1, values[0], 0, settings), part(2, values[1], 20, {})],
    pins: [pin(100, 1, '1', 1, 0), pin(101, 1, '2', 2, 10), pin(200, 2, '1', 2, 20), pin(201, 2, '2', 0, 30)],
    wires: [{ owner: SHEET, net: 2, ends: [10, 0, 20, 0] }],
    exits: [],
    instruments: [instrument('B1', 'VS1', PcbInstrumentKind.Supply, { volt }, [1, 0], 0), instrument('B2', 'XMM1', PcbInstrumentKind.Multimeter, { function: 'voltDc' }, [2, 0], 40)],
  };
}

/** What the check says of a circuit with nothing wrong. */
export const soundReport = (changes: Partial<CircuitReport> = {}): CircuitReport => ({ ready: true, grounded: true, powered: true, flaws: [], islands: [], clashes: [], highest: 5, ...changes });
