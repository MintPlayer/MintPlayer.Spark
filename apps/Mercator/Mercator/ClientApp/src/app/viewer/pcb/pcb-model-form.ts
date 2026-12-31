import type { ComponentPin, ModelChoice, SimulationSource } from '@mintplayer/mercator-snap';
import type { PcbSimulationFacts } from '../annotate/annotation.protocol';

// What the window for a simulation model keeps while the user fills it (docs/mercator_simulation_PRD.md D16, D20): the pick, and a row for each pin
// on a node. The kinds are PcbModelKind's numbers: the drawing library is not in the page's own code.

export const KIND = { notSimulated: 1, resistor: 2, capacitor: 3, inductor: 4, battery: 5, switch: 6, part: 7, text: 8 } as const;

/** The pick: what Mercator proposes, nothing, a text of the user's, or one of our models by its key. */
export const PROPOSED = 'proposed';
export const NOTHING = 'nothing';
export const TEXT = 'text';
export const keyOf = ({ kind, part, nodes }: Pick<ModelChoice, 'kind' | 'part' | 'nodes'>): string => `${kind}:${part || nodes.length}`;

/** A pin (`ComponentPin.id`) on a node of the model, in one of its units; no pin yet when it is empty. */
export interface PinRow {
  readonly unit: number;
  readonly node: string;
  readonly pin: string;
}

type ModelPins = SimulationSource['pins'];

/** The model's pins by the ids of the component's; one that the component has no more is left out. */
export function pinIds(pins: readonly ComponentPin[], model: ModelPins): PinRow[] {
  return model.flatMap(({ unit, node, gate, pin }) => {
    // A pin that all gates share is there under the first of them.
    const found = pins.find((one) => one.number === pin && one.gate === gate) ?? pins.find((one) => one.number === pin);
    return found === undefined ? [] : [{ unit, node, pin: found.id }];
  });
}

/** How many times the part has the model: two for a dual op-amp. */
const unitsOf = (pins: readonly PinRow[]): number => Math.max(0, ...pins.map(({ unit }) => unit)) + 1;

/** The rows for a model: each node of each unit at least once. A pin on a node that the model does not have is left out. */
export function pinRows(nodes: readonly string[], pins: readonly PinRow[], units = unitsOf(pins)): PinRow[] {
  return Array.from({ length: units }, (_, unit) =>
    nodes.flatMap((node): PinRow[] => {
      const on = pins.filter((pin) => pin.unit === unit && pin.node === node);
      return on.length === 0 ? [{ unit, node, pin: '' }] : on.map(({ pin }) => ({ unit, node, pin }));
    }),
  ).flat();
}

/** The rows with one more for the node of row `at`, for a second pin on it. */
export const withRow = (rows: readonly PinRow[], at: number): PinRow[] => [...rows.slice(0, at + 1), { ...rows[at], pin: '' }, ...rows.slice(at + 1)];

/** The model's pins from the rows. A pin that is on a node twice counts once. */
export function pinsOfRows(rows: readonly PinRow[], pins: readonly ComponentPin[]): ModelPins {
  const known = new Map(pins.map((pin) => [pin.id, pin]));
  const once = new Map(rows.filter(({ pin }) => known.has(pin)).map((row) => [JSON.stringify([row.unit, row.node, row.pin]), row]));
  return [...once.values()].map(({ unit, node, pin }) => ({ unit, node, gate: known.get(pin)!.gate, pin: known.get(pin)!.number }));
}

/** What the window opens on: the model the part has. */
export function pickOf({ chosen, current, choices }: PcbSimulationFacts): string {
  if (!chosen) return PROPOSED;
  if (current.kind === KIND.notSimulated) return NOTHING;
  if (current.kind === KIND.text && current.text) return TEXT;
  const nodes = new Set(current.pins.map(({ node }) => node)).size;
  const known = choices.filter(({ kind, part }) => kind === current.kind && part === current.part);
  // Two switches differ by their nodes alone.
  const found = known.find((choice) => choice.nodes.length === nodes) ?? known[0];
  return found === undefined ? PROPOSED : keyOf(found);
}
