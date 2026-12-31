import type { ModelChoice, SimulationSource } from '@mintplayer/mercator-snap';
import type { PcbSimulationFacts } from '../annotate/annotation.protocol';

// What the window for a simulation model keeps while the user fills it (docs/mercator_simulation_PRD.md D16, D20): the pick, and a row for each pin
// on a node. The kinds are PcbModelKind's numbers: the drawing library is not in the page's own code.

export const KIND = { notSimulated: 1, resistor: 2, capacitor: 3, inductor: 4, battery: 5, switch: 6, part: 7, text: 8 } as const;

/** The pick: what Mercator proposes, nothing, a text of the user's, or one of our models by its key. */
export const PROPOSED = 'proposed';
export const NOTHING = 'nothing';
export const TEXT = 'text';
export const keyOf = ({ kind, part, nodes }: Pick<ModelChoice, 'kind' | 'part' | 'nodes'>): string => `${kind}:${part || nodes.length}`;

/** A pin on a node of the model, in one of its units; no pin yet when it is empty. */
export interface PinRow {
  readonly unit: number;
  readonly node: string;
  readonly pin: string;
}

type ModelPins = SimulationSource['pins'];

/** How many times the part has the model: two for a dual op-amp. */
export const unitsOf = (pins: ModelPins): number => Math.max(0, ...pins.map(({ unit }) => unit)) + 1;

/** The rows for a model: each node of each unit at least once. A pin on a node that the model does not have is left out. */
export function pinRows(nodes: readonly string[], pins: ModelPins, units = unitsOf(pins)): PinRow[] {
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
export function pinsOfRows(rows: readonly PinRow[], pins: PcbSimulationFacts['pins']): ModelPins {
  const gates = new Map(pins.map(({ number, gate }) => [number, gate]));
  const once = new Map(rows.filter(({ pin }) => gates.has(pin)).map((row) => [JSON.stringify([row.unit, row.node, row.pin]), row]));
  return [...once.values()].map(({ unit, node, pin }) => ({ unit, node, gate: gates.get(pin)!, pin }));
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
