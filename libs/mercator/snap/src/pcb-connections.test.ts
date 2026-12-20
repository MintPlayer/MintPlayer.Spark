import { PcbConnection, PcbConnectionKind, PcbPlug, PcbStack, PcbStackBoard } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import {
  connectionFrom,
  contactOrder,
  contactPoints,
  contactUse,
  motionBetween,
  passesOf,
  planConnections,
  plugConnector,
  plugPads,
  plugPlace,
  suggestedOrders,
  supplyPins,
  type ConnectionsPlan,
  type CrossingNet,
} from './pcb-connections';

// docs/mercator_multi_board_PRD.md S6, S13, S14: which signal is on which pin, through every change of the schematic.

const [MAIN, DISPLAY, POWER] = [1, 2, 3];
const net = (id: number, name: string, boards: readonly number[], over: Partial<CrossingNet> = {}): CrossingNet => ({
  id,
  name,
  boards,
  supply: false,
  leads: true,
  partner: 0,
  fast: false,
  current: 0,
  ...over,
});
const supply = (id: number, name: string, boards: readonly number[], current = 0): CrossingNet => net(id, name, boards, { supply: true, leads: false, current });

/** An implementation that remembers what the last plan left. */
class Bench {
  connections: PcbConnection[] = [];
  stacks: PcbStack[] = [];
  private id = 100;
  private name = 1;
  last!: ConnectionsPlan;

  constructor(private readonly boards: readonly number[]) {}

  plan(nets: readonly CrossingNet[], renumbered: ReadonlyMap<number, number> = new Map()): this {
    this.last = planConnections({
      boards: this.boards,
      connections: this.connections,
      stacks: this.stacks,
      nets,
      renumbered,
      take: () => this.id++,
      designator: () => `J${this.name++}`,
    });
    ({ connections: this.connections, stacks: this.stacks } = this.last);
    return this;
  }

  /** Each contact's net on a connection. */
  table(at = 0): Record<number, number> {
    return Object.fromEntries(this.connections[at].contacts.map(({ number, net: on }) => [number, on]));
  }

  boardsOf(at = 0): number[] {
    return this.connections[at].plugs.map(({ board }) => board);
  }
}

const signals = (count: number, boards: readonly number[] = [MAIN, DISPLAY], from = 1): CrossingNet[] => Array.from({ length: count }, (_, at) => net(from + at, `S${from + at}`, boards));

describe('the first signals between two boards', () => {
  it('make one header on both, with the supplies they share and a spare pin', () => {
    const bench = new Bench([MAIN, DISPLAY]).plan([...signals(7), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY]), supply(22, '12V', [MAIN])]);
    expect(bench.connections).toHaveLength(1);
    expect(bench.connections[0]).toMatchObject({ kind: PcbConnectionKind.Stacked, rows: 2, pins: 10 });
    expect(bench.boardsOf()).toEqual([MAIN, DISPLAY]);
    expect(bench.connections[0].plugs.map(({ designator }) => designator)).toEqual(['J1', 'J2']);
    expect(bench.table()).toEqual({ 1: 20, 2: 21, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7 });
    expect(bench.stacks[0].boards.map(({ board }) => board)).toEqual([MAIN, DISPLAY]);
    expect(bench.last.news.map(({ what }) => what)).toEqual(['made']);
  });

  it('are none without a symbol, and none when they stay on one board', () => {
    expect(new Bench([MAIN, DISPLAY]).plan([net(1, 'A', [MAIN, DISPLAY], { leads: false })]).connections).toHaveLength(0);
    expect(new Bench([MAIN, DISPLAY]).plan([net(1, 'A', [MAIN]), supply(2, 'GND', [MAIN, DISPLAY])]).connections).toHaveLength(0);
  });

  it('have the two sides of a pair beside each other, with a ground after them', () => {
    const order = contactOrder(
      [net(1, 'SDA', [MAIN, DISPLAY]), net(2, 'D_P', [MAIN, DISPLAY], { partner: 3 }), net(3, 'D_N', [MAIN, DISPLAY], { partner: 2 }), net(4, 'CLK', [MAIN, DISPLAY], { fast: true }), supply(9, 'GND', [MAIN, DISPLAY])],
      { family: 'p254', pinCurrent: 0 },
    );
    expect(order).toEqual([9, 2, 3, 9, 4, 9, 1]);
  });

  it('have as many pins for a supply as its current needs', () => {
    const bench = new Bench([MAIN, DISPLAY]).plan([net(1, 'A', [MAIN, DISPLAY]), supply(2, '5V', [MAIN, DISPLAY], 2.5), supply(3, 'GND', [MAIN, DISPLAY], 2.5)]);
    expect(Object.values(bench.table())).toEqual([2, 2, 2, 3, 3, 3, 1]);
  });
});

