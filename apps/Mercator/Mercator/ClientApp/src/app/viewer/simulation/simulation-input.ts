import type { PcbInstrumentKind } from '@mintplayer/mercator-cad';
import type { PinSupply } from '@mintplayer/mercator-snap';
import type { Plan } from '@mintplayer/mercator-simulation';

// What the page knows of a circuit it simulates (docs/mercator_simulation_PRD.md D1, D11 to D13): the plan for the engine, and where everything of it
// is on the sheets. The view's worker makes it from the design, once for each run. Plain data, so it can be sent from worker to worker.

/** An extent on a sheet: least x and y, greatest x and y. */
export type SheetBox = readonly [number, number, number, number];

export interface SimulatedNet {
  readonly name: string;
  readonly ground: boolean;
}

/** The nets that a part or an instrument is on. A terminal or a wire that nothing else is joined to has a net of its own, which says nothing. */
export const netsInUse = ({ pins, instruments }: Pick<SimulationInput, 'pins' | 'instruments'>): ReadonlySet<number> =>
  new Set([...pins.map(({ net }) => net), ...instruments.flatMap(({ terminals }) => terminals.map(({ net }) => net))]);

/** A piece of wire on a sheet. */
export interface SimulatedWire {
  readonly owner: string;
  readonly net: number;
  /** x0, y0, x1, y1. */
  readonly ends: readonly [number, number, number, number];
}

/** Where a net goes on somewhere else: a label, a power port or a port of a sheet. A current may leave a sheet there. */
export interface SimulatedExit {
  readonly owner: string;
  readonly net: number;
  readonly x: number;
  readonly y: number;
}

export interface SimulatedPin {
  /** The plan's PlacedPin.id. */
  readonly id: number;
  readonly part: number;
  readonly number: string;
  readonly name: string;
  readonly net: number;
  readonly owner: string;
  readonly x: number;
  readonly y: number;
}

/** What the user can do with a part while the circuit runs (D13): close it, change it over, or move its slider. */
export type Operated = 'switch' | 'change' | 'slider';

export interface SimulatedPart {
  /** PcbPart.id. */
  readonly id: number;
  readonly designator: string;
  readonly value: string;
  /** The component's name. */
  readonly component: string;
  /** PcbModelKind, and the name of one of our models. */
  readonly kind: number;
  readonly model: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly operated: Operated | null;
  /** Its gates on the sheets. */
  readonly places: readonly { readonly handle: string; readonly owner: string; readonly box: SheetBox }[];
}

export interface SimulatedInstrument {
  readonly handle: string;
  readonly owner: string;
  readonly designator: string;
  readonly kind: PcbInstrumentKind;
  readonly settings: Readonly<Record<string, string>>;
  readonly box: SheetBox;
  /** Each terminal's name, net (-1 for none) and place. */
  readonly terminals: readonly { readonly name: string; readonly net: number; readonly x: number; readonly y: number }[];
}

export interface SimulationInput {
  /** As data: the engine's worker gives it its functions back. */
  readonly plan: Plan;
  /** By their place in the netlist, as the plan has them. */
  readonly nets: readonly SimulatedNet[];
  /** The nets with a ground symbol. */
  readonly grounds: readonly number[];
  readonly unwired: readonly number[];
  /** The parts of whose model no pin is on the sheets. */
  readonly lost: readonly number[];
  readonly supplies: readonly PinSupply[];
  readonly parts: readonly SimulatedPart[];
  readonly pins: readonly SimulatedPin[];
  readonly wires: readonly SimulatedWire[];
  readonly exits: readonly SimulatedExit[];
  /** In the plan's order. */
  readonly instruments: readonly SimulatedInstrument[];
}
