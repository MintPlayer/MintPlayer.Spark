import { describe, expect, it } from 'vitest';
import { Circuit, cutApart, fastenedParts, Schematic, SheetLabelKind, splitCircuit, SplitBoard, SplitInput, SplitNet, splitUnits, SplitUnit, type CircuitSplitAsk, type SchematicNet } from './index';
import { label, pin, wire } from './schematic.testing';

// "Suggest a split" (docs/mercator_multi_board_PRD.md D18, D19, S10): the division itself, what stays together in it, and where the schematic is cut for it.

const none = new Map<string, readonly number[]>();
const netNamed = (circuit: Circuit, name: string): SchematicNet => circuit.nets.find((net) => net.name === name)!;

/** A division of units of these areas, with these nets between them. */
function divide(areas: readonly number[], nets: readonly (readonly number[])[], boards: readonly Partial<SplitBoard>[], fixed: Readonly<Record<number, number>> = {}) {
  const input = new SplitInput();
  input.units = areas.map((area, at) => Object.assign(new SplitUnit(), { area, fixed: fixed[at] ?? -1 }));
  input.nets = nets.map((units) => Object.assign(new SplitNet(), { units: [...units] }));
  const share = areas.reduce((sum, area) => sum + area, 0) / boards.length;
  input.boards = boards.map((board) => Object.assign(new SplitBoard(), { room: 1e300, least: share / 2, most: share * 1.5, wanted: share, closed: false, ...board }));
  return splitUnits(input);
}

/** Two groups of four, each joined in a ring, and one net between the groups. */
const GROUPS: readonly (readonly number[])[] = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [3, 4]];

describe('the division', () => {
  it('parts two groups at the one net between them', () => {
    const { boardOf, over } = divide(Array(8).fill(1), GROUPS, [{}, {}]);
    expect(new Set(boardOf.slice(0, 4)).size).toBe(1);
    expect(new Set(boardOf.slice(4)).size).toBe(1);
    expect(boardOf[0]).not.toBe(boardOf[4]);
    expect(over).toBe(0);
  });

  it('gives the same answer to the same question', () => {
    const nets = Array.from({ length: 60 }, (_, i) => [i % 30, (i * 7 + 3) % 30]);
    const once = divide(Array(30).fill(1), nets, [{}, {}, {}]);
    expect(divide(Array(30).fill(1), nets, [{}, {}, {}]).boardOf).toEqual(once.boardOf);
  });

  it('leaves what is fixed where it is, and divides the rest round it', () => {
    const { boardOf } = divide(Array(8).fill(1), GROUPS, [{}, {}], { 5: 0, 1: 1 });
    expect(boardOf).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
  });

  it('puts nothing else on a board that takes no more', () => {
    const { boardOf } = divide(Array(8).fill(1), GROUPS, [{ closed: true }, {}, {}], { 0: 0 });
    expect(boardOf.filter((board) => board === 0)).toHaveLength(1);
    expect(new Set(boardOf)).toEqual(new Set([0, 1, 2]));
  });

  it('cuts more nets before it puts more on a board than fits, and says what is over when it fits nowhere', () => {
    // Without a limit the six that hang together would stay on one board.
    const nets = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]];
    const loose = { least: 0, most: 1e300 };
    const { boardOf, over } = divide(Array(6).fill(1), nets, [{ ...loose, room: 4 }, { ...loose, room: 4 }]);
    const on = [0, 1].map((board) => boardOf.filter((at) => at === board).length);
    expect([Math.max(...on) <= 4, over]).toEqual([true, 0]);
    expect(divide(Array(6).fill(1), nets, [{ ...loose, room: 2 }, { ...loose, room: 2 }]).over).toBeCloseTo(2);
  });
});

/** Six parts in a row, each with a wire to the next: A between the first two, B, C, D and E. */
function row(): Schematic {
  const s = new Schematic();
  for (let at = 0; at < 6; at++) {
    if (at > 0) pin(s, 1, at * 40 - 20, 0, `R${at + 1}`, '1', 0, at + 1);
    if (at < 5) pin(s, 1, at * 40, 0, `R${at + 1}`, '2', 0, at + 1);
    if (at === 0) continue;
    wire(s, 1, (at - 1) * 40, 0, at * 40 - 20, 0);
    label(s, 1, (at - 1) * 40, 0, 'ABCDE'[at - 1]);
  }
  return s;
}

