import { PcbModelKind } from '@mintplayer/mercator-cad';
import { fitNodes, PartPin, PinKind } from '@mintplayer/circuit-models/proposal';
import { Library } from '@mintplayer/circuit-spice/library';
import { problemsOf } from '@mintplayer/circuit-spice/offers';
import { spiceNumber } from '@mintplayer/circuit-spice/values';
import type { SimulationSource } from './pcb-simulation';
import { LONGEST_MODEL_TEXT } from './pcb-simulation-choices';

// The `Sim.*` fields of a user's own KiCad symbol as the component's simulation model (docs/mercator_simulation_PRD.md D16, D17, D20), written from
// KiCad's documentation of the fields. All of it is data: a parameter goes into a model text only as a name and a number, and a model file is read by
// our own reader alone (D26). Whatever cannot be taken over gives null, and the part gets the ordinary proposal. No pin is guessed.

/** A component as the KiCad reader has it. */
export interface KicadSimComponent {
  readonly name: string;
  readonly prefix: string;
  readonly description: string;
  readonly gates: readonly { readonly name: string; readonly pins: readonly { readonly number: string; readonly name: string }[] }[];
}

/** A model file that came with the symbols. */
export interface KicadModelFile {
  readonly name: string;
  readonly text: string;
}

export interface KicadSimulation {
  readonly source: SimulationSource;
  /** The model file the text came from; null when none was needed. */
  readonly file: string | null;
}

interface Pin {
  readonly gate: string;
  readonly number: string;
  readonly name: string;
}

type ModelPins = SimulationSource['pins'];

/** `a=1 b="two words"`, the names in lower case. Also reads `Sim.Pins`, whose names are pin numbers. */
function pairs(text: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [, name, quoted, plain] of text.matchAll(/([^\s="]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"]*))/g)) {
    found.set(name.toLowerCase(), quoted === undefined ? plain : quoted.replace(/\\(.)/g, '$1'));
  }
  return found;
}

/** The pins of all gates, each number once. */
function pinsOf(component: KicadSimComponent): Pin[] {
  const pins = new Map<string, Pin>();
  for (const gate of component.gates) {
    for (const { number, name } of gate.pins) if (number !== '' && !pins.has(number)) pins.set(number, { gate: gate.name, number, name });
  }
  return [...pins.values()];
}

/**
 * The pin on each node, by `Sim.Pins` ("symbol pin = model pin"; a model pin is a node's name, or its place from 1). Without the field, by the
 * names of the pins alone. Null when the field names a pin that is not there.
 */
function mapped(component: KicadSimComponent, field: string, nodes: readonly string[]): ModelPins | null {
  const pins = pinsOf(component);
  if (field.trim() === '') {
    const all = pins.map(({ gate, number, name }) => new PartPin(gate, number, name, PinKind.Other));
    return fitNodes(component.name, component.prefix, component.description, all, [...nodes], false).map(({ unit, node, gate, number }) => ({ unit, node, gate, pin: number }));
  }
  const result: ModelPins[number][] = [];
  for (const [number, model] of pairs(field)) {
    const pin = pins.find((one) => one.number.toLowerCase() === number);
    if (pin === undefined) return null;
    const wanted = model.toLowerCase();
    const node = nodes.find((one) => one.toLowerCase() === wanted) ?? (/^\d+$/.test(wanted) ? nodes[Number(wanted) - 1] : undefined);
    // A pin on a node the model does not have here, such as a substrate, does nothing.
    if (node !== undefined) result.push({ unit: 0, node, gate: pin.gate, pin: pin.number });
  }
  return result;
}

const covers = (pins: ModelPins, nodes: readonly string[]): boolean => nodes.every((node) => pins.some((pin) => pin.node === node));

