import { PcbConnection, PcbConnectionKind, PcbContact, PcbImplementation, PcbPlug, PcbStack, PcbStackBoard } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { changeConnection, contactNet, stackNets } from './pcb-connection-changes';
import { onStackBoard, suggestedOrders } from './pcb-connections';

// docs/mercator_multi_board_PRD.md D11, D13, D17, D41: what the Connections window changes.

const [MAIN, DISPLAY, POWER] = [1, 2, 3];

/** Main with Display on it, over a 2×5 header with nets 11 to 14 on contacts 1 to 4. */
function stacked(): { implementation: PcbImplementation; connection: PcbConnection; stack: PcbStack } {
  const stack = Object.assign(new PcbStack(), { id: 20, boards: [MAIN, DISPLAY].map((board) => Object.assign(new PcbStackBoard(), { board, aligned: true })) });
  const connection = Object.assign(new PcbConnection(), {
    id: 21,
    pins: 10,
    stack: 20,
    x: 30,
    y: 5,
    contacts: [11, 12, 13, 14].map((net, at) => Object.assign(new PcbContact(), { number: at + 1, net })),
    plugs: [MAIN, DISPLAY].map((board, at) => Object.assign(new PcbPlug(), { part: 30 + at, board, designator: `J${at + 1}`, placed: true })),
  });
  return { implementation: Object.assign(new PcbImplementation(), { id: 9, boards: [MAIN, DISPLAY, POWER], connections: [connection], stacks: [stack] }), connection, stack };
}
const ids = () => {
  let next = 100;
  return () => next++;
};

