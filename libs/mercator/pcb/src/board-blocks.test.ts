import { describe, expect, it } from 'vitest';
import { Circuit, cutNets, cutRound, Schematic, SheetLabelKind, symbolPlaces, wireRuns, type SchematicNet } from './index';
import { FlowNetwork, NEVER } from './flow';
import { junction, label, pin, wire } from './schematic.testing';

// The parts that stay together on one board, and where a board connection symbol parts them (multi-board PRD D44, D49, S15).

const [U1, U2, R1, C1, J1] = [1, 2, 3, 4, 5];
const none = new Map<string, readonly number[]>();
const netNamed = (circuit: Circuit, name: string): SchematicNet => circuit.nets.find((net) => net.name === name)!;

/** Two chips that a wire joins, and a supply both hang on, with a capacitor beside the second. */
function twoChips() {
  const s = new Schematic();
  pin(s, 1, 0, 0, 'U1', '1', 0, U1);
  pin(s, 1, 20, 0, 'U2', '1', 0, U2);
  const signal = wire(s, 1, 0, 0, 20, 0);
  pin(s, 1, 0, 10, 'U1', '2', 0, U1);
  label(s, 1, 0, 10, 'GND', SheetLabelKind.Power);
  pin(s, 1, 20, 10, 'U2', '2', 0, U2);
  label(s, 1, 20, 10, 'GND', SheetLabelKind.Power);
  pin(s, 1, 22, 10, 'C1', '1', 0, C1);
  label(s, 1, 22, 10, 'GND', SheetLabelKind.Power);
  pin(s, 1, 22, 14, 'C1', '2', 0, C1);
  label(s, 1, 22, 14, '+5V', SheetLabelKind.Power);
  pin(s, 1, 20, 14, 'U2', '3', 0, U2);
  label(s, 1, 20, 14, '+5V', SheetLabelKind.Power);
  return { s, signal };
}

/** The same two chips with a symbol between them: its one signal from x 8 to x 12. */
function divided() {
  const s = new Schematic();
  pin(s, 1, 0, 0, 'U1', '1', 0, U1);
  pin(s, 1, 20, 0, 'U2', '1', 0, U2);
  wire(s, 1, 0, 0, 8, 0);
  wire(s, 1, 12, 0, 20, 0);
  const signal = wire(s, 1, 8, 0, 12, 0);
  return { s, symbols: new Map([['S', [signal]]]) };
}

