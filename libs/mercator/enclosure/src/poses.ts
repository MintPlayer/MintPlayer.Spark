import { BoardStand } from '@mintplayer/mercator-cad';
import { mat4Identity, mat4Invert, mat4Multiply, mat4Translate, transformPoint, type Mat4, type Vec3 } from '@mintplayer/mercator-view3d';
import { bodyCorners, type BoardBody } from './boards';
import { boxOf } from './rings';

// Where the boards of an enclosure stand (docs/mercator_multi_board_PRD.md D21): the enclosure's drawing gives a board's place and its turn, its stack
// gives the boards that are plugged into it, and the case its height and whether it stands on an edge. A pose is a matrix from the
// board's frame (boards.ts) to the enclosure's: x and y as in its drawing, in mm, and z up from the underside of the case.

/** A similarity of the plane: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Placement2 = readonly [number, number, number, number, number, number];

/** What names a board: its design's document id and PcbBoard.id. */
export interface BoardName {
  readonly design: string;
  readonly board: number;
}

export const boardKey = ({ design, board }: BoardName): string => `${design}/${board}`;

/** A board of the enclosure. A drawing can show the same board twice: each copy is one. */
export interface StandingBoard extends BoardName {
  readonly body: BoardBody;
  /** From the board to the enclosure's drawing; null for a board that the drawing doesn't show, and that is there because its stack is. */
  readonly placed: Placement2 | null;
  /** Its underside above the floor; 0: as high as it needs. */
  readonly height: number;
  readonly stand: BoardStand;
  /** Taken out of its stack. */
  readonly apart: boolean;
}

/** Boards that are plugged into each other, from the bottom up, in mm (PcbStack). */
export interface Stacked {
  readonly design: string;
  readonly boards: readonly {
    readonly board: number;
    readonly flipped: boolean;
    readonly dx: number;
    readonly dy: number;
    /** From its upper side to the next board's lower side. */
    readonly gap: number;
  }[];
}

export interface PosedBoard extends StandingBoard {
  readonly matrix: Mat4;
  /** The boards that are one piece have the same number: a stack, or a board by itself. */
  readonly group: number;
  /** Its place in the group, from the floor up. */
  readonly level: number;
}