describe('changing a connection', () => {
  it('swaps two contacts, also with a spare one', () => {
    const { implementation, connection } = stacked();
    expect(changeConnection(implementation, { do: 'swap', connection: 21, contacts: [1, 4] }, ids())).toBeNull();
    expect([1, 2, 3, 4].map((number) => contactNet(connection.contacts, number))).toEqual([14, 12, 13, 11]);
    changeConnection(implementation, { do: 'swap', connection: 21, contacts: [2, 9] }, ids());
    expect([2, 9].map((number) => contactNet(connection.contacts, number))).toEqual([0, 12]);
    expect(connection.contacts.map(({ number }) => number)).toEqual([1, 3, 4, 9]);
    expect(changeConnection(implementation, { do: 'swap', connection: 21, contacts: [1, 11] }, ids())).toBe('unknown');
  });

  it('makes a contact spare that its net has beside another, and never a net its last', () => {
    const { implementation, connection } = stacked();
    connection.contacts.push(Object.assign(new PcbContact(), { number: 5, net: 11 }));
    expect(changeConnection(implementation, { do: 'free', connection: 21, contact: 1 }, ids())).toBeNull();
    expect([1, 5].map((number) => contactNet(connection.contacts, number))).toEqual([0, 11]);
    expect(changeConnection(implementation, { do: 'free', connection: 21, contact: 5 }, ids())).toBe('unknown');
    expect(changeConnection(implementation, { do: 'free', connection: 21, contact: 1 }, ids())).toBe('unknown');
  });

  it('is as large as the user wants, with room for every net', () => {
    const { implementation, connection } = stacked();
    expect(changeConnection(implementation, { do: 'pins', connection: 21, pins: 4 }, ids())).toBeNull();
    expect(connection.pins).toBe(4);
    changeConnection(implementation, { do: 'pins', connection: 21, pins: 12 }, ids());
    changeConnection(implementation, { do: 'swap', connection: 21, contacts: [4, 11] }, ids());
    expect(changeConnection(implementation, { do: 'pins', connection: 21, pins: 10 }, ids())).toBe('full');
    expect(connection.pins).toBe(12);
  });

  it('has another connector with no fewer pins', () => {
    const { implementation, connection } = stacked();
    expect(changeConnection(implementation, { do: 'connector', connection: 21, family: 'p127', rows: 1 }, ids())).toBeNull();
    expect(connection).toMatchObject({ family: 'p127', rows: 1, pins: 10 });
    expect(changeConnection(implementation, { do: 'connector', connection: 21, family: 'idc254', rows: 2 }, ids())).toBe('unknown');
  });

  it('becomes a cable: the connector that looks up stays, the one under its board is placed again', () => {
    const { implementation, connection } = stacked();
    expect(changeConnection(implementation, { do: 'kind', connection: 21, kind: PcbConnectionKind.Ribbon }, ids())).toBeNull();
    expect(connection).toMatchObject({ kind: PcbConnectionKind.Ribbon, family: 'idc254', stack: 0, pins: 10 });
    expect(connection.plugs.map(({ part, placed, designator }) => [part, placed, designator])).toEqual([[30, true, 'J1'], [100, false, 'J2']]);
    expect(connection.contacts).toHaveLength(4);
  });

  it('is as large as the nets it is made for, when those are known', () => {
    const { implementation } = stacked();
    const size = (nets: number): number[] => {
      changeConnection(implementation, { do: 'new', boards: [MAIN, DISPLAY], kind: PcbConnectionKind.Stacked, nets }, ids());
      const { rows, pins } = implementation.connections[implementation.connections.length - 1];
      return [rows, pins];
    };
    expect([size(1), size(3), size(4), size(12)]).toEqual([[1, 2], [1, 4], [2, 6], [2, 14]]);
  });

  it('plugs boards into each other that a cable joined, unless each is in a stack of its own', () => {
    const { implementation } = stacked();
    expect(changeConnection(implementation, { do: 'new', boards: [DISPLAY, POWER], kind: PcbConnectionKind.Ribbon }, ids())).toBeNull();
    const made = implementation.connections[1];
    expect(made).toMatchObject({ own: true, kind: PcbConnectionKind.Ribbon, stack: 0, pins: 10 });
    expect(changeConnection(implementation, { do: 'kind', connection: made.id, kind: PcbConnectionKind.Stacked }, ids())).toBeNull();
    expect(made.stack).toBe(20);
    expect(implementation.stacks[0].boards.map(({ board }) => board)).toEqual([MAIN, DISPLAY, POWER]);

    implementation.stacks = [Object.assign(new PcbStack(), { id: 50, boards: [MAIN].map((board) => Object.assign(new PcbStackBoard(), { board })) }), Object.assign(new PcbStack(), { id: 51, boards: [POWER].map((board) => Object.assign(new PcbStackBoard(), { board })) })];
    expect(changeConnection(implementation, { do: 'new', boards: [MAIN, POWER], kind: PcbConnectionKind.Stacked }, ids())).toBe('twoStacks');
  });

  it('is a cable with plugs, loose wires or a flat cable, each with a single row and a connector of its own', () => {
    const { implementation, connection } = stacked();
    const kinds = [PcbConnectionKind.Cable, PcbConnectionKind.Wires, PcbConnectionKind.Flat, PcbConnectionKind.Ribbon];
    const made = kinds.map((kind) => {
      expect(changeConnection(implementation, { do: 'kind', connection: 21, kind }, ids())).toBeNull();
      const { family, rows, pins, stack, contacts } = connection;
      return [family, rows, pins, stack, contacts.length];
    });
    expect(made).toEqual([['xh250', 1, 10, 0, 4], ['wire254', 1, 10, 0, 4], ['fh12', 1, 10, 0, 4], ['idc254', 2, 10, 0, 4]]);

    const added = (kind: PcbConnectionKind, nets?: number) => {
      changeConnection(implementation, { do: 'new', boards: [MAIN, POWER], kind, nets }, ids());
      const { family, rows, pins } = implementation.connections[implementation.connections.length - 1];
      return [family, rows, pins];
    };
    expect([added(PcbConnectionKind.Cable), added(PcbConnectionKind.Wires), added(PcbConnectionKind.Flat), added(PcbConnectionKind.Cable, 8)]).toEqual([['xh250', 1, 4], ['wire254', 1, 4], ['fh12', 1, 10], ['xh250', 1, 9]]);
  });

  it('can be no cable with two ends on three boards', () => {
    const { implementation, connection, stack } = stacked();
    stack.boards.push(Object.assign(new PcbStackBoard(), { board: POWER }));
    connection.plugs.push(Object.assign(new PcbPlug(), { part: 32, board: POWER, designator: 'J3' }));
    expect(changeConnection(implementation, { do: 'kind', connection: 21, kind: PcbConnectionKind.Cable }, ids())).toBe('twoEnds');
    expect(connection.kind).toBe(PcbConnectionKind.Stacked);
    expect(changeConnection(implementation, { do: 'kind', connection: 21, kind: PcbConnectionKind.Ribbon }, ids())).toBeNull();
  });

  it('has a length, and a flat one its contacts on either side', () => {
    const { implementation, connection } = stacked();
    changeConnection(implementation, { do: 'length', connection: 21, length: 120 }, ids());
    changeConnection(implementation, { do: 'sides', connection: 21, opposite: true }, ids());
    expect([connection.length, connection.oppositeSides]).toEqual([120, true]);
    changeConnection(implementation, { do: 'length', connection: 21, length: -5 }, ids());
    expect(connection.length).toBe(0);
  });

  it('gives a net to another connection', () => {
    const { implementation, connection } = stacked();
    changeConnection(implementation, { do: 'new', boards: [MAIN, DISPLAY], kind: PcbConnectionKind.Stacked }, ids());
    const other = implementation.connections[1];
    expect(changeConnection(implementation, { do: 'carry', connection: 21, net: 12, to: other.id }, ids())).toBeNull();
    expect(connection.contacts.map(({ net }) => net)).toEqual([11, 13, 14]);
    expect(other.contacts).toMatchObject([{ number: 1, net: 12 }]);
    expect(changeConnection(implementation, { do: 'carry', connection: 21, net: 99, to: other.id }, ids())).toBe('unknown');
  });

  it('is named, gone, or put on its boards again', () => {
    const { implementation, connection } = stacked();
    changeConnection(implementation, { do: 'name', connection: 21, name: ' Front ' }, ids());
    changeConnection(implementation, { do: 'again', connection: 21 }, ids());
    expect(connection.name).toBe('Front');
    expect(connection.plugs.every(({ placed }) => !placed)).toBe(true);
    changeConnection(implementation, { do: 'delete', connection: 21 }, ids());
    expect(implementation.connections).toEqual([]);
    expect(changeConnection(implementation, { do: 'name', connection: 21, name: 'x' }, ids())).toBe('unknown');
  });
});