describe('the blocks of a circuit', () => {
  it('joins the parts of a signal, and not those of a supply', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 10, 0, 'R1', '1', 0, R1);
    wire(s, 1, 0, 0, 10, 0);
    pin(s, 1, 0, 10, 'U1', '2', 0, U1);
    pin(s, 1, 40, 10, 'U2', '2', 0, U2);
    label(s, 1, 0, 10, 'GND', SheetLabelKind.Power);
    label(s, 1, 40, 10, 'GND', SheetLabelKind.Power);
    pin(s, 1, 40, 0, 'U2', '1', 0, U2);
    pin(s, 1, 50, 0, 'J1', '1', 0, J1);
    wire(s, 1, 40, 0, 50, 0);
    expect(new Circuit({ schematic: s, symbols: none }).blocks).toEqual([[U1, R1], [U2, J1]]);
  });

  it('takes a net the user marked as a supply for one', () => {
    const s = new Schematic();
    for (const [x, part] of [[0, U1], [10, R1], [40, U2], [50, J1]] as const) pin(s, 1, x, 0, `P${part}`, '1', 0, part);
    wire(s, 1, 0, 0, 10, 0);
    wire(s, 1, 40, 0, 50, 0);
    for (const [x, part] of [[0, U1], [40, U2]] as const) {
      pin(s, 1, x, 10, `P${part}`, '2', 0, part);
      label(s, 1, x, 10, 'VBAT', SheetLabelKind.Global);
    }
    expect(new Circuit({ schematic: s, symbols: none }).blocks).toEqual([[U1, U2, R1, J1]]);
    expect(new Circuit({ schematic: s, symbols: none, supplies: new Set(['VBAT']) }).blocks).toEqual([[U1, R1], [U2, J1]]);
  });

  it('lets a part that only hangs on supplies go with the nearest that shares the most of them', () => {
    const { s } = twoChips();
    const circuit = new Circuit({ schematic: s, symbols: none });
    expect([...circuit.follows]).toEqual([[C1, U2]]);
    expect(circuit.blocks).toEqual([[U1, U2, C1]]);
  });

  it('parts the circuit at a symbol, while its net stays one', () => {
    const { s, symbols } = divided();
    const circuit = new Circuit({ schematic: s, symbols });
    expect(circuit.nets).toHaveLength(1);
    expect(circuit.pieces).toHaveLength(2);
    expect(circuit.blocks).toEqual([[U1], [U2]]);
    expect(circuit.symbolState('S')).toEqual({ complete: true, joins: [], samePart: null, going: [], round: [] });
  });

  it('says what still joins the two sides of a symbol', () => {
    const { s, symbols } = divided();
    pin(s, 1, 0, 5, 'U1', '2', 0, U1);
    pin(s, 1, 20, 5, 'U2', '2', 0, U2);
    label(s, 1, 0, 5, 'SDA');
    label(s, 1, 20, 5, 'SDA');
    const state = new Circuit({ schematic: s, symbols }).symbolState('S');
    expect(state.complete).toBe(false);
    expect(state.joins.map(({ name, from, to }) => ({ name, from, to }))).toEqual([{ name: 'SDA', from: U1, to: U2 }]);
    expect(state.going).toEqual([U1]);
  });

  it('says that a label leads the net of a signal round its symbol', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 20, 0, 'U2', '1', 0, U2);
    wire(s, 1, 0, 0, 8, 0);
    wire(s, 1, 12, 0, 20, 0);
    const signal = wire(s, 1, 8, 0, 12, 0);
    label(s, 1, 2, 0, 'CLK');
    label(s, 1, 18, 0, 'CLK');
    const circuit = new Circuit({ schematic: s, symbols: new Map([['S', [signal]]]) });
    const state = circuit.symbolState('S');
    expect(state).toMatchObject({ complete: false, samePart: null, joins: [{ name: 'CLK' }], round: [signal] });
    // One of the two labels gets another name, which is enough: the symbol joins the two sides already.
    const plan = cutRound(s, circuit.sidesOf(signal)![0].net, signal);
    expect(plan.names).toMatchObject([{ name: 'CLK', other: 'CLK_2' }]);
    expect(plan.names[0].labels).toHaveLength(1);
  });

  it('says that one part stands on both sides of a symbol', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 20, 0, 'U1', '2', 0, U1);
    wire(s, 1, 0, 0, 8, 0);
    wire(s, 1, 12, 0, 20, 0);
    const signal = wire(s, 1, 8, 0, 12, 0);
    expect(new Circuit({ schematic: s, symbols: new Map([['S', [signal]]]) }).symbolState('S')).toMatchObject({ complete: false, joins: [], samePart: U1 });
  });

  it('parts three boards in a ring with a symbol on each of its sides, and not with one missing', () => {
    const s = new Schematic();
    const symbols = new Map<string, readonly number[]>();
    const ring = [[U1, U2], [U2, R1], [R1, U1]] as const;
    ring.forEach(([a, b], at) => {
      const y = at * 10;
      pin(s, 1, 0, y, `A${at}`, `${at}a`, 0, a);
      pin(s, 1, 20, y, `B${at}`, `${at}b`, 0, b);
      wire(s, 1, 0, y, 8, y);
      wire(s, 1, 12, y, 20, y);
      symbols.set(`S${at}`, [wire(s, 1, 8, y, 12, y)]);
    });
    const whole = new Circuit({ schematic: s, symbols });
    expect(whole.blocks).toEqual([[U1], [U2], [R1]]);
    expect([...symbols.keys()].map((key) => whole.symbolState(key).complete)).toEqual([true, true, true]);
    // Its third signal as a plain wire again: U1 and R1 are one block, and both symbols still lead from one board to another.
    const missing = new Circuit({ schematic: s, symbols: new Map([...symbols].filter(([key]) => key !== 'S2')) });
    expect(missing.blocks).toEqual([[U1, R1], [U2]]);
    expect(missing.symbolState('S0').complete).toBe(true);
  });
});

