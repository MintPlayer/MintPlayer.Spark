import { PcbConnectionKind, type PcbConnection, type PcbStack, type PcbStackBoard } from '@mintplayer/mercator-cad';
import { connectorBox, type Box } from '@mintplayer/mercator-pcb';
import type { Vec2 } from '@mintplayer/mercator-core';
import { insideWindow } from './more-modify';
import { offStackBoard, plugConnector } from './pcb-connections';
import { segmentTouchesRect } from './selection';

// Where Mercator puts a connector it made (docs/mercator_multi_board_PRD.md D37, D46): at the edge of its board, where nothing stands, and in a stack at one
// place that is free on every board.

/** What a connector has to find its place among on a board, in the board's own coordinates. */
export interface BoardRoom {
  /** The board's edge, x, y pairs; null while it has none. */
  readonly edge: readonly number[] | null;
  /** What stands on it: the parts and the holes. */
  readonly boxes: readonly Box[];
  /** Where the parts are that the connector is for; null for nowhere yet. */
  readonly near: Vec2 | null;
}

export interface ConnectorSpot {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
}

type Frame = Pick<PcbStackBoard, 'flipped' | 'dx' | 'dy'>;
const OWN: Frame = { flipped: false, dx: 0, dy: 0 } as Frame;

const boxOf = (points: readonly Vec2[]): Box => [Math.min(...points.map(([x]) => x)), Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([x]) => x)), Math.max(...points.map(([, y]) => y))];
const apart = (a: Box, b: Box): boolean => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
const moved = ([x0, y0, x1, y1]: Box, x: number, y: number): Box => [x0 + x, y0 + y, x1 + x, y1 + y];
/** The box about a box that is turned about pin 1. */
function turnedBox([x0, y0, x1, y1]: Box, rotation: number): Box {
  const [cos, sin] = [Math.round(Math.cos(rotation) * 1e9) / 1e9, Math.round(Math.sin(rotation) * 1e9) / 1e9];
  return boxOf([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]): Vec2 => [x * cos - y * sin, x * sin + y * cos]));
}

interface FramedRoom {
  readonly ring: readonly Vec2[] | null;
  readonly boxes: readonly Box[];
  readonly near: Vec2 | null;
}

function framed(room: BoardRoom, frame: Frame): FramedRoom {
  const at = (point: Vec2): Vec2 => offStackBoard(frame as PcbStackBoard, point);
  const edge = room.edge;
  return {
    ring: edge === null ? null : Array.from({ length: edge.length / 2 }, (_, i) => at([edge[2 * i], edge[2 * i + 1]])),
    boxes: room.boxes.map(([x0, y0, x1, y1]) => boxOf([at([x0, y0]), at([x1, y1])])),
    near: room.near === null ? null : at(room.near),
  };
}

/** How far a box stands inside the edge at least, in mm. */
const EDGE_ROOM = 0.5;

/** Whether a box is free on a board: in its edge, and apart from what stands there. */
function isFree({ ring, boxes }: FramedRoom, box: Box): boolean {
  if (!boxes.every((other) => apart(box, other))) return false;
  if (ring === null) return true;
  const [x0, y0, x1, y1] = [box[0] - EDGE_ROOM, box[1] - EDGE_ROOM, box[2] + EDGE_ROOM, box[3] + EDGE_ROOM];
  const corners: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // An edge that runs through the box cuts into it, though the box's own corners are all in the board: a notch, or a slot right across.
  const inner: Box = [x0 + 1e-9, y0 + 1e-9, x1 - 1e-9, y1 - 1e-9];
  return corners.every((corner) => insideWindow(ring, corner)) && !ring.some((from, i) => segmentTouchesRect(from, ring[(i + 1) % ring.length], inner));
}

const QUARTERS = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

/**
 * The free place at the edge that is nearest to what the connector is for, over the turns it may have; null when there is none. `opens`: its left side is where
 * the cable goes in, and has to look out over the edge.
 */
function freeSpot(box: Box, turns: readonly number[], rooms: readonly FramedRoom[], grid: number, opens = false): ConnectorSpot | null {
  const ring = rooms.find((room) => room.ring !== null)?.ring;
  if (ring === null || ring === undefined) return null;
  const area = boxOf(ring);
  const step = grid > 0 ? Math.max(grid, 0.5) : 1.27;
  const near = rooms.find((room) => room.near !== null)?.near ?? null;
  let best: (ConnectorSpot & { readonly cost: number }) | null = null;
  for (const rotation of turns) {
    const turned = turnedBox(box, rotation);
    const upright = turned[3] - turned[1] >= turned[2] - turned[0];
    for (let x = Math.ceil((area[0] - turned[0]) / step) * step; x + turned[2] <= area[2]; x += step) {
      for (let y = Math.ceil((area[1] - turned[1]) / step) * step; y + turned[3] <= area[3]; y += step) {
        const at = moved(turned, x, y);
        // Along the edge it stands at: a long side to it, not an end.
        const [left, down, right, up] = [at[0] - area[0], at[1] - area[1], area[2] - at[2], area[3] - at[3]];
        const edge = opens ? [left, down, right, up][QUARTERS.indexOf(rotation)] : upright ? Math.min(left, right) : Math.min(down, up);
        const cost = 4 * edge + (near === null ? 0 : Math.hypot((at[0] + at[2]) / 2 - near[0], (at[1] + at[3]) / 2 - near[1]));
        if (best !== null && cost >= best.cost - 1e-9) continue;
        if (rooms.every((room) => isFree(room, at))) best = { x, y, rotation, cost };
      }
    }
  }
  return best === null ? null : { x: best.x, y: best.y, rotation: best.rotation };
}

