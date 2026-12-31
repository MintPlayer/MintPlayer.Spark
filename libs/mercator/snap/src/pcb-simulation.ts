import {
  PcbModelKind,
  PcbModelPin,
  PcbModelText,
  PcbParameter,
  PcbPin,
  PcbPinType,
  PcbSimulation,
  type BlockRecord,
  type PcbComponent,
  type PcbDesign,
  type PcbPart,
} from '@mintplayer/mercator-cad';
import { find } from '@mintplayer/circuit-models/catalog';
import { logicNodes, logicPart, logicPartNames } from '@mintplayer/circuit-models/digital';
import { chipPins, fitLogic, ModelSetting, PartPin, PinKind, propose, settingByValue, sheetFor, type PinNode } from '@mintplayer/circuit-models/proposal';
import { partValue as valueOfText } from '@mintplayer/circuit-spice/values';
import { amountOf, PINS_MODEL } from '@mintplayer/mercator-simulation';
import type { ModelChoice } from './pcb-simulation-choices';

// What a part is in a simulation (docs/mercator_simulation_PRD.md D16, D35, D37): the proposal for a component, the copy the design keeps, and what
// the page says about it. The rule itself and the models are packages of their own, which know nothing of a drawing.

/** The blocks of a drawing, by name. */
export interface Blocks {
  get(name: string): BlockRecord | null;
}

/** A pin of a component's symbol, as the window for its model shows it. */
export interface ComponentPin {
  /** Tells it from every other pin of the component: its number, or its gate as well where the number is no more than its name (EAGLE). */
  readonly id: string;
  readonly gate: string;
  readonly number: string;
  readonly name: string;
  readonly unconnected: boolean;
}

const pinKind = (type: PcbPinType): PinKind => {
  if (type === PcbPinType.Output) return PinKind.Output;
  if (type === PcbPinType.OpenCollector) return PinKind.OpenOutput;
  return type === PcbPinType.NotConnected ? PinKind.Unconnected : PinKind.Other;
};

const pinsOf = (component: PcbComponent, blocks: Blocks): [gate: string, pin: PcbPin][] =>
  component.gates.flatMap(({ name, symbolBlock }) => [...(blocks.get(symbolBlock)?.entities ?? [])].flatMap((entity) => (entity instanceof PcbPin ? [[name, entity] as [string, PcbPin]] : [])));

/** The pins of a component's symbols, each once: KiCad draws a pin that all gates share in each of them. EAGLE's have only a name, which another gate can have too. */
export function componentPins(component: PcbComponent, blocks: Blocks): ComponentPin[] {
  const pins = new Map<string, ComponentPin>();
  for (const [gate, { number, name, pinType }] of pinsOf(component, blocks)) {
    const id = name === number ? `${gate}:${number}` : number;
    if (!pins.has(id)) pins.set(id, { id, gate, number, name, unconnected: pinType === PcbPinType.NotConnected });
  }
  return [...pins.values()];
}

/** The pin that a model's node is on. A pin that all gates share is there under the first of them. */
export const modelPin = (pins: readonly ComponentPin[], { gate, pin }: { readonly gate: string; readonly pin: string }): ComponentPin | undefined =>
  pins.find((one) => one.number === pin && one.gate === gate) ?? pins.find((one) => one.number === pin);

const parameter = (name: string, value: string): PcbParameter => Object.assign(new PcbParameter(), { name, value });

/** The pins of a component as the rule reads them. */
export const partPins = (component: PcbComponent, blocks: Blocks): PartPin[] => pinsOf(component, blocks).map(([gate, pin]) => new PartPin(gate, pin.number, pin.name, pinKind(pin.pinType)));

/** The model that a component gets when nobody chose one (D37). Its kind is Unknown when the rule can't tell. */
export function proposedSimulation(component: PcbComponent, blocks: Blocks): PcbSimulation {
  const said = propose(component.name, component.prefix, component.description, partPins(component, blocks));
  return Object.assign(new PcbSimulation(), {
    // The numbers are the same ones (pcb.pg).
    kind: said.kind as number as PcbModelKind,
    part: said.part,
    settings: said.settings.map(({ name, value }) => parameter(name, String(value))),
    pins: said.nodes.map(({ unit, node, gate, number }) => Object.assign(new PcbModelPin(), { unit, node, gate, pin: number })),
  });
}