describe('what goes with a part', () => {
  /** U1 and R1 on two nets, R1 and U2 on one. */
  const chain = (): Schematic => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 10, 0, 'R1', '1', 0, R1);
    wire(s, 1, 0, 0, 10, 0);
    pin(s, 1, 0, 5, 'U1', '2', 0, U1);
    pin(s, 1, 10, 5, 'R1', '2', 0, R1);
    wire(s, 1, 0, 5, 10, 5);
    pin(s, 1, 14, 0, 'R1', '3', 0, R1);
    pin(s, 1, 30, 0, 'U2', '1', 0, U2);
    wire(s, 1, 14, 0, 30, 0);
    pin(s, 1, 30, 8, 'U2', '2', 0, U2);
    pin(s, 1, 30, 12, 'U2', '3', 0, U2);
    pin(s, 1, 30, 16, 'U2', '4', 0, U2);
    return s;
  };

  it('finds the fewest nets to cut, and the parts that hang on the selected one', () => {
    const circuit = new Circuit({ schematic: chain(), symbols: none });
    const [first, second] = circuit.divisions([U1]);
    expect(first.parts).toEqual([U1, R1]);
    expect(first.nets).toHaveLength(1);
    expect(second.parts).toEqual([U1]);
    expect(second.nets).toHaveLength(2);
  });

  it('proposes nothing for whole blocks', () => {
    expect(new Circuit({ schematic: chain(), symbols: none }).divisions([U1, R1, U2])).toEqual([]);
  });

  it('never proposes to cut a net the user keeps on one board', () => {
    const s = chain();
    label(s, 1, 20, 0, 'ANT');
    const circuit = new Circuit({ schematic: s, symbols: none, kept: new Set(['ANT']) });
    expect(circuit.divisions([U1]).map(({ parts }) => parts)).toEqual([[U1]]);
  });

  it('takes the followers of what goes along', () => {
    const { s } = twoChips();
    const [division] = new Circuit({ schematic: s, symbols: none }).divisions([U2]);
    expect(division.parts).toEqual([U2, C1]);
    expect(division.nets).toHaveLength(1);
  });
});