describe('a connection that changes', () => {
  const start = (): Bench => new Bench([MAIN, DISPLAY]).plan([...signals(7), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])]);

  it('gives a new signal the spare pin, and grows for the next one: every pin that was there keeps its signal', () => {
    const bench = start();
    const before = bench.table();
    const nets = (count: number) => [...signals(count), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])];
    bench.plan(nets(8));
    expect(bench.table()).toEqual({ ...before, 10: 8 });
    expect(bench.last.news).toHaveLength(0);
    bench.plan(nets(9));
    expect(bench.connections[0].pins).toBe(12);
    expect(bench.table()).toEqual({ ...before, 10: 8, 11: 9 });
    expect(bench.last.news.map(({ what }) => what)).toEqual(['grown']);
  });

  it('frees a pin whose signal is gone, and never shrinks', () => {
    const bench = start();
    bench.plan([...signals(7).filter(({ id }) => id !== 3), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])]);
    expect(bench.table()[5]).toBeUndefined();
    expect(bench.connections[0].pins).toBe(10);
    bench.plan([...signals(8).filter(({ id }) => id !== 3), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])]);
    expect(bench.table()[5]).toBe(8);
  });

  it('follows a net that gets another number, and keeps a signal whose symbol is gone while it is on two boards', () => {
    const bench = start();
    const nets = [...signals(7).filter(({ id }) => id !== 3), net(30, 'S3 renamed', [MAIN, DISPLAY], { leads: false }), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])];
    bench.plan(nets, new Map([[3, 30]]));
    expect(bench.table()[5]).toBe(30);
  });

  it('is taken away when no signal needs it, unless the user made it', () => {
    const bench = start();
    bench.plan([...signals(7, [MAIN]), supply(21, 'GND', [MAIN, DISPLAY])]);
    expect(bench.connections).toHaveLength(0);
    expect(bench.stacks).toHaveLength(0);
    expect(bench.last.news.map(({ what }) => what)).toEqual(['gone']);

    const own = start();
    own.connections[0].own = true;
    own.plan([...signals(7, [MAIN]), supply(21, 'GND', [MAIN, DISPLAY])]);
    expect(own.connections).toHaveLength(1);
    expect(own.table()).toEqual({ 2: 21 });
  });

  it('stays when the user makes its signals supplies, as their symbols still ask for it', () => {
    const bench = new Bench([MAIN, DISPLAY]).plan(signals(2));
    const before = bench.table();
    const marked = signals(2).map((one) => ({ ...one, supply: true }));
    expect(bench.plan(marked).last.news).toEqual([]);
    expect(bench.table()).toEqual(before);
    // With a larger current it takes more pins, and over another board it takes what it needs on both connections.
    bench.plan(marked.map((one) => ({ ...one, current: one.id === 1 ? 3 : 0 })));
    expect(Object.values(bench.table()).filter((id) => id === 1)).toHaveLength(supplyPins(bench.connections[0], 3));
  });

  it('takes a supply with a symbol over a board that has no use for it', () => {
    const bench = new Bench([MAIN, DISPLAY, POWER]).plan([net(1, 'A', [MAIN, DISPLAY]), net(2, 'B', [DISPLAY, POWER])]);
    for (const connection of bench.connections) connection.own = true;
    bench.plan([net(1, 'A', [MAIN, DISPLAY]), net(2, 'B', [DISPLAY, POWER]), net(3, '5V', [MAIN, POWER], { supply: true })]);
    expect(bench.last.waiting).toEqual([]);
    expect(bench.connections.every(({ contacts }) => contacts.some((contact) => contact.net === 3))).toBe(true);
  });

  it('lets a signal wait when it is at its largest', () => {
    const bench = new Bench([MAIN, DISPLAY]).plan(signals(60));
    bench.plan(signals(90));
    expect(bench.connections[0].pins).toBe(80);
    expect(bench.connections[0].contacts).toHaveLength(80);
    expect(bench.last.waiting).toHaveLength(10);
  });

  it('stays as it is when nothing changes, and is worked out from what is given: undo ends where it began', () => {
    const bench = start();
    const before = JSON.stringify([bench.connections, bench.stacks]);
    bench.plan([...signals(7), supply(20, '3V3', [MAIN, DISPLAY]), supply(21, 'GND', [MAIN, DISPLAY])]);
    expect(bench.last.changed).toBe(false);
    expect(JSON.stringify([bench.connections, bench.stacks])).toBe(before);
  });
});

