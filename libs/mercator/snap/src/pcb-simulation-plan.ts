import { PcbModelKind, type PcbComponent, type PcbDesign, type PcbPart, type PcbSimulation } from '@mintplayer/mercator-cad';
import type { Schematic, SchematicNet, SheetPin } from '@mintplayer/mercator-pcb';
import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { PlacedPart, PlacedPin, PlacedSetting, PlacedText, Plan } from '@mintplayer/mercator-simulation';
import { partValue } from './pcb-placeholders';
import { proposedSimulation, type Blocks } from './pcb-simulation';

// The schematic as the circuit builder takes it (docs/mercator_simulation_PRD.md §8.3). The numbers in it are the schematic's own: a net is its place
// in the netlist, a pin is SheetPin.id, and a part is PcbPart.id.

/** The sheets of a design, as far as the simulation needs them. */
export interface SimulatedSheets {
  readonly schematic: Schematic;
  readonly nets: readonly SchematicNet[];
  /** Each part once. */
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly blocks: Blocks;
  /** A part as the active variant has it: whether it is there, and its parameters. */
  readonly fitted: (part: PcbPart) => { readonly fitted: boolean; readonly parameters: PcbPart['parameters'] };
}

export interface SimulationPlan {
  readonly plan: Plan;
  /** The nets with a ground symbol, as their places in the netlist. The plan's ground is -1 when there is none, or when it isn't said which of them counts. */
  readonly grounds: readonly number[];
  /** The parts, by PcbPart.id, of which nothing is connected, or one of several units: that is not simulated, and the page says so. */
  readonly unwired: readonly number[];
}

/**
 * The pins on the sheets that are a pin of a model. A pin that all gates share is drawn in each of them and is one pin of the chip, whichever gate the
 * model names. Where a pin has no more than a name (EAGLE), the same name in another gate is another pin.
 */
const drawnPins = (drawn: readonly SheetPin[], { gate, pin }: { readonly gate: string; readonly pin: string }): SheetPin[] =>
  drawn.filter(({ number, name, gate: own }) => number === pin && (own === gate || name !== number));

function grouped<K, T>(all: readonly T[], keyOf: (one: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const one of all) {
    const group = groups.get(keyOf(one));
    if (group === undefined) groups.set(keyOf(one), [one]);
    else group.push(one);
  }
  return groups;
}

function placedPins({ pins }: PcbSimulation, drawn: readonly SheetPin[], netOf: ReadonlyMap<number, number>, wired: (pin: SheetPin) => boolean, open: () => number): { pins: PlacedPin[]; whole: boolean } {
  const unitsOf = grouped(pins, ({ gate, pin }) => `${gate}\n${pin}`);
  const units = grouped(pins, ({ unit }) => unit);
  // Half of an LM358 that is not connected is not simulated: the current that its inputs need would have nowhere to go, and then the whole circuit has no
  // answer. Its supply pins, which the other half shares, don't make it connected.
  const ownPin = ({ gate, pin }: { readonly gate: string; readonly pin: string }): boolean => new Set(unitsOf.get(`${gate}\n${pin}`)!.map(({ unit }) => unit)).size === 1;
  const there = [...units].filter(([, own]) => own.some((pin) => ownPin(pin) && drawnPins(drawn, pin).some(wired)));
  const placed = there.flatMap(([unit, own]) =>
    own.flatMap((pin) => {
      const found = drawnPins(drawn, pin);
      return found.length === 0 ? [new PlacedPin(open(), unit, pin.node, -1)] : found.map(({ id }) => new PlacedPin(id, unit, pin.node, netOf.get(id) ?? -1));
    }),
  );
  // A unit that is on no sheet is not reported here: the ERC does.
  const drawnUnits = [...units].filter(([, own]) => own.some((pin) => ownPin(pin) && drawnPins(drawn, pin).length > 0));
  return { pins: placed, whole: there.length === drawnUnits.length };
}

/** The parts and nets of a design for the circuit builder. `ground` names the net that counts as 0 volt, when the design has several grounds. */
export function simulationPlan(design: PcbDesign, { schematic, nets, parts, blocks, fitted }: SimulatedSheets, ground = ''): SimulationPlan {
  const grounds = nets.flatMap((net, at) => (net.ground ? [at] : []));
  const chosen = grounds.length === 1 ? grounds[0] : grounds.find((at) => nets[at].name === ground);
  const plan = new Plan(nets.length, chosen ?? -1);
  const netOf = new Map(nets.flatMap((net, at) => net.pins.map((pin) => [pin, at] as const)));
  const drawn = grouped(schematic.pins, ({ part }) => part);
  const components = new Map(design.components.map((component) => [component.id, component]));
  const texts = new Map(design.models.map(({ id, entry, text }) => [id, new PlacedText(id, entry, text)]));
  const proposals = new Map<number, PcbSimulation>();
  const proposed = (component: PcbComponent): PcbSimulation => {
    const known = proposals.get(component.id) ?? proposedSimulation(component, blocks);
    proposals.set(component.id, known);
    return known;
  };
  // A pin that is not on a sheet has a number of its own, which no pin of the sheets has.
  let open = 0;
  const wired = ({ id }: SheetPin): boolean => {
    const net = nets[netOf.get(id) ?? -1];
    return net !== undefined && (net.pins.length > 1 || net.ground);
  };
  const unwired: number[] = [];

  for (const part of parts.values()) {
    const { fitted: there, parameters } = fitted(part);
    if (!there) continue;
    const component = components.get(part.component);
    const simulation = component === undefined ? null : (part.simulation ?? component.simulation ?? proposed(component));
    const source = simulation?.kind === PcbModelKind.Text ? (texts.get(simulation.model) ?? null) : null;
    // The numbers of the kinds are the same ones (pcb.pg), but for a text, which the builder knows by its source.
    const kind = simulation === null || simulation.kind === PcbModelKind.Text ? ModelKind.Unknown : (simulation.kind as number as ModelKind);
    const placed = new PlacedPart(part.id, kind, partValue(parameters, component));
    if (simulation !== null) {
      placed.model = simulation.part;
      placed.source = source;
      placed.settings = simulation.settings.map(({ name, value }) => new PlacedSetting(name, value));
      const { pins, whole } = placedPins(simulation, drawn.get(part.id) ?? [], netOf, wired, () => --open);
      placed.pins = pins;
      // What has no pins on a model, such as a connector, or a part without a model, is not there to be connected.
      if (simulation.pins.length > 0 && !whole) unwired.push(part.id);
      if (simulation.pins.length > 0 && pins.length === 0) continue;
    }
    plan.parts.push(placed);
  }
  return { plan, grounds, unwired };
}
