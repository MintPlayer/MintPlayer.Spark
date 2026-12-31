import { BlockRecord, PcbInstrument, type PcbInstrumentKind, PcbComponent, PcbDesign, PcbGate, PcbParameter, PcbPart, PcbPin, PcbPinType } from '@mintplayer/mercator-cad';
import { Schematic, SchematicNet, SheetPin } from '@mintplayer/mercator-pcb';
import type { SheetInstrument, SimulatedSheets } from './pcb-simulation-plan';

// Schematics for the tests of the simulation, without a sheet to draw them on.

export type Pin = readonly [number: string, name: string, type?: PcbPinType];
const { Input, Output, PowerIn } = PcbPinType;

/** A design whose nets are given by the pins on them: "R1.A.1" is pin 1 of the gate A of R1. A gate is drawn when one of its pins is named. */
export class Drawing {
  readonly design = new PcbDesign();
  readonly schematic = new Schematic();
  readonly parts = new Map<number, PcbPart>();
  readonly nets: SchematicNet[] = [];
  readonly left = new Set<number>();
  readonly instruments: SheetInstrument[] = [];
  private readonly blocks = new Map<string, BlockRecord>();
  private readonly pins = new Map<string, number>();

  component(name: string, prefix: string, description: string, ...gates: Pin[][]): PcbComponent {
    const component = Object.assign(new PcbComponent(), { id: this.design.components.length + 1, name, prefix, description });
    component.gates = gates.map((pins, at) => {
      const block = new BlockRecord();
      block.name = `${name}-${at}`;
      for (const [number, pinName, pinType = PcbPinType.Passive] of pins) block.entities.push(Object.assign(new PcbPin(), { number, name: pinName, pinType }));
      this.blocks.set(block.name, block);
      return Object.assign(new PcbGate(), { name: 'ABC'[at], symbolBlock: block.name });
    });
    this.design.components.push(component);
    return component;
  }

  part(designator: string, component: PcbComponent, value = '', gates = 'ABC'): PcbPart {
    const part = Object.assign(new PcbPart(), { id: this.parts.size + 1, component: component.id, designator, gate: 'A' });
    if (value !== '') part.parameters.push(Object.assign(new PcbParameter(), { name: 'Value', value }));
    this.parts.set(part.id, part);
    for (const { name: gate, symbolBlock } of component.gates) {
      if (!gates.includes(gate)) continue;
      for (const { number, name } of this.blocks.get(symbolBlock)!.entities as PcbPin[]) {
        const id = 100 + this.schematic.pins.length;
        this.schematic.pins.push(Object.assign(new SheetPin(), { id, part: part.id, designator, gate, number, name }));
        this.pins.set(`${designator}.${gate}.${number}`, id);
      }
    }
    return part;
  }

  pin(name: string): number {
    const id = this.pins.get(name);
    if (id === undefined) throw new Error(`no pin ${name}`);
    return id;
  }

  net(name: string, pins: string, ground = false): number {
    this.nets.push(Object.assign(new SchematicNet(), { index: this.nets.length, name, ground, pins: pins.split(' ').map((pin) => this.pin(pin)) }));
    return this.nets.length - 1;
  }

  /** An instrument with its terminals on these nets; null for a terminal without a wire, which the netlist gives a net of its own. */
  instrument(kind: PcbInstrumentKind, nets: readonly (number | null)[], settings: Record<string, string> = {}): void {
    const entity = Object.assign(new PcbInstrument(), { kind, settings: Object.entries(settings).map(([name, value]) => Object.assign(new PcbParameter(), { name, value })) });
    const terminals = nets.map((net, at) => {
      const id = 9000 + 100 * this.instruments.length + at;
      if (net === null) this.nets.push(Object.assign(new SchematicNet(), { index: this.nets.length, name: `N${id}`, junctions: [id] }));
      else this.nets[net].junctions.push(id);
      return id;
    });
    this.instruments.push({ entity, terminals });
  }

  get sheets(): SimulatedSheets {
    return { schematic: this.schematic, nets: this.nets, parts: this.parts, instruments: this.instruments, blocks: { get: (name) => this.blocks.get(name) ?? null }, fitted: (part) => ({ fitted: !this.left.has(part.id), parameters: part.parameters }) };
  }
}

export const TWO: Pin[] = [['1', ''], ['2', '']];
export const LM358: Pin[][] = [
  [['1', '~', Output], ['2', '-', Input], ['3', '+', Input]],
  [['5', '+', Input], ['6', '-', Input], ['7', '~', Output]],
  [['4', 'V-', PowerIn], ['8', 'V+', PowerIn]],
];

/** A battery of 9 volt, a divider and a follower, on the gates of the LM358 that are asked for. */
export function follower(gates: string) {
  const d = new Drawing();
  const r = d.component('R', 'R', 'Resistor', TWO);
  d.part('BT1', d.component('Battery', 'BT', 'Battery', [['1', '+'], ['2', '-']]), '9V');
  d.part('R1', r, '10k');
  d.part('R2', r, '10k');
  d.part('U1', d.component('LM358', 'U', 'Dual Operational Amplifiers', ...LM358), '', gates);
  const vcc = d.net('VCC', 'BT1.A.1 R1.A.1 U1.C.8');
  const mid = d.net('MID', 'R1.A.2 R2.A.1 U1.A.3');
  const out = d.net('OUT', 'U1.A.1 U1.A.2');
  d.net('GND', 'BT1.A.2 R2.A.2 U1.C.4', true);
  return { d, vcc, mid, out };
}