describe('a signal keeps its pin through everything (S6)', () => {
  it('over 300 changes at random', () => {
    let seed = 7;
    const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
    const bench = new Bench([MAIN, DISPLAY, POWER]);
    const on = new Map<number, number[]>();
    const pins = new Map<string, number>();
    let next = 1;
    for (let step = 0; step < 300; step++) {
      const ids = [...on.keys()];
      const what = random(4);
      if (what < 2 || ids.length === 0) on.set(next++, [[MAIN, DISPLAY], [DISPLAY, POWER], [MAIN, POWER], [MAIN, DISPLAY, POWER], [MAIN]][random(5)]);
      else if (what === 2) on.delete(ids[random(ids.length)]);
      else on.set(ids[random(ids.length)], [[MAIN, DISPLAY], [DISPLAY, POWER], [MAIN]][random(3)]);
      bench.plan([...on].map(([id, boards]) => net(id, `S${id}`, boards)));
      const now = new Map<string, number>();
      for (const connection of bench.connections) for (const contact of connection.contacts) now.set(`${connection.id}/${contact.net}`, contact.number);
      for (const [key, number] of now) if (pins.has(key)) expect(number).toBe(pins.get(key));
      pins.clear();
      for (const [key, number] of now) pins.set(key, number);
      for (const connection of bench.connections) expect(new Set(connection.contacts.map(({ number }) => number)).size).toBe(connection.contacts.length);
    }
  });
});

describe('a stack of three boards (S14)', () => {
  /** Eight nets over three boards: two per pair, and two on all. */
  const nets = [
    net(1, 'A', [MAIN, DISPLAY]),
    net(2, 'B', [MAIN, DISPLAY]),
    net(3, 'C', [DISPLAY, POWER]),
    net(4, 'D', [DISPLAY, POWER]),
    net(5, 'E', [MAIN, POWER]),
    net(6, 'F', [MAIN, POWER]),
    net(7, 'G', [MAIN, DISPLAY, POWER]),
    net(8, 'H', [MAIN, DISPLAY, POWER]),
  ];

  it('has one header through all of them, in which a net only passes the board between', () => {
    const bench = new Bench([MAIN, DISPLAY, POWER]).plan(nets);
    expect(bench.connections).toHaveLength(1);
    expect(bench.boardsOf()).toEqual([MAIN, DISPLAY, POWER]);
    const [connection] = bench.connections;
    const [stack] = bench.stacks;
    expect(stack.boards.map(({ board }) => board)).toEqual([MAIN, DISPLAY, POWER]);
    expect([...contactUse(connection, stack, [MAIN, POWER]).values()]).toEqual(['used', 'passes', 'used']);
    expect([...contactUse(connection, stack, [MAIN, DISPLAY]).values()]).toEqual(['used', 'used', 'idle']);
    expect(connection.plugs.map(({ board }) => plugConnector(connection, stack, board))).toMatchObject([
      { connector: { mount: 'socket' }, bottom: false },
      { connector: { mount: 'through' }, bottom: false },
      { connector: { mount: 'pins' }, bottom: true },
    ]);
  });

  it('keeps every pin in any order, and ends where it began', () => {
    const bench = new Bench([MAIN, DISPLAY, POWER]).plan(nets);
    const before = bench.table();
    const orders = [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [0, 1, 2]];
    const start = bench.stacks[0].boards;
    for (let round = 0; round < 20; round++) {
      bench.stacks[0].boards = orders[round % 6].map((at) => start[at]);
      bench.plan(nets);
      expect(bench.table()).toEqual(before);
    }
    bench.stacks[0].boards = start;
    bench.plan(nets);
    expect(bench.table()).toEqual(before);
  });

  it('takes a connector off a board that is past the last one that needs it', () => {
    const two = [net(1, 'A', [MAIN, DISPLAY]), net(2, 'B', [MAIN, DISPLAY])];
    const bench = new Bench([MAIN, DISPLAY, POWER]).plan([...two, net(3, 'C', [DISPLAY, POWER])]).plan(two);
    expect(bench.boardsOf()).toEqual([MAIN, DISPLAY]);
    bench.stacks[0].boards = [...bench.stacks[0].boards].sort((a, b) => [MAIN, POWER, DISPLAY].indexOf(a.board) - [MAIN, POWER, DISPLAY].indexOf(b.board));
    bench.plan(two);
    expect(new Set(bench.boardsOf())).toEqual(new Set([MAIN, DISPLAY, POWER]));
  });

  it('finds the order with the fewest pins that only pass', () => {
    const on = [[MAIN, POWER], [MAIN, POWER], [DISPLAY, POWER]];
    expect(passesOf([MAIN, DISPLAY, POWER], on)).toBe(2);
    const [best] = suggestedOrders([MAIN, DISPLAY, POWER], on);
    expect(best.passes).toBe(0);
    expect(best.boards[1]).toBe(POWER);
    expect(suggestedOrders([MAIN, DISPLAY, POWER], on, { top: POWER })[0].boards[2]).toBe(POWER);
  });
});

