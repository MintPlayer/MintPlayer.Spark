import { PcbConnection, PcbConnectionKind, PcbPlug, PcbStack, PcbStackBoard } from '@mintplayer/mercator-cad';
import { connectorBox, type Box } from '@mintplayer/mercator-pcb';
import { describe, expect, it } from 'vitest';
import { connectorBeside, connectorSpot, lineUp, plugSpot, type BoardRoom, type ConnectorSpot } from './pcb-connector-place';
import { onStackBoard } from './pcb-connections';

// Where Mercator puts a connector it made (docs/mercator_multi_board_PRD.md D37, D46).

const EDGE = [0, 0, 40, 0, 40, 30, 0, 30];
const room = (over: Partial<BoardRoom> = {}): BoardRoom => ({ edge: EDGE, boxes: [], near: null, ...over });
const BOX = connectorBox({ family: 'p254', rows: 2, pins: 10, mount: 'socket' });

/** What a connector covers where it stands. */
function covered({ x, y, rotation }: ConnectorSpot, [x0, y0, x1, y1]: Box = BOX): Box {
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([cx, cy]) => [x + cx * Math.cos(rotation) - cy * Math.sin(rotation), y + cx * Math.sin(rotation) + cy * Math.cos(rotation)]);
  return [Math.min(...corners.map(([cx]) => cx)), Math.min(...corners.map(([, cy]) => cy)), Math.max(...corners.map(([cx]) => cx)), Math.max(...corners.map(([, cy]) => cy))];
}
const within = ([x0, y0, x1, y1]: Box, [left, low, right, high]: Box): boolean => x0 >= left && y0 >= low && x1 <= right && y1 <= high;
const apart = (a: Box, b: Box): boolean => a[2] <= b[0] + 1e-9 || b[2] <= a[0] + 1e-9 || a[3] <= b[1] + 1e-9 || b[3] <= a[1] + 1e-9;

describe('a free place for a connector', () => {
  it('is along the edge that is nearest to what it is for, inside it and on the grid', () => {
    const spot = connectorSpot(BOX, [{ room: room({ near: [38, 15] }) }], 1)!;
    const [x0, , x1, y1] = covered(spot);
    expect(within(covered(spot), [0.5, 0.5, 39.5, 29.5])).toBe(true);
    // A long side to the right edge.
    expect(40 - x1).toBeLessThan(2);
    expect(y1).toBeLessThan(30);
    expect(x0).toBeGreaterThan(20);
    expect([spot.x % 1, spot.y % 1].map(Math.abs)).toEqual([0, 0]);
    const low = covered(connectorSpot(BOX, [{ room: room({ near: [20, 1] }) }], 1)!);
    expect(low[1]).toBeLessThan(2);
    expect(low[2] - low[0]).toBeGreaterThan(low[3] - low[1]);
  });

  it('is clear of what stands there, on every one of the boards', () => {
    const right: Box = [25, 0, 40, 30];
    const left: Box = [0, 0, 15, 30];
    const spot = connectorSpot(BOX, [{ room: room({ boxes: [right], near: [38, 15] }) }], 1)!;
    expect(apart(covered(spot), right)).toBe(true);
    const both = connectorSpot(BOX, [{ room: room({ boxes: [right] }) }, { room: room({ boxes: [left] }) }], 1);
    // 10 mm is left between the two, and the connector is 6 wide.
    expect(apart(covered(both!), left) && apart(covered(both!), right)).toBe(true);
    expect(connectorSpot(BOX, [{ room: room({ boxes: [[18, 0, 40, 30]] }) }, { room: room({ boxes: [left] }) }], 1)).toBeNull();
  });

  it('reads a board of a stack as it lies there: one upside down is the other way round', () => {
    const frame = Object.assign(new PcbStackBoard(), { board: 2, flipped: true, dx: 40 });
    const blocked: Box = [0, 0, 28, 30];
    const spot = connectorSpot(BOX, [{ room: room() }, { room: room({ boxes: [blocked] }), frame }], 1)!;
    // 0 to 28 of the flipped board is over 12 to 40 of the other.
    expect(covered(spot)[2]).toBeLessThanOrEqual(12);
  });

  it('is nowhere on a board with no edge yet, or where the edge cuts into it', () => {
    expect(connectorSpot(BOX, [{ room: room({ edge: null }) }], 1)).toBeNull();
    // A comb whose teeth are too close together.
    const comb = [0, 0, 20, 0, 20, 20, 15, 20, 15, 2, 12, 2, 12, 20, 8, 20, 8, 2, 5, 2, 5, 20, 0, 20];
    expect(connectorSpot(BOX, [{ room: room({ edge: comb }) }], 1)).toBeNull();
  });
});