/** A model as it travels: from the library to a design, or from the window to the worker. A text comes with it, not by an id of a design. */
export interface SimulationSource {
  readonly kind: PcbModelKind;
  readonly part: string;
  readonly settings: readonly { readonly name: string; readonly value: string }[];
  readonly pins: readonly { readonly unit: number; readonly node: string; readonly gate: string; readonly pin: string }[];
  readonly text?: { readonly name: string; readonly entry: string; readonly text: string; readonly libraryId?: string } | null;
}

/** The design's own copy of a model text: the one it has already with the same content, or a new one. In place. */
function modelText(design: PcbDesign, { name, entry, text, libraryId = '' }: NonNullable<SimulationSource['text']>): number {
  const known = design.models.find((model) => model.text === text && model.entry === entry);
  if (known !== undefined) return known.id;
  const model = Object.assign(new PcbModelText(), { id: design.nextId++, name, entry, text, libraryId });
  design.models.push(model);
  return model.id;
}

/** A model that travelled, as the design keeps it. The user chose it, or whoever made the library's component. */
export function storedSimulation(design: PcbDesign, source: SimulationSource): PcbSimulation {
  return Object.assign(new PcbSimulation(), {
    kind: source.kind,
    part: source.kind === PcbModelKind.Part ? source.part : '',
    model: source.kind === PcbModelKind.Text && source.text ? modelText(design, source.text) : 0,
    settings: source.settings.map(({ name, value }) => parameter(name, value)),
    pins: source.pins.map(({ unit, node, gate, pin }) => Object.assign(new PcbModelPin(), { unit, node, gate, pin })),
    chosen: true,
  });
}

/** The model texts that nothing in the design names any more go. `parts` are all placed parts. In place. */
export function dropUnusedModels(design: PcbDesign, parts: Iterable<PcbPart>): void {
  const used = new Set([...design.components, ...parts].map(({ simulation }) => simulation?.model ?? 0));
  design.models = design.models.filter(({ id }) => used.has(id));
}

/** What a node of a logic model or of a chip's supply is called, after `app.simNode_`. The outputs q0 to q9 are called as they are. */
const LOGIC_LABELS: Record<string, string> = {
  a: 'inputA',
  b: 'inputB',
  y: 'output',
  d: 'data',
  j: 'j',
  k: 'k',
  s: 'set',
  r: 'reset',
  q: 'q',
  nq: 'notQ',
  clk: 'clock',
  set: 'set',
  clr: 'reset',
  nset: 'notSet',
  nclr: 'notReset',
  data: 'data',
  gate: 'dataGate',
  inh: 'inhibit',
  co: 'carry',
  vcc: 'supplyPlus',
  gnd: 'ground',
};

const modelPins = (nodes: readonly PinNode[]): ModelChoice['pins'] => nodes.map(({ unit, node, gate, number }) => ({ unit, node, gate, pin: number }));

/**
 * The logic models and the chip whose pins the user sets (D34), with the pins of this component on them. None of them is ever proposed for a part that
 * the rule doesn't know: the user picks it. The chip's other settings are `pin.<number>`, one for each of its nodes that isn't a supply.
 */
export function digitalChoices(component: PcbComponent, blocks: Blocks): ModelChoice[] {
  const pins = partPins(component, blocks);
  const choice = (part: string, nodes: string[], labels: string[], settings: string[], fitted: readonly PinNode[]): ModelChoice => ({
    kind: PcbModelKind.Part,
    part,
    nodes,
    labels,
    settings,
    maker: '',
    link: '',
    slow: false,
    pins: modelPins(fitted),
  });
  const logic = logicPartNames().map((name) => {
    const part = logicPart(name)!;
    const nodes = [...logicNodes(part.kind, part.activeLow), 'vcc', 'gnd'];
    // A part with a number has its supply pins; a generic one can do without.
    return choice(name, nodes, nodes.map((node) => LOGIC_LABELS[node] ?? node), name.startsWith('generic ') ? ['volt'] : [], fitLogic(name, pins));
  });
  const own = chipPins(pins);
  const numbers = [...new Set(own.map(({ node }) => node).filter((node) => node !== 'vcc' && node !== 'gnd'))];
  const nodes = [...numbers, 'vcc', 'gnd'];
  return [choice(PINS_MODEL, nodes, nodes.map((node) => (node === 'vcc' || node === 'gnd' ? LOGIC_LABELS[node] : '')), ['volt', 'ohm'], own), ...logic];
}

/** Where a model comes from, as the page says it beside the part (D35). */
export type ModelOrigin =
  /** With the numbers of a part's datasheet; not the maker's SPICE model. */
  | 'datasheet'
  /** With the usual numbers of its family. */
  | 'generic'
  /** By the value beside the part. */
  | 'value'
  /** A SPICE text the user added. */
  | 'text'
  /** A chip without a model: the user sets its pins, and its firmware does not run. */
  | 'pins'
  | 'notSimulated'
  | 'unknown';