const areas = (count: number): Map<number, number> => new Map(Array.from({ length: count }, (_, at) => [at + 1, 10]));
const open = { room: null, closed: false };
const ask = (over: Partial<CircuitSplitAsk> = {}): CircuitSplitAsk => ({ boards: [open, open], balance: 'between', areas: areas(6), fixed: new Map(), kept: new Set(), ...over });

/** The parts per board. */
function parted(schematic: Schematic, over: Partial<CircuitSplitAsk> = {}, sheets: Partial<ConstructorParameters<typeof Circuit>[0]> = {}): number[][] {
  const question = ask(over);
  const { boardOf } = splitCircuit(new Circuit({ schematic, symbols: none, ...sheets }), schematic, question);
  return question.boards.map((_, board) => [...boardOf].filter(([, on]) => on === board).map(([part]) => part));
}

describe('a circuit over boards', () => {
  it('is cut in the middle for boards that are as full as each other, with the first part on the first board', () => {
    expect(parted(row(), { balance: 'even' })).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(parted(row(), { balance: 'even', boards: [open, open, open] })).toEqual([[1, 2], [3, 4], [5, 6]]);
  });

  it('never cuts a net that is kept, and joins what a supply shares with nothing else', () => {
    expect(parted(row(), { balance: 'between', kept: new Set(['C']) }).some((parts) => parts.includes(3) && parts.includes(4))).toBe(true);
    const s = row();
    // A capacitor between supplies, beside the fourth.
    for (const [x, part, number] of [[100, 4, '3'], [102, 7, '1']] as const) {
      pin(s, 1, x, 20, `P${part}`, number, 0, part);
      label(s, 1, x, 20, '+5V', SheetLabelKind.Power);
    }
    const boards = parted(s, { areas: areas(7), balance: 'even' });
    expect(boards.find((parts) => parts.includes(7))).toContain(4);
  });

  it('divides by what has room, and keeps what is fixed to a closed board alone on it', () => {
    const sized = parted(row(), { boards: [{ room: 45, closed: false }, { room: 25, closed: false }], balance: 'between' });
    expect(sized.map((parts) => parts.length)).toEqual([4, 2]);
    const closed = parted(row(), { boards: [{ room: null, closed: true }, open, open], fixed: new Map([[6, 0]]), balance: 'even' });
    expect(closed[0]).toEqual([6]);
    expect(closed[1].length + closed[2].length).toBe(5);
  });

  /** The row with a symbol in D, between the fourth and the fifth: its wire stops at each side of it. */
  function rowWithSymbol(): { s: Schematic; symbols: ReadonlyMap<string, readonly number[]> } {
    const s = row();
    const at = s.wires.findIndex(({ x0 }) => x0 === 120);
    s.wires.splice(at, 1);
    wire(s, 1, 120, 0, 128, 0);
    wire(s, 1, 132, 0, 140, 0);
    return { s, symbols: new Map([['S', [wire(s, 1, 128, 0, 132, 0)]]]) };
  }

  it('cuts where the user put a symbol rather than beside it', () => {
    const { s, symbols } = rowWithSymbol();
    expect(parted(s, {}, { symbols })).toEqual([[1, 2, 3, 4], [5, 6]]);
  });

  it('keeps a net whole that the user keeps, also where a symbol stands in it; one that nobody asked for gives way to the symbol', () => {
    const { s, symbols } = rowWithSymbol();
    const apart = parted(s, { kept: new Set(['D']) }, { symbols });
    expect(apart.some((parts) => parts.includes(4) && parts.includes(5))).toBe(true);
    expect(apart.every((parts) => parts.length > 0)).toBe(true);
    expect(parted(s, {}, { symbols, pairs: new Set(['D']) })).toEqual([[1, 2, 3, 4], [5, 6]]);
  });

  it('leaves the signals of a crystal and of a pair on one board, as Send to board does', () => {
    const circuit = new Circuit({ schematic: row(), symbols: none, crystals: new Set([4]), pairs: new Set(['A']) });
    expect([...circuit.together].sort()).toEqual(['A', 'C', 'D']);
    expect(circuit.divisions([5]).flatMap(({ nets }) => nets.map(({ name }) => name)).filter((name) => circuit.together.has(name))).toEqual([]);
    expect(parted(row(), { balance: 'few' }, { crystals: new Set([4]) }).some((parts) => [3, 4, 5].every((part) => parts.includes(part)))).toBe(true);
  });
});