/** A matrix from what it makes of x, y and z, and where it puts the origin. */
function frame(x: Vec3, y: Vec3, z: Vec3, at: Vec3): Mat4 {
  return Float64Array.of(...x, 0, ...y, 0, ...z, 0, ...at, 1);
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const UP: Vec3 = [0, 0, 1];
const DOWN: Vec3 = [0, 0, -1];

/** A board as the drawing shows it, lying on z = 0. A mirrored copy shows it from below: it lies upside down. The size of the copy says nothing. */
export function lying([a, b, c, d, e, f]: Placement2, thickness: number): Mat4 {
  const size = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  const over = a * d - b * c < 0;
  return frame([a / size, b / size, 0], [c / size, d / size, 0], over ? DOWN : UP, [e, f, over ? thickness : 0]);
}

/** A board that is tipped up over one of its own edges, which stays where the drawing has it. */
export function standing([a, b, c, d, e, f]: Placement2, [x0, y0, x1, y1]: readonly [number, number, number, number], stand: BoardStand): Mat4 {
  const size = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  const alongX: Vec3 = [a / size, b / size, 0];
  const alongY: Vec3 = [c / size, d / size, 0];
  const [x, y]: [Vec3, Vec3] =
    stand === BoardStand.OnBottomEdge ? [alongX, UP] : stand === BoardStand.OnTopEdge ? [alongX, DOWN] : stand === BoardStand.OnLeftEdge ? [UP, alongY] : [DOWN, alongY];
  // A point of the edge, on the board and in the drawing.
  const [px, py] = [stand === BoardStand.OnRightEdge ? x1 : x0, stand === BoardStand.OnTopEdge ? y1 : y0];
  const at: Vec3 = [a * px + c * py + e, b * px + d * py + f, 0];
  return frame(x, y, cross(x, y), [at[0] - x[0] * px - y[0] * py, at[1] - x[1] * px - y[1] * py, at[2] - x[2] * px - y[2] * py]);
}

/** From a board of a stack to the stack's own frame, with its lower side at z. */
const inStack = ({ flipped, dx, dy }: Stacked['boards'][number], thickness: number, z: number): Mat4 =>
  flipped ? frame([-1, 0, 0], [0, 1, 0], DOWN, [dx, -dy, z + thickness]) : frame([1, 0, 0], [0, 1, 0], UP, [-dx, -dy, z]);

export interface PoseOptions {
  /** Where the top of the floor is. */
  readonly floor: number;
  /** What a board that is screwed on must have under it at least, for what holds the screws. */
  readonly least: number;
}

/** Room under what hangs lowest, above the floor. */
const UNDER = 0.5;

/** The lowest of a board's corners under a pose. */
const lowest = (matrix: Mat4, corners: readonly Vec3[]): number => corners.reduce((least, corner) => Math.min(least, transformPoint(matrix, corner)[2]), Infinity);

/** Where each board stands, with the boards that the drawing doesn't show but that are plugged into one it does. A board that is in neither is left out. */
export function poseBoards(boards: readonly StandingBoard[], stacks: readonly Stacked[], { floor, least }: PoseOptions): PosedBoard[] {
  const posed: PosedBoard[] = [];
  const done = new Set<StandingBoard>();
  let group = 0;
  // A group at its height: what hangs under its plates clears the floor, or as high as the user said.
  const settle = (members: readonly { readonly board: StandingBoard; readonly matrix: Mat4 }[]): void => {
    const plates = members.map(({ board, matrix }) => lowest(matrix, bodyCorners({ ...board.body, parts: [] })));
    const hangs = members.map(({ board, matrix }) => lowest(matrix, bodyCorners(board.body)));
    const plate = Math.min(...plates);
    const typed = members.find(({ board }) => board.height > 0);
    // The height that was typed is of the board it was typed for.
    const up = typed === undefined ? Math.max(members.some(({ board }) => board.stand === BoardStand.Flat) ? least : 0, plate - Math.min(...hangs) + UNDER) - plate : typed.board.height - plates[members.indexOf(typed)];
    const order = [...members].sort((one, other) => plates[members.indexOf(one)] - plates[members.indexOf(other)]);
    for (const { board, matrix } of members) {
      posed.push({ ...board, matrix: mat4Multiply(mat4Translate(0, 0, floor + up), matrix), group, level: order.findIndex((other) => other.board === board) });
      done.add(board);
    }
    group++;
  };

  for (const stack of stacks) {
    const mine = stack.boards.flatMap((at) => {
      const board = boards.find((one) => one.design === stack.design && one.board === at.board && !one.apart && one.stand === BoardStand.Flat && !done.has(one));
      return board === undefined ? [] : [{ board, at }];
    });
    const anchor = mine.find(({ board }) => board.placed !== null);
    if (mine.length < 2 || anchor === undefined) continue;
    // Each board on the one under it. The height goes on over a board that isn't there.
    const within = new Map<StandingBoard, Mat4>();
    let z = 0;
    for (const at of stack.boards) {
      const member = mine.find((one) => one.at === at);
      const thickness = member?.board.body.thickness ?? 1.6;
      if (member !== undefined) within.set(member.board, inStack(at, thickness, z));
      z += thickness + at.gap;
    }
    const toDrawing = mat4Multiply(lying(anchor.board.placed!, anchor.board.body.thickness), mat4Invert(within.get(anchor.board)!) ?? mat4Identity());
    settle(mine.map(({ board }) => ({ board, matrix: mat4Multiply(toDrawing, within.get(board)!) })));
  }
  for (const board of boards) {
    if (done.has(board) || board.placed === null) continue;
    const box = board.stand === BoardStand.Flat ? null : boxOf(board.body.outlines.slice(0, 1));
    settle([{ board, matrix: box === null ? lying(board.placed, board.body.thickness) : standing(board.placed, box, board.stand) }]);
  }
  return posed;
}
