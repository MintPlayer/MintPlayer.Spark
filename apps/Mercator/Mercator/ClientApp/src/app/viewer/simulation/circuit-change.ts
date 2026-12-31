import type { SimulationInput } from './simulation-input';

// What an edit did to a circuit that runs (docs/mercator_simulation_PRD.md D14): another value goes into the run, anything else stops it.

export type CircuitChange =
  | { readonly change: 'none' }
  /** Everything is where it was, but for these. Instruments go by their place in the running plan. */
  | {
      readonly change: 'values';
      readonly values: readonly { readonly part: number; readonly value: string }[];
      readonly settings: readonly { readonly instrument: number; readonly name: string; readonly value: string }[];
      readonly pins: readonly { readonly part: number; readonly name: string; readonly value: string }[];
    }
  | { readonly change: 'other' };

/** Settings of a part that say how a run begins or how it is operated, and nothing of what runs now (D13); and a flowchart's text, which is in the plan as `flow`. */
const STARTING = new Set(['closed', 'position', 'key', 'flow']);

/**
 * The circuit without the values, and without the order the sheets were read in: an edited object is read from another place, which gives every net and
 * pin another number.
 */
function shapeOf({ plan, nets, wires, pins, instruments, parts, supplies, grounds }: SimulationInput): string {
  const name = (net: number): string => nets[net]?.name ?? '';
  const sorted = (rows: unknown[]): string[] => rows.map((row) => JSON.stringify(row)).sort();
  return JSON.stringify([
    name(plan.ground),
    grounds.map(name).sort(),
    sorted(wires.map(({ owner, net, ends }) => [owner, name(net), ends])),
    sorted(pins.map(({ part, number, net, owner, x, y }) => [part, number, name(net), owner, x, y])),
    sorted(instruments.map(({ handle, kind, terminals }) => [handle, kind, terminals.map((terminal) => [terminal.name, name(terminal.net), terminal.x, terminal.y])])),
    sorted(supplies.map(({ part, pin, text }) => [part, pin, text])),
    sorted(
      plan.parts.map((part) => [
        part.id,
        part.kind,
        part.model,
        part.source?.text ?? '',
        part.source?.entry ?? '',
        part.flow ?? null,
        part.settings.filter((setting) => !STARTING.has(setting.name) && !setting.name.startsWith('pin.')).map((setting) => [setting.name, setting.text]),
        part.pins.map((pin) => [pin.unit, pin.node, name(pin.net)]).sort(),
      ]),
    ),
    // A part that is in the plan no more has gone from the circuit, though its symbol may still be there.
    sorted(parts.map(({ id, designator }) => [id, designator])),
  ]);
}

export function circuitChange(running: SimulationInput, now: SimulationInput): CircuitChange {
  if (shapeOf(running) !== shapeOf(now)) return { change: 'other' };
  const partsNow = new Map(now.plan.parts.map((part) => [part.id, part]));
  const values = running.plan.parts.flatMap((part) => {
    const value = partsNow.get(part.id)?.value;
    return value === undefined || value === part.value ? [] : [{ part: part.id, value }];
  });
  const pins = running.plan.parts.flatMap((part) =>
    (partsNow.get(part.id)?.settings ?? [])
      .filter(({ name, text }) => name.startsWith('pin.') && part.settings.find((setting) => setting.name === name)?.text !== text)
      .map(({ name, text }) => ({ part: part.id, name, value: text })),
  );
  const instrumentsNow = new Map(now.instruments.map((instrument) => [instrument.handle, instrument.settings]));
  const settings = running.instruments.flatMap(({ handle, settings: before }, instrument) =>
    Object.entries(instrumentsNow.get(handle) ?? {}).flatMap(([name, value]) => (before[name] === value ? [] : [{ instrument, name, value }])),
  );
  return values.length + settings.length + pins.length === 0 ? { change: 'none' } : { change: 'values', values, settings, pins };
}

/** The running circuit with the values of now, for the next comparison: its numbers stay those the engine knows. */
export function withValuesOf(running: SimulationInput, now: SimulationInput): SimulationInput {
  const planned = new Map(now.plan.parts.map((part) => [part.id, part]));
  const parts = new Map(now.parts.map((part) => [part.id, part]));
  const instruments = new Map(now.instruments.map((instrument) => [instrument.handle, instrument]));
  return {
    ...running,
    plan: Object.assign(Object.create(Object.getPrototypeOf(running.plan)), running.plan, {
      parts: running.plan.parts.map((part) => {
        const other = planned.get(part.id);
        return other === undefined ? part : Object.assign(Object.create(Object.getPrototypeOf(part)), part, { value: other.value, settings: other.settings });
      }),
    }),
    parts: running.parts.map((part) => parts.get(part.id) ?? part),
    instruments: running.instruments.map((instrument) => ({ ...instrument, settings: instruments.get(instrument.handle)?.settings ?? instrument.settings, designator: instruments.get(instrument.handle)?.designator ?? instrument.designator })),
  };
}