describe('a net that can not be cut', () => {
  it('keeps its parts together: pins on one point, or a wire without room for a symbol', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'R1', '1', 0, 1);
    pin(s, 1, 0, 0, 'R2', '1', 0, 2);
    pin(s, 1, 2, 0, 'R3', '1', 0, 3);
    pin(s, 1, 30, 0, 'R4', '1', 0, 4);
    wire(s, 1, 0, 0, 2, 0);
    wire(s, 1, 2, 0, 30, 0);
    const circuit = new Circuit({ schematic: s, symbols: none });
    expect(fastenedParts(s, circuit.nets[0]).map((parts) => [...parts].sort())).toEqual([[1, 2, 3]]);
    expect(parted(s, { areas: areas(4) })).toEqual([[1, 2, 3], [4]]);
  });

  it('is none that a label holds together', () => {
    const s = new Schematic();
    for (const [x, part] of [[0, 1], [50, 2]] as const) {
      pin(s, 1, x, 0, `R${part}`, '1', 0, part);
      label(s, 1, x, 0, 'SIG');
    }
    expect(fastenedParts(s, new Circuit({ schematic: s, symbols: none }).nets[0])).toEqual([]);
  });
});

describe('a net cut for more than two boards', () => {
  it('is cut once less than there are boards, along a wire', () => {
    const s = new Schematic();
    for (const [x, part] of [[0, 1], [40, 2], [80, 3]] as const) pin(s, 1, x, 0, `R${part}`, '1', 0, part);
    wire(s, 1, 0, 0, 40, 0);
    wire(s, 1, 40, 0, 80, 0);
    const circuit = new Circuit({ schematic: s, symbols: none });
    const { runs, names, failed } = cutApart(s, circuit.nets, (part) => part);
    expect(runs.map(({ x0, x1 }) => [x0, x1])).toEqual([[0, 40], [40, 80]]);
    expect([names, failed]).toEqual([[], []]);
  });

  it('gets a name of its own for each board but one where only a name joins them', () => {
    const s = new Schematic();
    const labels = [1, 2, 3].map((part) => {
      pin(s, 1, part * 50, 0, `R${part}`, '1', 0, part);
      return label(s, 1, part * 50, 0, 'SIG');
    });
    const { names, failed } = cutApart(s, new Circuit({ schematic: s, symbols: none }).nets, (part) => part);
    expect(names.map(({ name, other, labels: own }) => [name, other, own])).toEqual([
      ['SIG', 'SIG_2', [labels[0]]],
      ['SIG', 'SIG_3', [labels[1]]],
    ]);
    expect(failed).toEqual([]);
  });

  it('leaves a part that is on none of them out, and names a net that can not be cut', () => {
    const s = new Schematic();
    for (const [x, part] of [[0, 1], [1, 2], [50, 3]] as const) pin(s, 1, x, 0, `R${part}`, '1', 0, part);
    wire(s, 1, 0, 0, 1, 0);
    wire(s, 1, 1, 0, 50, 0);
    label(s, 1, 0, 0, 'SHORT');
    const { nets } = new Circuit({ schematic: s, symbols: none });
    expect(cutApart(s, nets, (part) => (part === 2 ? null : part)).failed).toEqual([]);
    expect(cutApart(s, nets, (part) => part).failed).toEqual(['SHORT']);
    expect(netNamed(new Circuit({ schematic: s, symbols: none }), 'SHORT').pins).toHaveLength(3);
  });
});