describe('where the nets are cut', () => {
  it('splits a wire into runs where something joins it', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 30, 0, 'U2', '1', 0, U2);
    const through = wire(s, 1, 0, 0, 30, 0);
    pin(s, 1, 10, 8, 'R1', '1', 0, R1);
    wire(s, 1, 10, 0, 10, 8);
    junction(s, 1, 10, 0);
    const [net] = new Circuit({ schematic: s, symbols: none }).nets;
    expect(wireRuns(s, net).filter((run) => run.wire === through).map(({ x0, x1 }) => [x0, x1])).toEqual([[0, 10], [10, 30]]);
  });

  it('cuts the one wire that parts them, a branch and not the trunk', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 30, 0, 'U2', '1', 0, U2);
    wire(s, 1, 0, 0, 30, 0);
    pin(s, 1, 10, 8, 'R1', '1', 0, R1);
    const branch = wire(s, 1, 10, 0, 10, 8);
    junction(s, 1, 10, 0);
    const { nets } = new Circuit({ schematic: s, symbols: none });
    const plan = cutNets(s, nets, new Set([R1]));
    expect(plan.runs.map((run) => run.wire)).toEqual([branch]);
    expect(plan.names).toEqual([]);
    expect(plan.failed).toEqual([]);
  });

  it('gives the labels on one side another name when only a name joins them', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    const own = label(s, 1, 0, 0, 'SDA');
    pin(s, 1, 30, 0, 'U2', '1', 0, U2);
    label(s, 1, 30, 0, 'SDA');
    const { nets } = new Circuit({ schematic: s, symbols: none });
    expect(cutNets(s, nets, new Set([U1]))).toEqual({ runs: [], names: [{ name: 'SDA', other: 'SDA_2', kind: SheetLabelKind.Local, labels: [own], sheet: 1 }], failed: [] });
  });

  it('says that two pins on one point can not be parted', () => {
    const s = new Schematic();
    pin(s, 1, 0, 0, 'U1', '1', 0, U1);
    pin(s, 1, 0, 0, 'U2', '1', 0, U2);
    const { nets } = new Circuit({ schematic: s, symbols: none });
    expect(cutNets(s, nets, new Set([U1])).failed).toEqual([nets[0].name]);
  });

  it('has nothing to cut where a symbol divides a net already', () => {
    const { s, symbols } = divided();
    const circuit = new Circuit({ schematic: s, symbols });
    expect(cutNets(s, circuit.pieces.map(({ net }) => net), new Set([U1]))).toEqual({ runs: [], names: [], failed: [] });
  });
});

describe('the symbols that cut wires', () => {
  const run = (wire: number, x0: number, y0: number, x1: number, y1: number, sheet = 1) => ({ wire, sheet, x0, y0, x1, y1 });

  it('puts wires side by side in one symbol, in their own order', () => {
    const places = symbolPlaces([run(2, 0, 2.54, 20, 2.54), run(1, 0, 0, 20, 0), run(3, 5, 5.08, 25, 5.08)]);
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ sheet: 1, vertical: false, half: 2.54, y: 2.54 });
    expect(places[0].runs.map(({ wire }) => wire)).toEqual([1, 2, 3]);
    expect(places[0].x - 2.54).toBeGreaterThanOrEqual(5);
    expect(places[0].x + 2.54).toBeLessThanOrEqual(20);
  });

  it('makes a symbol of its own for a wire far away, one that runs the other way and one on another sheet', () => {
    const places = symbolPlaces([run(1, 0, 0, 20, 0), run(2, 0, 60, 20, 60), run(3, 40, 0, 40, 20), run(4, 0, 0, 20, 0, 2)]);
    expect(places.map(({ sheet, vertical, runs }) => [sheet, vertical, runs.length])).toEqual([[1, false, 1], [1, false, 1], [1, true, 1], [2, false, 1]]);
  });

  it('is short where there is little room, and leaves out what it does not fit on', () => {
    expect(symbolPlaces([run(1, 0, 0, 2.54, 0)])).toMatchObject([{ x: 1.27, half: 1.27 }]);
    expect(symbolPlaces([run(1, 0, 0, 1, 0), run(2, 0, 0, 10, 10)])).toEqual([]);
  });
});

describe('the fewest things to cut', () => {
  it('finds the narrow place between two sides', () => {
    const flow = new FlowNetwork();
    const [source, a, b, sink] = [flow.node(), flow.node(), flow.node(), flow.node()];
    flow.edge(source, a, NEVER);
    flow.edge(a, b, 2, 2);
    flow.edge(a, b, 1, 1);
    flow.edge(b, sink, NEVER);
    expect(flow.separate(source, sink)).toBe(3);
    expect([...flow.sideOf(source)].sort()).toEqual([source, a]);
  });

  it('says that nothing parts two sides an uncuttable edge joins', () => {
    const flow = new FlowNetwork();
    const [source, sink] = [flow.node(), flow.node()];
    flow.edge(source, sink, NEVER);
    expect(flow.separate(source, sink)).toBeNull();
  });
});
