import { Trouble } from '@mintplayer/circuit-spice/problems';
import { PcbInstrumentKind, PcbModelKind } from '@mintplayer/mercator-cad';
import { Fault } from '@mintplayer/mercator-simulation';
import { netsInUse, type SimulationInput } from './simulation-input';
import type { CircuitReport, FlawFound } from './simulation.protocol';

// The check before a run in words for people (docs/mercator_simulation_PRD.md D5, D18, D22, D23): what is wrong, where, and what can be done about it.

/** What a line of the list offers to do. */
export type ProblemAction = 'model' | 'leaveOut' | 'ground' | 'panel' | 'connector';

export interface CircuitProblem {
  /** Unique in the list. */
  readonly id: string;
  /** `stop`: it does not run. `warn`: it runs, and the answer may not be what is meant. `note`: about the board, not about the run. */
  readonly level: 'stop' | 'warn' | 'note';
  /** A text's key, and what goes in its {0}, {1}. A value that starts with `app.` is a key itself. */
  readonly key: string;
  readonly args: readonly string[];
  /** PcbPart.id and an instrument's place, for its actions; -1 for none. */
  readonly part: number;
  readonly instrument: number;
  readonly place: { readonly owner: string; readonly x: number; readonly y: number } | null;
  readonly actions: readonly ProblemAction[];
}

type Place = CircuitProblem['place'];
const middleOf = (owner: string, [x0, y0, x1, y1]: readonly [number, number, number, number]): Place => ({ owner, x: (x0 + x1) / 2, y: (y0 + y1) / 2 });

export function circuitProblems(input: SimulationInput, report: CircuitReport): CircuitProblem[] {
  const parts = new Map(input.parts.map((part) => [part.id, part]));
  const pins = new Map(input.pins.map((pin) => [pin.id, pin]));
  const nameOf = (part: number): string => parts.get(part)?.designator ?? '';
  const placeOf = (part: number): Place => {
    const at = parts.get(part)?.places[0];
    return at === undefined ? null : middleOf(at.owner, at.box);
  };
  const instrumentPlace = (at: number): Place => {
    const instrument = input.instruments[at];
    return instrument === undefined ? null : middleOf(instrument.owner, instrument.box);
  };
  const problems: CircuitProblem[] = [];
  const add = (level: CircuitProblem['level'], key: string, args: readonly string[], about: Partial<Pick<CircuitProblem, 'part' | 'instrument' | 'place' | 'actions'>> = {}): void => {
    const part = about.part ?? -1;
    const instrument = about.instrument ?? -1;
    problems.push({
      id: [key, part, instrument, ...args].join('|'),
      level,
      key: `app.sim${key}`,
      args,
      part,
      instrument,
      place: about.place ?? (part >= 0 ? placeOf(part) : instrument >= 0 ? instrumentPlace(instrument) : null),
      actions: about.actions ?? [],
    });
  };

  // With several grounds the window asks which one counts.
  if (!report.grounded && input.grounds.length === 0) add('stop', 'NoGround', [], { actions: ['ground'] });
  report.flaws.forEach((flaw) => flawProblem(flaw, input, nameOf, add));
  for (const { pin, part, id } of input.supplies) if (id < 0 && report.grounded) add('stop', 'PinSupplyWrong', [nameOf(part), pin], { part });
  const used = netsInUse(input);
  for (const { stuck, pins: own, nets } of report.islands) {
    if (!stuck && own.length === 0 && !nets.some((net) => used.has(net))) continue;
    const named = own.flatMap((id) => pins.get(id) ?? []);
    const first = named[0];
    const text = named.length > 0 ? namesOf(named.map(({ part, number }) => `${nameOf(part)}.${number}`)) : namesOf(nets.map((net) => input.nets[net].name));
    add(stuck ? 'stop' : 'warn', stuck ? 'IslandStuck' : 'Island', [text], { place: first === undefined ? null : { owner: first.owner, x: first.x, y: first.y } });
  }
  for (const { parts: own, supplies, instruments, volt } of report.clashes) {
    const names = [
      ...own.map(nameOf),
      ...supplies.map((id) => {
        const supply = input.supplies.find((each) => each.id === id);
        return supply === undefined ? '' : `${nameOf(supply.part)}.${supply.pin}`;
      }),
      ...instruments.map((at) => input.instruments[at]?.designator ?? ''),
    ].filter((name) => name !== '');
    const about = instruments.length > 0 ? { instrument: instruments[0] } : own.length > 0 ? { part: own[0] } : {};
    // Two sources of one voltage in a loop are no clash, so a loop without volts left over is one of wires: the current in it is anybody's guess.
    add('stop', Math.abs(volt) > 0 && names.length > 1 ? 'Clash' : 'Shorted', [namesOf([...new Set(names)])], about);
  }
  for (const part of new Set(input.unwired)) add('warn', 'Unwired', [nameOf(part)], { part });
  for (const part of input.lost) add('warn', 'PinsNotFound', [nameOf(part)], { part, actions: ['model'] });
  if (!report.powered) add('warn', 'NoPower', []);

  // D5: a supply of the sheet does not go to the board, so the made board needs a way in for its power.
  const connected = new Set(input.pins.filter(({ part }) => parts.get(part)?.kind === PcbModelKind.NotSimulated).map(({ net }) => net));
  input.instruments.forEach(({ kind, designator, terminals }, at) => {
    const net = terminals[0]?.net ?? -1;
    if (kind === PcbInstrumentKind.Supply && net >= 0 && !connected.has(net)) add('note', 'NeedsConnector', [designator, input.nets[net].name], { instrument: at, actions: ['connector'] });
  });
  const order = { stop: 0, warn: 1, note: 2 };
  return problems.sort((a, b) => order[a.level] - order[b.level]);
}

const troubles = new Map<number, string>(Object.entries(Trouble).map(([name, value]) => [value, name]));

const MOST_NAMES = 6;
const namesOf = (names: readonly string[]): string => (names.length <= MOST_NAMES ? names.join(', ') : `${names.slice(0, MOST_NAMES).join(', ')}, …`);

function flawProblem({ fault, part, instrument, subject, trouble, line }: FlawFound, input: SimulationInput, nameOf: (part: number) => string, add: (level: CircuitProblem['level'], key: string, args: readonly string[], about?: Partial<CircuitProblem>) => void): void {
  if (instrument >= 0) {
    add('stop', 'InstrumentSetting', [input.instruments[instrument]?.designator ?? '', `app.simSetting_${subject}`], { instrument, actions: ['panel'] });
    return;
  }
  const name = nameOf(part);
  const choose = { part, actions: ['model', 'leaveOut'] as const };
  switch (fault) {
    case Fault.NoModel:
      add('stop', 'NoModel', [name], choose);
      return;
    case Fault.Unreadable:
      if (subject.trim() === '') add('stop', 'NoValue', [name], choose);
      else add('stop', 'Unreadable', [name, subject], choose);
      return;
    case Fault.MissingSetting:
      add('stop', 'MissingSetting', [name, `app.simSetting_${subject}`], choose);
      return;
    case Fault.MissingPin:
      add('warn', 'MissingPin', [name, subject], { part, actions: ['model'] });
      return;
    case Fault.Text:
      add('stop', line > 0 ? 'TextLine' : 'Text', [name, `app.simTrouble_${troubles.get(trouble) ?? 'Unreadable'}`, subject, String(line)], choose);
  }
}
