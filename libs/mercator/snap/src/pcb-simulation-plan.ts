import { INSTRUMENT_SETTINGS, instrumentSetting, PcbModelKind, type PcbComponent, type PcbDesign, type PcbInstrument, type PcbPart, type PcbSimulation } from '@mintplayer/mercator-cad';
import type { Schematic, SchematicNet, SheetPin } from '@mintplayer/mercator-pcb';
import { ModelKind } from '@mintplayer/circuit-models/proposal';
import { InstrumentKind, PlacedInstrument, PlacedPart, PlacedPin, PlacedSetting, PlacedSupply, PlacedText, Plan, quantity } from '@mintplayer/mercator-simulation';
import { partValue } from './pcb-placeholders';
import { proposedSimulation, type Blocks } from './pcb-simulation';

// The schematic as the circuit builder takes it (docs/mercator_simulation_PRD.md §8.3). The numbers in it are the schematic's own: a net is its place
// in the netlist, a pin is SheetPin.id, and a part is PcbPart.id.

/** An instrument on a sheet, with the netlist's junction for each of its terminals, in the order of `instrumentTerminals`. */
export interface SheetInstrument {
  readonly entity: Pick<PcbInstrument, 'kind' | 'settings'>;
  readonly terminals: readonly number[];
}

/** The sheets of a design, as far as the simulation needs them. */
export interface SimulatedSheets {
  readonly schematic: Schematic;
  readonly nets: readonly SchematicNet[];
  /** Each part once. */
  readonly parts: ReadonlyMap<number, PcbPart>;
  readonly blocks: Blocks;
  /** The plan gives each its place in this list as its id. */
  readonly instruments?: readonly SheetInstrument[];
  /** A part as the active variant has it: whether it is there, and its parameters. */
  readonly fitted: (part: PcbPart) => { readonly fitted: boolean; readonly parameters: PcbPart['parameters'] };
}

/** What a setting of a connector is called that gives its pin a voltage (D5): the pin's number comes after it. */
export const PIN_SUPPLY = 'supply.';
/** The ids of these supplies start here, apart from the instruments', which a clash names in the same list. */
export const PIN_SUPPLY_ID = 1_000_000;

/** A voltage that comes in on a connector's pin (D5). */
export interface PinSupply {
  /** PlacedSupply.id; -1 when the pin's text is no voltage or it is on no net, and then the plan does not have it. */
  readonly id: number;
  readonly part: number;
  readonly pin: string;
  readonly text: string;
}

export interface SimulationPlan {
  readonly plan: Plan;
  /** The nets with a ground symbol, as their places in the netlist. The plan's ground is -1 when there is none, or when it isn't said which of them counts. */
  readonly grounds: readonly number[];
  /** The parts, by PcbPart.id, of which nothing is connected, or one of several units: that is not simulated, and the page says so. */
  readonly unwired: readonly number[];
  /** The parts on a sheet, by PcbPart.id, of whose model no pin is there: they are not simulated either, and the page says so. */
  readonly lost: readonly number[];
  readonly supplies: readonly PinSupply[];
}

/**
 * The pins on the sheets that are a pin of a model. A pin that all gates share is drawn in each of them and is one pin of the chip, whichever gate the
 * model names. Where a pin has no more than a name (EAGLE), the same name in another gate is another pin. Designs of before 2027-01-02 keep proposals
 * without a gate for parts that are known by their pins' numbers, such as KiCad's potentiometer: there the number alone tells the pin.
 */
const drawnPins = (drawn: readonly SheetPin[], { gate, pin }: { readonly gate: string; readonly pin: string }): SheetPin[] =>
  drawn.filter(({ number, name, gate: own }) => number === pin && (own === gate || gate === '' || name !== number));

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

/** The parts and nets of a design for the circuit builder. `ground` names the net that counts as 0 volt, when the design has several grounds (D22). */
export function simulationPlan(design: PcbDesign, { schematic, nets, parts, blocks, instruments = [], fitted }: SimulatedSheets, ground = design.simulationGround): SimulationPlan {
  const grounds = nets.flatMap((net, at) => (net.ground ? [at] : []));
  const chosen = grounds.length === 1 ? grounds[0] : grounds.find((at) => nets[at].name === ground);
  const plan = new Plan(nets.length, chosen ?? -1);
  const netOf = new Map(nets.flatMap((net, at) => net.pins.map((pin) => [pin, at] as const)));
  const terminals = new Set(instruments.flatMap((each) => each.terminals));
  const junctionNets = new Map(nets.flatMap((net, at) => net.junctions.filter((id) => terminals.has(id)).map((id) => [id, at] as const)));
  const measured = new Set(junctionNets.values());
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
    const at = netOf.get(id) ?? -1;
    return at >= 0 && (nets[at].pins.length > 1 || nets[at].ground || measured.has(at));
  };
  const unwired: number[] = [];
  const lost: number[] = [];
  const supplies: PinSupply[] = [];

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
      const own = drawn.get(part.id) ?? [];
      const { pins, whole } = placedPins(simulation, own, netOf, wired, () => --open);
      placed.pins = pins;
      // What has no pins on a model, such as a connector, or a part without a model, is not there to be connected.
      if (simulation.pins.length > 0 && !whole) unwired.push(part.id);
      if (simulation.pins.length > 0 && own.length > 0 && !simulation.pins.some((pin) => drawnPins(own, pin).length > 0)) lost.push(part.id);
      if (simulation.pins.length > 0 && pins.length === 0) continue;
    }
    plan.parts.push(placed);
    if (kind !== ModelKind.NotSimulated) continue;
    for (const { name, text } of placed.settings) {
      if (!name.startsWith(PIN_SUPPLY)) continue;
      const pin = name.slice(PIN_SUPPLY.length);
      const volt = quantity(text, 'V');
      const at = (drawn.get(part.id) ?? []).filter(({ number }) => number === pin).map(({ id }) => netOf.get(id) ?? -1).find((net) => net >= 0);
      const usable = volt !== null && at !== undefined && plan.ground >= 0;
      const id = usable ? PIN_SUPPLY_ID + plan.supplies.length : -1;
      if (usable) plan.supplies.push(new PlacedSupply(id, at, plan.ground, volt));
      supplies.push({ id, part: part.id, pin, text });
    }
  }
  plan.instruments = instruments.map(({ entity, terminals: own }, id) => {
    // The kinds have the same numbers. One from a newer version is on the sheet and does nothing.
    const placed = new PlacedInstrument(id, entity.kind as number as InstrumentKind);
    placed.nets = own.map((terminal) => {
      const at = junctionNets.get(terminal) ?? -1;
      // A terminal that nothing is wired to has a net of its own.
      return at >= 0 && nets[at].pins.length === 0 && !nets[at].ground && nets[at].junctions.filter((other) => terminals.has(other)).length < 2 ? -1 : at;
    });
    placed.settings = Object.keys(INSTRUMENT_SETTINGS[entity.kind] ?? {}).map((name) => new PlacedSetting(name, instrumentSetting(entity, name)));
    return placed;
  });
  return { plan, grounds, unwired, lost, supplies };
}