describe('a cable', () => {
  it('carries a signal on from a stack, and the pin stays its number on each plug', () => {
    const bench = new Bench([MAIN, DISPLAY, POWER]).plan([net(1, 'A', [MAIN, DISPLAY])]);
    const cable = Object.assign(new PcbConnection(), { id: 50, kind: PcbConnectionKind.Ribbon, family: 'idc254', rows: 2, pins: 10, own: true });
    cable.plugs = [DISPLAY, POWER].map((board, at) => Object.assign(new PcbPlug(), { part: 60 + at, board, designator: `J9${at}` }));
    bench.connections.push(cable);
    bench.plan([net(1, 'A', [MAIN, DISPLAY]), net(2, 'B', [MAIN, POWER])]);
    expect(bench.connections).toHaveLength(2);
    expect(Object.values(bench.table(0))).toContain(2);
    expect(bench.table(1)).toEqual({ 1: 2 });
    expect(bench.boardsOf(0)).toEqual([MAIN, DISPLAY]);
    expect([...plugPads(cable, null, POWER).entries()].every(([contact, pad]) => String(contact) === pad)).toBe(true);
  });

  it('that is flat turns the numbers round, unless its contacts are on opposite sides', () => {
    // Two connectors that face each other over a straight foil, each with its pins counted from the same corner: pin 1 is across from the last one.
    const flat = Object.assign(new PcbConnection(), { kind: PcbConnectionKind.Flat, family: 'fh12', rows: 1, pins: 6 });
    flat.plugs = [MAIN, DISPLAY].map((board) => Object.assign(new PcbPlug(), { board }));
    const pads = (board: number): string => [...plugPads(flat, null, board).values()].join();
    expect([pads(MAIN), pads(DISPLAY)]).toEqual(['1,2,3,4,5,6', '6,5,4,3,2,1']);
    flat.oppositeSides = true;
    expect([pads(MAIN), pads(DISPLAY)]).toEqual(['1,2,3,4,5,6', '1,2,3,4,5,6']);
    for (const kind of [PcbConnectionKind.Cable, PcbConnectionKind.Wires, PcbConnectionKind.Ribbon]) expect(plugPads(Object.assign(new PcbConnection(), flat, { kind, oppositeSides: false }), null, DISPLAY).get(1)).toBe('1');
  });
});