/** A resistor, a capacitor, an inductor or a battery: two pins, and the number the fields give, else the value beside the part. */
function byValue(component: KicadSimComponent, device: string, params: ReadonlyMap<string, string>, pinField: string): SimulationSource | null {
  const [kind, nodes, param, setting] = (
    {
      r: [PcbModelKind.Resistor, ['a', 'b'], 'r', 'ohm'],
      c: [PcbModelKind.Capacitor, ['a', 'b'], 'c', 'farad'],
      l: [PcbModelKind.Inductor, ['a', 'b'], 'l', 'henry'],
      v: [PcbModelKind.Battery, ['p', 'n'], 'dc', 'volt'],
    } as const
  )[device as 'r' | 'c' | 'l' | 'v'];
  const two = pinsOf(component);
  if (two.length !== 2) return null;
  // KiCad names a passive's and a source's nodes + and -. Without the field the pins go by their numbers, pin 1 first, as KiCad takes them.
  const field = pinField.replace(/=\s*\+/g, `=${nodes[0]}`).replace(/=\s*-/g, `=${nodes[1]}`);
  const pins =
    field.trim() === ''
      ? [...two].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })).map(({ gate, number }, index) => ({ unit: 0, node: nodes[index], gate, pin: number }))
      : mapped(component, field, nodes);
  if (pins === null || pins.length !== 2 || !covers(pins, nodes)) return null;
  const amount = spiceNumber(params.get(param) ?? '');
  // A setting is written as a part's value is, where "1M" is a million: so the number itself, without SPICE's letter.
  return { kind, part: '', settings: amount === null ? [] : [{ name: setting, value: String(amount) }], pins, text: null };
}

/** A name for our own model, of the characters every SPICE takes. */
const entryOf = (name: string): string => `sim_${name.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`.slice(0, 100);

/** The model's parameters as `name=number`; null when one is something else, as a model without it would answer otherwise without saying so. */
function numbers(params: ReadonlyMap<string, string>): string[] | null {
  const result: string[] = [];
  for (const [name, value] of params) {
    if (!/^[a-z_][a-z0-9_]*$/.test(name) || spiceNumber(value) === null || !/^[-+0-9.a-zA-Z]+$/.test(value)) return null;
    result.push(`${name}=${value}`);
  }
  return result;
}

/** A diode or a transistor with its parameters in the symbol: a text of our own, a sub-circuit of one `.model` and its element. */
function ownText(component: KicadSimComponent, device: string, type: string, params: ReadonlyMap<string, string>, pinField: string): SimulationSource | null {
  const values = numbers(params);
  if (values === null || values.length === 0) return null;
  let kind: string;
  let letter: string;
  let nodes: string[];
  const switches: string[] = [];
  if (device === 'd' && type === '') [kind, letter, nodes] = ['D', 'd', ['a', 'k']];
  else if ((device === 'npn' || device === 'pnp') && (type === '' || type === 'gummelpoon')) [kind, letter, nodes] = [device.toUpperCase(), 'q', ['c', 'b', 'e']];
  else if ((device === 'njfet' || device === 'pjfet') && (type === '' || type === 'shichmanhodges')) [kind, letter, nodes] = [device === 'njfet' ? 'NJF' : 'PJF', 'j', ['d', 'g', 's']];
  else if ((device === 'nmos' || device === 'pmos') && type === 'vdmos') {
    [kind, letter, nodes] = ['VDMOS', 'm', ['d', 'g', 's']];
    if (device === 'pmos') switches.push('pchan');
  } else if ((device === 'nmos' || device === 'pmos') && /^mos[123]$/.test(type)) {
    [kind, letter, nodes] = [device.toUpperCase(), 'm', ['d', 'g', 's']];
    switches.push(`level=${type.slice(3)}`);
  } else return null;

  // A MOSFET of these levels has its body as a fourth node: the symbol's own pin for it, else the source.
  const body = kind === 'NMOS' || kind === 'PMOS';
  const all = body ? [...nodes, 'b'] : nodes;
  const pins = mapped(component, pinField, all);
  if (pins === null || !covers(pins, nodes)) return null;
  const ports = body && pins.some((pin) => pin.node === 'b') ? all : nodes;
  const element = body && ports === nodes ? [...nodes, 's'] : ports;
  const entry = entryOf(component.name);
  const text = [
    "* From the KiCad symbol's Sim fields.",
    `.subckt ${entry} ${ports.join(' ')}`,
    `.model m ${kind}(${[...switches, ...values].join(' ')})`,
    `${letter}1 ${element.join(' ')} m`,
    '.ends',
    '',
  ].join('\n');
  if (text.length > LONGEST_MODEL_TEXT) return null;
  const library = Library.read(text);
  const offer = library.offers.find(({ name }) => name === entry);
  if (offer === undefined || problemsOf(library, offer).length > 0) return null;
  return { kind: PcbModelKind.Text, part: '', settings: [], pins: pins.filter((pin) => ports.includes(pin.node)), text: { name: component.name.slice(0, 200), entry, text } };
}