export interface ModelFacts {
  readonly origin: ModelOrigin;
  /** The part whose datasheet it is, the generic model, or the text's name. */
  readonly name: string;
  readonly maker: string;
  /** The datasheet the numbers are from. */
  readonly link: string;
  /** Whether the model is known to miss the part's switching times. */
  readonly slow: boolean;
  /** The setting it can't do without and does not have, such as "volt"; empty when it has all. */
  readonly needs: string;
  /** The pins that do nothing in the simulation, by name or else by number. A pin that is not connected in the part itself is not one. */
  readonly idle: readonly string[];
}

const SETTINGS = ['volt', 'ohm'];
/** What the value beside a part is an amount of, for a part that has no more of a model than that. */
const UNITS: Partial<Record<PcbModelKind, string>> = { [PcbModelKind.Resistor]: 'Ohm', [PcbModelKind.Capacitor]: 'F', [PcbModelKind.Inductor]: 'H', [PcbModelKind.Battery]: 'V' };

/** The settings as numbers, with the one that the value beside the part gives. */
export function modelSettings(simulation: PcbSimulation, value: string): ModelSetting[] {
  const settings = simulation.settings.flatMap(({ name, value: text }) => {
    const number = valueOfText(text);
    return number === null ? [] : [new ModelSetting(name, number.value)];
  });
  const byValue = settingByValue(simulation.part);
  const number = byValue === '' || settings.some(({ name }) => name === byValue) ? null : valueOfText(value);
  return number === null ? settings : [...settings, new ModelSetting(byValue, number.value)];
}

function needed(simulation: PcbSimulation, value: string): string {
  const settings = modelSettings(simulation, value);
  if (sheetFor(simulation.part, settings) !== null) return '';
  return SETTINGS.find((name) => sheetFor(simulation.part, [...settings, new ModelSetting(name, 1)]) !== null) ?? '';
}

/** What the page says of a part's model. `value` is the text beside the part, `pins` those of its component. */
export function modelFacts(design: PcbDesign, simulation: PcbSimulation, value: string, pins: readonly ComponentPin[]): ModelFacts {
  const mapped = new Set(simulation.pins.map((pin) => modelPin(pins, pin)?.id));
  const facts = {
    name: '',
    maker: '',
    link: '',
    slow: false,
    needs: '',
    idle: pins.filter(({ id, unconnected }) => !unconnected && !mapped.has(id)).map(({ number, name }) => (name === '' || name === '~' ? number : name)),
  };
  switch (simulation.kind) {
    case PcbModelKind.Unknown:
      return { ...facts, origin: 'unknown', idle: [] };
    case PcbModelKind.NotSimulated:
      return { ...facts, origin: 'notSimulated', idle: [] };
    case PcbModelKind.Text: {
      const text = design.models.find(({ id }) => id === simulation.model);
      return text === undefined ? { ...facts, origin: 'unknown', idle: [] } : { ...facts, origin: 'text', name: text.name };
    }
    case PcbModelKind.Part: {
      // The page has a text of its own for it, not a name.
      if (simulation.part === PINS_MODEL) return { ...facts, origin: 'pins' };
      // A logic part has the usual numbers of its family.
      if (logicPart(simulation.part) !== null) return { ...facts, origin: 'generic', name: simulation.part };
      const part = find(simulation.part);
      const needs = needed(simulation, value);
      // A design can name a model that a later version of the catalogue no longer has.
      if (part === null && needs === '' && sheetFor(simulation.part, modelSettings(simulation, value)) === null) return { ...facts, origin: 'unknown', idle: [] };
      return { ...facts, origin: part !== null && part.link !== '' ? 'datasheet' : 'generic', name: simulation.part, maker: part?.maker ?? '', link: part?.link ?? '', slow: (part?.misses.length ?? 0) > 0, needs };
    }
    default: {
      // A resistor, a switch: a setting takes the place of the value.
      const own = simulation.kind === PcbModelKind.Switch || simulation.settings.length > 0;
      return { ...facts, origin: own ? 'generic' : 'value', needs: own || amountOf(value, UNITS[simulation.kind] ?? '') !== null ? '' : 'value' };
    }
  }
}

/** A placed part's model: its own, else its component's, else the proposal, which is not in the design yet. */
export function simulationOf(part: PcbPart, component: PcbComponent, blocks: Blocks): PcbSimulation {
  return part.simulation ?? component.simulation ?? proposedSimulation(component, blocks);
}