describe('a connector of a stack on each of its boards (S4, S13)', () => {
  const stackOf = (over: Partial<PcbStackBoard> = {}): PcbStack =>
    Object.assign(new PcbStack(), {
      id: 5,
      boards: [Object.assign(new PcbStackBoard(), { board: MAIN, aligned: true }), Object.assign(new PcbStackBoard(), { board: DISPLAY, aligned: true, ...over })],
    });
  const connection = Object.assign(new PcbConnection(), { id: 1, stack: 5, rows: 2, pins: 10, x: 20, y: 30, rotation: 0 });
  connection.plugs = [MAIN, DISPLAY].map((board, at) => Object.assign(new PcbPlug(), { part: at + 1, board }));

  it('has its pins at the same place, and their numbers swapped in pairs on the upper one', () => {
    const stack = stackOf();
    expect(plugPlace(connection, stack, MAIN)).toMatchObject({ x: 20, y: 30, rotation: 0, bottom: false });
    expect([...plugPads(connection, stack, MAIN).values()].join()).toBe('1,2,3,4,5,6,7,8,9,10');
    expect([...plugPads(connection, stack, DISPLAY).values()].join()).toBe('2,1,4,3,6,5,8,7,10,9');
    expect(plugPlace(connection, stack, DISPLAY)).toMatchObject({ bottom: true, rotation: 0, y: 30 });
    expect(plugPlace(connection, stack, DISPLAY)!.x).toBeCloseTo(22.54, 6);
  });

  it('is on the top of a board that lies upside down, with the numbers as they are', () => {
    const stack = stackOf({ flipped: true, dx: 100 });
    const place = plugPlace(connection, stack, DISPLAY)!;
    expect(place.bottom).toBe(false);
    // Seen from its own top the board is mirrored: contact 1 is at x = 80, and contact 2 to the left of it.
    expect([...plugPads(connection, stack, DISPLAY).values()].join()).toBe('2,1,4,3,6,5,8,7,10,9');
    expect(place.x).toBeCloseTo(80 - 2.54, 6);
  });

  it('gives the place of the connection back from where it stands on any board', () => {
    for (const over of [{}, { dx: 12.7, dy: -5 }, { flipped: true, dx: 90 }]) {
      const stack = stackOf(over);
      for (const rotation of [0, Math.PI / 2, 2.1]) {
        const turned = Object.assign(new PcbConnection(), connection, { x: 7.62, y: -3, rotation });
        for (const board of [MAIN, DISPLAY]) {
          const found = connectionFrom(turned, stack, board, plugPlace(turned, stack, board)!)!;
          expect(found.x).toBeCloseTo(7.62, 6);
          expect(found.y).toBeCloseTo(-3, 6);
          expect(Math.cos(found.rotation - rotation)).toBeCloseTo(1, 9);
        }
      }
    }
  });

  it('moves the copper at its contacts as one, and leaves it when only the side changes', () => {
    const stack = stackOf();
    const before = plugPlace(connection, stack, DISPLAY)!;
    const moved = Object.assign(new PcbConnection(), connection, { x: 25, y: 31, rotation: Math.PI / 2 });
    const points = contactPoints(connection, false, before);
    expect(points.get(1)![0]).toBeCloseTo(20, 6);
    expect(points.get(2)![0]).toBeCloseTo(22.54, 6);
    const motion = motionBetween(points, contactPoints(moved, false, plugPlace(moved, stack, DISPLAY)!))!;
    expect(motion.slice(0, 4).map((value) => Math.round(value) + 0)).toEqual([0, 1, -1, 0]);
    const below = motionBetween(points, contactPoints(connection, false, plugPlace(connection, stack, MAIN)!))!;
    expect(below.map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual([1, 0, 0, 1, 0, 0]);
  });

  it('keeps the pads of its pins when it grows from two by two', () => {
    const stack = stackOf();
    const small = Object.assign(new PcbConnection(), connection, { pins: 4 });
    expect([...plugPads(small, stack, DISPLAY).values()]).toEqual(['2', '1', '4', '3']);
  });

  it('is no place of the connection when it is on the wrong side', () => {
    const stack = stackOf();
    expect(connectionFrom(connection, stack, MAIN, { x: 20, y: 30, rotation: 0, bottom: true })).toBeNull();
  });
});
