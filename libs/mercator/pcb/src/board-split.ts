import { SplitBoard, SplitInput, SplitNet, SplitUnit, splitUnits } from './generated/split';
import type { Schematic } from './generated/schematic';
import type { Circuit } from './board-blocks';
import { fastenedParts } from './board-cut';

// "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19): which board each part of a circuit could go on. What stays together is joined first;
// the division itself is `split.pg`. Every other signal may lead to another board, also one without a board connection symbol yet.

/** How the boards are filled: as few connections as there can be, about the same on each board, or something in between. */
export type SplitBalance = 'few' | 'between' | 'even';

/** At least and at most this much of a board's fair share. */
const SHARES: Readonly<Record<SplitBalance, readonly [least: number, most: number]>> = { few: [0.15, Infinity], between: [0.5, 1.5], even: [0.85, 1.15] };

export interface CircuitSplitAsk {
  /** The room on each board, as parts take it ({@link partRoom}); null for one that gets the size its parts need. A closed one takes only what is `fixed` to it. */
  readonly boards: readonly { readonly room: number | null; readonly closed: boolean }[];
  readonly balance: SplitBalance;
  /** The room each part takes. Only these parts are divided. */
  readonly areas: ReadonlyMap<number, number>;
  /** The board a part has to be on, by its place among `boards`. */
  readonly fixed: ReadonlyMap<number, number>;
  /** The nets the user wants on one board, by name: whole, also where a board connection symbol stands in one. Those of {@link Circuit.together} come on top. */
  readonly kept: ReadonlySet<string>;
}

export interface CircuitSplit {
  /** The parts that stay together, the smallest id first, in that order. */
  readonly units: readonly (readonly number[])[];
  /** The board of each part, by its place. */
  readonly boardOf: ReadonlyMap<number, number>;
  /** The room that boards lack for what is on them. */
  readonly over: number;
}

/** The parts that go to a board together: those of a net that is kept, those no wire between can be cut, and a capacitor with its chip. */
function unitsOf(circuit: Circuit, schematic: Schematic, { areas, kept }: CircuitSplitAsk): number[][] {
  const root = new Map<number, number>([...areas.keys()].map((part) => [part, part]));
  const find = (part: number): number => {
    let at = part;
    while (root.get(at) !== at) at = root.get(at)!;
    root.set(part, at);
    return at;
  };
  const join = (parts: readonly number[]): void => {
    const own = parts.filter((part) => areas.has(part));
    for (const part of own.slice(1)) root.set(find(part), find(own[0]));
  };
  const whole = new Map<string, number[]>();
  for (const { net, name, supply, parts } of circuit.pieces) {
    if (supply) continue;
    if (kept.has(name)) whole.set(name, [...(whole.get(name) ?? []), ...parts]);
    // Nobody asked for these: where the user put a symbol in one, that counts.
    else if (circuit.together.has(name)) join(parts);
    else if (parts.length > 1) for (const group of fastenedParts(schematic, net)) join(group);
  }
  for (const parts of whole.values()) join(parts);
  for (const pair of circuit.follows) join(pair);
  const units = new Map<number, number[]>();
  for (const part of [...areas.keys()].sort((a, b) => a - b)) units.set(find(part), [...(units.get(find(part)) ?? []), part]);
  return [...units.values()];
}

/** What each board may take: its share of all parts, by its size when it has one. */
function boardsFor({ boards, balance }: CircuitSplitAsk, total: number, fixed: readonly number[]): SplitBoard[] {
  const open = boards.filter(({ closed }) => !closed);
  const taken = boards.reduce((sum, { closed }, at) => sum + (closed ? fixed[at] : 0), 0);
  const free = Math.max(0, total - taken);
  const fair = open.length === 0 ? 0 : free / open.length;
  const sized = open.reduce((sum, { room }) => sum + (room ?? 0), 0);
  const loose = open.filter(({ room }) => room === null).length;
  // With a size for every board each is as full as the others; beside boards without one, a board takes an equal part, as far as it has room.
  const small = open.reduce((sum, { room }) => sum + (room === null ? 0 : Math.min(room, fair)), 0);
  const wanted = (room: number | null): number => (loose === 0 ? (free * room!) / Math.max(sized, 1e-9) : room === null ? (free - small) / loose : Math.min(room, fair));
  const [least, most] = SHARES[balance];
  return boards.map(({ room, closed }, at) => {
    const share = closed ? fixed[at] : wanted(room);
    const limits = closed ? {} : { least: least * share, most: Number.isFinite(most) ? most * share : 1e300 };
    return Object.assign(new SplitBoard(), { room: room ?? 1e300, wanted: share, closed, ...limits });
  });
}

/** Boards that are alike to the division, with the one that has the first unit first: which of them is the first board says nothing to the user otherwise. */
function inOrder(boardOf: readonly number[], boards: CircuitSplitAsk['boards'], units: readonly SplitUnit[]): number[] {
  const held = new Set(units.map(({ fixed }) => fixed));
  const groups = new Map<number | null, number[]>();
  for (const [at, { room, closed }] of boards.entries()) if (!closed && !held.has(at)) groups.set(room, [...(groups.get(room) ?? []), at]);
  const now = boards.map((_, at) => at);
  const first = (board: number): number => {
    const found = boardOf.indexOf(board);
    return found < 0 ? boardOf.length : found;
  };
  for (const alike of groups.values()) [...alike].sort((a, b) => first(a) - first(b) || a - b).forEach((board, at) => (now[board] = alike[at]));
  return boardOf.map((board) => now[board]);
}

/** Divides the parts of a circuit over boards. The same question has the same answer. */
export function splitCircuit(circuit: Circuit, schematic: Schematic, ask: CircuitSplitAsk): CircuitSplit {
  const { areas, boards, fixed } = ask;
  const units = unitsOf(circuit, schematic, ask);
  const unitOf = new Map(units.flatMap((parts, at) => parts.map((part) => [part, at] as const)));
  const input = new SplitInput();
  input.units = units.map((parts) => {
    const board = parts.map((part) => fixed.get(part)).find((at) => at !== undefined && at < boards.length);
    return Object.assign(new SplitUnit(), { area: parts.reduce((sum, part) => sum + areas.get(part)!, 0), fixed: board ?? -1 });
  });

  // A net costs a pin for every board beyond the first. Where no symbol stands yet, parting it costs as much again: a place the user chose goes first.
  const joined = (parts: readonly number[]): number[] => [...new Set(parts.flatMap((part) => unitOf.get(part) ?? []))].sort((a, b) => a - b);
  const whole = new Map<string, number[]>();
  for (const { name, supply, parts } of circuit.pieces) if (!supply) whole.set(name, [...(whole.get(name) ?? []), ...parts]);
  const nets = [...whole.values(), ...circuit.pieces.filter(({ supply }) => !supply).map(({ parts }) => parts)].map(joined).filter((on) => on.length > 1);
  input.nets = nets.map((on) => Object.assign(new SplitNet(), { units: on }));

  const held = boards.map((_, at) => input.units.reduce((sum, unit) => sum + (unit.fixed === at ? unit.area : 0), 0));
  input.boards = boardsFor(ask, input.units.reduce((sum, { area }) => sum + area, 0), held);
  const { boardOf: found, over } = splitUnits(input);
  const boardOf = inOrder(found, boards, input.units);
  return { units, boardOf: new Map(units.flatMap((parts, at) => parts.map((part) => [part, boardOf[at]] as const))), over };
}
