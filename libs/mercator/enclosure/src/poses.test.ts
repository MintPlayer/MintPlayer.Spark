import { BoardStand } from '@mintplayer/mercator-cad';
import { transformPoint, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { planOf } from './plan';
import { poseBoards, type PosedBoard, type StandingBoard, type Stacked } from './poses';
import { part, plate, rect, stands } from './testing';

// Where a board stands (docs/mercator_multi_board_PRD.md D21). Each case follows a point that is easy to say: a corner of the board, on its upper side.

const floor = { floor: 2, least: 0 };
const at = ({ matrix }: PosedBoard, point: Vec3): number[] => transformPoint(matrix, point).map((value) => Math.round(value * 1e6) / 1e6 + 0);
const only = (board: StandingBoard, options = floor): PosedBoard => poseBoards([board], [], options)[0];
const up = (board: PosedBoard): number[] => {
  const [x, y, z] = at(board, [0, 0, 0]);
  const [a, b, c] = at(board, [0, 0, 1]);
  return [a - x, b - y, c - z].map((value) => Math.round(value * 1e6) / 1e6 + 0);
};

describe('a board that lies', () => {
  const body = plate(80, 50);

  it('lies where its copy is drawn, turned as that is, half a millimetre above the floor', () => {
    expect(at(only(stands(1, body, [1, 0, 0, 1, 100, 10])), [80, 50, 1.6])).toEqual([180, 60, 4.1]);
    expect(at(only(stands(1, body, [0, 1, -1, 0, 100, 10])), [80, 50, 1.6])).toEqual([50, 90, 4.1]);
  });

  it('is as large as it is, whatever the size of the copy', () => {
    expect(at(only(stands(1, body, [2, 0, 0, 2, 0, 0])), [80, 0, 0])).toEqual([80, 0, 2.5]);
  });

  it('lies upside down when its copy is mirrored, with its corners still where the drawing has them', () => {
    const over = only(stands(1, body, [-1, 0, 0, 1, 80, 0]));
    expect(up(over)).toEqual([0, 0, -1]);
    expect(at(over, [0, 0, 1.6])).toEqual([80, 0, 2.5]);
    expect(at(over, [80, 50, 0])).toEqual([0, 50, 4.1]);
  });

  it('stands somewhere before it has an edge, with parts on it or without any', () => {
    const bare = { ...plate(80, 50, [part('R1', rect(10, 10, 12, 12), 1.6, 3)]), outlines: [] };
    expect(at(only(stands(1, bare, [1, 0, 0, 1, 0, 0])), [0, 0, 0])).toEqual([0, 0, 2.5]);
    expect(planOf(only(stands(1, bare, [1, 0, 0, 1, 0, 0])))!.plate.ring).toEqual(rect(10, 10, 12, 12));
    const empty = only(stands(1, { ...bare, parts: [] }, [1, 0, 0, 1, 0, 0]));
    expect([at(empty, [0, 0, 0]), planOf(empty)]).toEqual([[0, 0, 2.5], null]);
  });

  it('is lifted by what hangs under it, and by what its screws need', () => {
    const leads = plate(80, 50, [part('R1', rect(10, 10, 12, 12), -3, 0)]);
    expect(at(only(stands(1, leads, [1, 0, 0, 1, 0, 0])), [0, 0, 0])[2]).toBe(5.5);
    expect(at(only(stands(1, leads, [1, 0, 0, 1, 0, 0]), { floor: 2, least: 6 }), [0, 0, 0])[2]).toBe(8);
    expect(at(only(stands(1, leads, [1, 0, 0, 1, 0, 0], { height: 4 }), { floor: 2, least: 6 }), [0, 0, 0])[2]).toBe(6);
  });
});

describe('a board that stands on an edge', () => {
  const body = plate(80, 50);
  const stand = (edge: BoardStand, placed: StandingBoard['placed'] = [1, 0, 0, 1, 0, 0]): PosedBoard => only(stands(1, body, placed, { stand: edge }));

  it.each([
    [BoardStand.OnBottomEdge, [0, 0, 0], [0, 50, 0], [0, -1, 0]],
    [BoardStand.OnTopEdge, [0, 50, 0], [0, 0, 0], [0, 1, 0]],
    [BoardStand.OnLeftEdge, [0, 0, 0], [80, 0, 0], [-1, 0, 0]],
    [BoardStand.OnRightEdge, [80, 0, 0], [0, 0, 0], [1, 0, 0]],
  ] as const)('%i: that edge stays where it is, the one across from it is up, and its upper side looks away from the board', (edge, low, high, look) => {
    const board = stand(edge);
    expect(at(board, [...low])).toEqual([low[0], low[1], 2.5]);
    const tall = edge === BoardStand.OnBottomEdge || edge === BoardStand.OnTopEdge ? 50 : 80;
    expect(at(board, [...high])).toEqual([low[0], low[1], 2.5 + tall]);
    expect(up(board)).toEqual([...look]);
  });

  it('turns with its copy, and is never its own mirror image', () => {
    expect(up(stand(BoardStand.OnBottomEdge, [0, 1, -1, 0, 0, 0]))).toEqual([1, 0, 0]);
    // Mirrored about a line across the edge: it looks the other way.
    expect(up(stand(BoardStand.OnBottomEdge, [-1, 0, 0, 1, 0, 0]))).toEqual([0, 1, 0]);
  });

  it('needs no room for screws under it', () => {
    expect(at(only(stands(1, body, [1, 0, 0, 1, 0, 0], { stand: BoardStand.OnBottomEdge }), { floor: 2, least: 6 }), [0, 0, 0])[2]).toBe(2.5);
  });
});

describe('boards that are plugged into each other', () => {
  const stack: Stacked = {
    design: 'drawings/a',
    boards: [
      { board: 1, flipped: false, dx: 0, dy: 0, gap: 11 },
      { board: 2, flipped: true, dx: 60, dy: -5, gap: 8 },
      { board: 3, flipped: false, dx: -10, dy: 0, gap: 0 },
    ],
  };
  const [low, middle, high] = [plate(80, 50), plate(60, 40), plate(30, 30)];

  it('stand on the lowest one that the drawing shows, as far apart as their connectors hold them', () => {
    const posed = poseBoards([stands(1, low, [1, 0, 0, 1, 100, 0]), stands(2, middle, null), stands(3, high, null)], [stack], floor);
    expect(posed.map(({ board, group, level }) => [board, group, level])).toEqual([[1, 0, 0], [2, 0, 1], [3, 0, 2]]);
    // The stack's point (0, 0) is (dx - x, y + dy) on a board that lies upside down.
    expect(at(posed[1], [60, -5, 1.6])).toEqual([100, 0, 2.5 + 1.6 + 11]);
    expect(up(posed[1])).toEqual([0, 0, -1]);
    expect(at(posed[2], [-10, 0, 0])).toEqual([100, 0, 2.5 + 1.6 + 11 + 1.6 + 8]);
  });

  it('turn over together, so the highest is the lowest', () => {
    const posed = poseBoards([stands(1, low, [-1, 0, 0, 1, 0, 0]), stands(2, middle, null), stands(3, high, null)], [stack], floor);
    expect(posed.map(({ board, level }) => [board, level])).toEqual([[1, 2], [2, 1], [3, 0]]);
    expect(at(posed[2], [0, 0, 1.6])[2]).toBe(2.5);
    expect(up(posed[0])).toEqual([0, 0, -1]);
  });

  it('take their height from the one it was set for', () => {
    const posed = poseBoards([stands(1, low, [1, 0, 0, 1, 0, 0]), stands(2, middle, null, { height: 20 })], [stack], floor);
    expect(Math.min(at(posed[1], [0, 0, 0])[2], at(posed[1], [0, 0, 1.6])[2])).toBe(22);
  });

  it('leave out one that was taken apart, which then needs a copy of its own', () => {
    const posed = poseBoards([stands(1, low, [1, 0, 0, 1, 0, 0]), stands(2, middle, [1, 0, 0, 1, 90, 0], { apart: true }), stands(3, high, null, { apart: true })], [stack], floor);
    expect(posed.map(({ board, group }) => [board, group])).toEqual([[1, 0], [2, 1]]);
    expect(at(posed[1], [0, 0, 0])).toEqual([90, 0, 2.5]);
  });

  it('are none of another design', () => {
    expect(poseBoards([stands(1, low, [1, 0, 0, 1, 0, 0], { design: 'drawings/b' }), stands(2, middle, null, { design: 'drawings/b' })], [stack], floor)).toHaveLength(1);
  });
});