describe('a connector with no free place', () => {
  it('stands beside all there is, for the check to say so', () => {
    const full = room({ boxes: [[0, 0, 40, 30]] });
    const spot = connectorBeside(BOX, full, 1);
    expect(covered(spot)[0]).toBeGreaterThan(40);
    expect(covered(spot)[3]).toBeLessThanOrEqual(31);
    const cable = Object.assign(new PcbConnection(), { family: 'idc254', rows: 2, pins: 10 });
    expect(plugSpot(cable, full, 1).x).toBeGreaterThan(40);
    expect(plugSpot(cable, room(), 1).x).toBeLessThan(40);

    // A flat cable goes in from the side: that side looks out over the edge, whichever edge is near.
    const flat = Object.assign(new PcbConnection(), { kind: PcbConnectionKind.Flat, family: 'fh12', rows: 1, pins: 6 });
    const turns = ([[2, 20], [30, 2], [58, 20], [30, 38]] as const).map((near) => plugSpot(flat, { edge: [0, 0, 60, 0, 60, 40, 0, 40], boxes: [], near }, 0.5).rotation);
    expect(turns.map((turn) => Math.round((turn * 180) / Math.PI))).toEqual([0, 90, 180, 270]);
    expect(connectorBeside(BOX, room({ edge: null }), 1)).toEqual({ x: 0, y: 0, rotation: 0 });
  });
});

describe('the boards of a stack', () => {
  const stacked = (...flipped: boolean[]) => {
    const stack = Object.assign(new PcbStack(), { id: 9, boards: flipped.map((over, at) => Object.assign(new PcbStackBoard(), { board: at + 1, flipped: over })) });
    const plugs = flipped.map((_, at) => Object.assign(new PcbPlug(), { part: 100 + at, board: at + 1 }));
    return { stack, connection: Object.assign(new PcbConnection(), { id: 1, family: 'p254', rows: 2, pins: 10, stack: 9, plugs }) };
  };

  it('lie over each other as they are drawn when the connector has one place that is free on both', () => {
    const { stack, connection } = stacked(false, false);
    const blocked: Box = [20, 0, 40, 30];
    lineUp(connection, stack, new Map([[1, room()], [2, room({ boxes: [blocked] })]]), 1);
    expect(stack.boards.map(({ dx, dy, aligned }) => [dx, dy, aligned])).toEqual([[0, 0, true], [0, 0, true]]);
    expect(apart(covered(connection), blocked)).toBe(true);
  });

  it('are moved by the connector when there is none, so that it is free on both', () => {
    const { stack, connection } = stacked(false, false);
    const [first, second] = [room({ boxes: [[18, 0, 40, 30]] }), room({ boxes: [[0, 0, 22, 30]] })];
    lineUp(connection, stack, new Map([[1, first], [2, second]]), 1);
    expect(stack.boards.every(({ aligned }) => aligned)).toBe(true);
    expect(apart(covered(connection), first.boxes[0] as Box)).toBe(true);
    const [x, y] = onStackBoard(stack.boards[1], [connection.x, connection.y]);
    const there = covered({ x, y, rotation: connection.rotation });
    expect(within(there, [0, 0, 40, 30]) && apart(there, second.boxes[0] as Box)).toBe(true);
  });

  it('keep the place a connector has, and a board that comes later is put over them', () => {
    const { stack, connection } = stacked(false, false, true);
    connection.plugs[0].placed = true;
    Object.assign(connection, { x: 10, y: 20, rotation: 0 });
    Object.assign(stack.boards[0], { aligned: true });
    lineUp(connection, stack, new Map([[1, room()], [2, room()], [3, room()]]), 1);
    expect([connection.x, connection.y]).toEqual([10, 20]);
    // The third lies upside down over the same place: 40 mm wide, from right to left.
    expect(stack.boards.map(({ dx, dy }) => [dx, dy])).toEqual([[0, 0], [0, 0], [40, 0]]);
  });

  it('are left alone without a connector on them', () => {
    const { stack, connection } = stacked(false);
    connection.plugs = [];
    lineUp(connection, stack, new Map(), 1);
    expect(stack.boards[0].aligned).toBe(false);
  });
});