/** A place at the edge, free on each of these boards and as near as can be to what it is for; null when there is none. `box`: the connector about its pin 1. */
export const connectorSpot = (box: Box, boards: readonly { readonly room: BoardRoom; readonly frame?: Frame }[], grid: number, opens = false): ConnectorSpot | null =>
  freeSpot(box, opens ? QUARTERS : QUARTERS.slice(0, 2), boards.map(({ room, frame }) => framed(room, frame ?? OWN)), grid, opens);

const BESIDE = 5;

/** Beside all there is, for a connector with no free place: the check then says it is off the board. */
export function connectorBeside(box: Box, room: BoardRoom, grid: number): ConnectorSpot {
  const { ring, boxes } = framed(room, OWN);
  const all = [...boxes, ...(ring === null ? [] : [boxOf(ring)])];
  const snapped = (value: number): number => (grid > 0 ? Math.ceil(value / grid - 1e-9) * grid : value);
  if (all.length === 0) return { x: 0, y: 0, rotation: 0 };
  return { x: snapped(Math.max(...all.map((one) => one[2])) + BESIDE - box[0]), y: snapped(Math.max(...all.map((one) => one[3])) - box[3]), rotation: 0 };
}

/** A cable's plug on its own board. */
export function plugSpot(connection: PcbConnection, room: BoardRoom, grid: number): ConnectorSpot {
  const box = connectorBox({ family: connection.family, rows: connection.rows, pins: connection.pins, mount: 'cable' });
  return connectorSpot(box, [{ room }], grid, connection.kind === PcbConnectionKind.Flat) ?? connectorBeside(box, room, grid);
}

/** A board that lies upside down is first laid over the place it has the right way up. */
const firstFrame = (board: PcbStackBoard, room: BoardRoom): Frame => {
  if (!board.flipped) return OWN;
  const { ring, boxes } = framed(room, OWN);
  const all = [...boxes, ...(ring === null ? [] : [boxOf(ring)])];
  const width = all.length === 0 ? 0 : Math.min(...all.map((one) => one[0])) + Math.max(...all.map((one) => one[2]));
  return { flipped: true, dx: width, dy: 0 } as Frame;
};

/**
 * Gives a connector of a stack its place, when it has none yet, and lines up the boards that have no place in the stack yet (D37), in place. The boards are
 * taken to lie over each other as they are drawn, when the connector has a free place there; else the connector gets a place of its own on the board,
 * and the board is moved over the others by it.
 */
export function lineUp(connection: PcbConnection, stack: PcbStack, rooms: ReadonlyMap<number, BoardRoom>, grid: number): void {
  const standing = stack.boards.filter(({ board }) => connection.plugs.some((plug) => plug.board === board));
  if (standing.length === 0) return;
  const roomOf = ({ board }: PcbStackBoard): BoardRoom => rooms.get(board) ?? { edge: null, boxes: [], near: null };
  if (!standing.some(({ aligned }) => aligned)) {
    const [first] = standing;
    Object.assign(first, firstFrame(first, roomOf(first)), { aligned: true });
  }
  const box = connectorBox(plugConnector(connection, stack, standing[0].board).connector);
  const set = standing.filter(({ aligned }) => aligned);
  const loose = standing.filter(({ aligned }) => !aligned);
  const at = (boards: readonly PcbStackBoard[]) => boards.map((board) => ({ room: roomOf(board), frame: board.aligned ? board : firstFrame(board, roomOf(board)) }));
  if (!connection.plugs.some(({ placed }) => placed)) {
    const spot = connectorSpot(box, at([...set, ...loose]), grid) ?? connectorSpot(box, at(set), grid) ?? fromBoard(set[0], connectorBeside(box, roomOf(set[0]), grid));
    Object.assign(connection, spot);
  }
  for (const board of loose) {
    const room = roomOf(board);
    const guess = firstFrame(board, room);
    if (isFree(framed(room, guess), moved(turnedBox(box, connection.rotation), connection.x, connection.y))) Object.assign(board, guess, { aligned: true });
    else {
      // Its own place, with the turn the connector has already.
      const own =
        freeSpot(box, [connection.rotation], [framed(room, OWN)], grid) ?? { ...connectorBeside(turnedBox(box, connection.rotation), room, grid), rotation: connection.rotation };
      const dx = board.flipped ? own.x + connection.x : own.x - connection.x;
      Object.assign(board, { dx, dy: own.y - connection.y, aligned: true });
    }
  }
}

const fromBoard = (board: PcbStackBoard, spot: ConnectorSpot): ConnectorSpot => {
  const [x, y] = offStackBoard(board, [spot.x, spot.y]);
  return { x, y, rotation: spot.rotation };
};