const baseName = (path: string): string => path.split(/[\\/]/).at(-1)!.toLowerCase();

/** A model of a file that came along: the one `Sim.Name` says. */
function fromFile(component: KicadSimComponent, library: string, name: string, pinField: string, files: readonly KicadModelFile[]): KicadSimulation | null {
  if (library === '' || name === '' || name.length > 200) return null;
  const file = files.find((one) => baseName(one.name) === baseName(library));
  if (file === undefined || file.text.length > LONGEST_MODEL_TEXT) return null;
  const offer = Library.read(file.text).offers.find((one) => one.name === name.toLowerCase());
  if (offer === undefined) return null;
  const nodes = [...offer.nodes];
  const pins = mapped(component, pinField, nodes);
  if (pins === null || pins.length === 0 || !covers(pins, nodes)) return null;
  const text = { name: offer.name.slice(0, 200), entry: offer.name, text: file.text };
  return { source: { kind: PcbModelKind.Text, part: '', settings: [], pins, text }, file: file.name };
}

/** What a component's `Sim.*` fields say it is in a simulation; null when they say nothing that can be taken over. */
export function kicadSimulation(
  component: KicadSimComponent,
  fields: readonly { readonly name: string; readonly value: string }[],
  files: readonly KicadModelFile[] = [],
): KicadSimulation | null {
  const field = new Map(fields.map(({ name, value }) => [name, value]));
  const of = (name: string): string => field.get(`Sim.${name}`)?.trim() ?? '';
  if (of('Enable') === '0') return { source: { kind: PcbModelKind.NotSimulated, part: '', settings: [], pins: [], text: null }, file: null };

  let device = of('Device').toLowerCase();
  let type = of('Type').toLowerCase();
  const params = pairs(of('Params'));
  let library = of('Library');
  let name = of('Name');
  // Raw SPICE: the element's letter, and its model's name and file, in the parameters.
  if (device === 'spice') {
    const letter = params.get('type')?.toLowerCase() ?? '';
    const model = params.get('model') ?? '';
    library = params.get('lib') || library;
    name = model || name;
    if (letter === 'r' || letter === 'c' || letter === 'l' || letter === 'v') {
      const param = letter === 'v' ? 'dc' : letter;
      const amount = model.replace(/^dc\s+/i, '');
      const source = byValue(component, letter, new Map(spiceNumber(amount) === null ? [] : [[param, amount]]), of('Pins'));
      return source === null || (model !== '' && spiceNumber(amount) === null) ? null : { source, file: null };
    }
    device = 'subckt';
    type = '';
  }

  let source: SimulationSource | null = null;
  if (device === 'r' || device === 'c' || device === 'l') source = type === '' || type === '=' ? byValue(component, device, params, of('Pins')) : null;
  else if (device === 'v') source = type === '' || type === 'dc' ? byValue(component, device, params, of('Pins')) : null;
  else if (library !== '') return fromFile(component, library, name, of('Pins'), files);
  else source = ownText(component, device, type, params, of('Pins'));
  return source === null ? null : { source, file: null };
}
