import { transformDirection, transformPoint, type Mat4, type Vec3 } from '@mintplayer/mercator-view3d';
import { plateRing } from './boards';
import type { PosedBoard } from './poses';
import { hull, pointsOf, type Ring } from './rings';

// The boards of a case as they stand, seen from above: each plate and each part as an outline in the enclosure's drawing, from where to where
// it goes up.

export interface PlanPart {
  readonly designator: string;
  readonly lead: boolean;
  readonly ring: Ring;
  readonly z0: number;
  readonly z1: number;
}

export interface PlanConnector extends PlanPart {
  readonly inside: boolean;
  /** The ways it looks out over the edge of its board, in the enclosure. */
  readonly faces: readonly Vec3[];
}

export interface PlanBoard {
  readonly board: PosedBoard;
  readonly plate: PlanPart;
  readonly parts: readonly PlanPart[];
  readonly connectors: readonly PlanConnector[];
  /** The holes it is screwed on with; none for a board that stands on an edge. */
  readonly holes: readonly { readonly x: number; readonly y: number; readonly diameter: number }[];
}

/** Whether a pose leaves a board's plate level. */
export const isLevel = (matrix: Mat4): boolean => Math.abs(matrix[10]) > 1 - 1e-9;

/** An upright block of a board in the enclosure: its outline itself when the board lies, and the outline round it when the board stands. */
export function seenFromAbove(matrix: Mat4, ring: Ring, z0: number, z1: number): Pick<PlanPart, 'ring' | 'z0' | 'z1'> {
  const corners = pointsOf(ring).flatMap(([x, y]): Vec3[] => [transformPoint(matrix, [x, y, z0]), transformPoint(matrix, [x, y, z1])]);
  const heights = corners.map(([, , z]) => z);
  return {
    ring: isLevel(matrix) ? corners.filter((_, at) => at % 2 === 0).flatMap(([x, y]) => [x, y]) : hull(corners.map(([x, y]) => [x, y] as const)),
    z0: Math.min(...heights),
    z1: Math.max(...heights),
  };
}

/** Null for a board with no edge and nothing on it. */
export function planOf(board: PosedBoard): PlanBoard | null {
  const { body, matrix } = board;
  if (body.outlines.length === 0 && body.parts.length === 0) return null;
  return {
    board,
    plate: { designator: '', lead: false, ...seenFromAbove(matrix, plateRing(body), 0, body.thickness) },
    parts: body.parts.map(({ designator, lead, ring, z0, z1 }) => ({ designator, lead: lead === true, ...seenFromAbove(matrix, ring, z0, z1) })),
    connectors: body.connectors.map(({ designator, box: [x0, y0, x1, y1], z0, z1, inside, faces }) => ({
      designator,
      lead: false,
      inside,
      faces: faces.map(([x, y]) => transformDirection(matrix, [x, y, 0])),
      ...seenFromAbove(matrix, [x0, y0, x1, y0, x1, y1, x0, y1], z0, z1),
    })),
    holes: isLevel(matrix)
      ? body.holes.map(({ x, y, diameter }) => {
          const at = transformPoint(matrix, [x, y, 0]);
          return { x: at[0], y: at[1], diameter };
        })
      : [],
  };
}