describe('changing a stack', () => {
  it('has its boards in another order, and only its own', () => {
    const { implementation, stack } = stacked();
    expect(changeConnection(implementation, { do: 'order', stack: 20, boards: [DISPLAY, MAIN] }, ids())).toBeNull();
    expect(stack.boards.map(({ board }) => board)).toEqual([DISPLAY, MAIN]);
    for (const boards of [[DISPLAY], [DISPLAY, POWER], [DISPLAY, DISPLAY]]) expect(changeConnection(implementation, { do: 'order', stack: 20, boards }, ids())).toBe('unknown');
  });

  it('turns a board over about its connector, and back', () => {
    const { implementation, stack } = stacked();
    const at = stack.boards[1];
    Object.assign(at, { dx: 4, dy: 1 });
    changeConnection(implementation, { do: 'flip', stack: 20, board: DISPLAY }, ids());
    expect(at.flipped).toBe(true);
    expect(onStackBoard(at, [30, 5])).toEqual([34, 6]);
    changeConnection(implementation, { do: 'flip', stack: 20, board: DISPLAY }, ids());
    expect(at).toMatchObject({ flipped: false, dx: 4, dy: 1 });
  });

  it('suggests the board in the middle that the most pins go to', () => {
    const contacts = [[MAIN, DISPLAY], [MAIN, DISPLAY], [MAIN, POWER], [MAIN]].map((users) => ({ users }));
    const nets = stackNets([{ contacts }]);
    expect(nets).toHaveLength(3);
    expect(suggestedOrders([MAIN, DISPLAY, POWER], nets)[0]).toEqual({ boards: [DISPLAY, MAIN, POWER], passes: 0 });
  });
});
