import type { Vec2 } from './geometry';
import { approximate, transformPoint } from './transforms';

// A member of a project in another coordinate system than the project's (docs/mercator_field_scans_PRD.md D41), converted piece by piece. The
// exact conversion goes through NGI's grid, which is interpolated cell by cell, so over a large member no single affine map fits it: 14 mm off at
// 2 km (S22). Over a piece of 50 m one is within a tenth of a millimetre. A map is taken from its piece's middle, so that coordinates of hundreds of
// kilometres keep their precision where it is applied.

/** How a piece goes into another system: `to + linear · (p − from)`. */
export interface PieceMap {
  /** The middle of the piece, in its own system. */
  readonly from: Vec2;
  /** Where the map puts that middle, within `worst` of its exact conversion. */
  readonly to: Vec2;
  /** The linear part by rows, `[a, b, c, d]`: x′ = a·dx + b·dy and y′ = c·dx + d·dy, from the middle. */
  readonly linear: readonly [number, number, number, number];
  /** The farthest the map puts a point of the lattice it was fitted to from that point's exact conversion, in metres. */
  readonly worst: number;
  /** Whether the exact conversion was approximate itself: across BD72 without NGI's grid (D20). */
  readonly approximate: boolean;
}

/** The map of a piece that stays in its own system. */
const SAME: Omit<PieceMap, 'from' | 'to'> = { linear: [1, 0, 0, 1], worst: 0, approximate: false };

/** A piece narrower than this is fitted over this much, so that a point or a line still gives the map its turn and its scale. */
const LEAST = 1;

/**
 * The map of the box `[left, bottom, right, top]` of `from` into `to`, in metres, fitted by least squares to the exact conversion of a lattice of
 * `side` by `side` points over it. Null where a projection has no answer for one of them.
 */
export function pieceMap(from: string, to: string, [left, bottom, right, top]: readonly [number, number, number, number], side = 3): PieceMap | null {
  const middle: Vec2 = [(left + right) / 2, (bottom + top) / 2];
  if (from === to) return { ...SAME, from: middle, to: middle };
  const [width, height] = [Math.max(right - left, LEAST), Math.max(top - bottom, LEAST)];
  // The lattice lies evenly round the middle, so the least squares come apart: each coefficient on its own.
  const offsets: Vec2[] = [];
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) offsets.push([width * (i / (side - 1) - 0.5), height * (j / (side - 1) - 0.5)]);
  let rough = false;
  const exact: Vec2[] = [];
  for (const [dx, dy] of offsets) {
    const converted = transformPoint(from, to, [middle[0] + dx, middle[1] + dy]);
    if (!Number.isFinite(converted.point[0]) || !Number.isFinite(converted.point[1])) return null;
    rough ||= converted.approximate;
    exact.push(converted.point);
  }
  const sum = (of: (offset: Vec2, point: Vec2) => number): number => offsets.reduce((total, offset, k) => total + of(offset, exact[k]), 0);
  const [xx, yy] = [sum(([dx]) => dx * dx), sum(([, dy]) => dy * dy)];
  const toMiddle: Vec2 = [sum((_, [x]) => x) / offsets.length, sum((_, [, y]) => y) / offsets.length];
  const linear = [
    sum(([dx], [x]) => dx * (x - toMiddle[0])) / xx,
    sum(([, dy], [x]) => dy * (x - toMiddle[0])) / yy,
    sum(([dx], [, y]) => dx * (y - toMiddle[1])) / xx,
    sum(([, dy], [, y]) => dy * (y - toMiddle[1])) / yy,
  ] as const;
  const map: PieceMap = { from: middle, to: toMiddle, linear, worst: 0, approximate: rough };
  const worst = Math.max(
    ...offsets.map(([dx, dy], k) => {
      const [x, y] = applyPieceMap(map, [middle[0] + dx, middle[1] + dy]);
      return Math.hypot(x - exact[k][0], y - exact[k][1]);
    }),
  );
  return { ...map, worst };
}

/** A point of the piece's system where the map puts it. */
export function applyPieceMap({ from, to, linear: [a, b, c, d] }: PieceMap, [x, y]: Vec2): Vec2 {
  const [dx, dy] = [x - from[0], y - from[1]];
  return [to[0] + a * dx + b * dy, to[1] + c * dx + d * dy];
}

/** How large the lattice's pieces are, in metres: S22's 0.28 mm at 100 m goes with the square of the size. */
export const PIECE_SIZE = 50;

/** A piece this many pieces from 0, or more, is no place on the ground. */
const FARTHEST = 2 ** 24;

/**
 * A member's conversion into another system (D41): through the map of the piece of `PIECE_SIZE` that each point is in, each map made when a point
 * first falls in its piece. In the member's own numbers, of which one is `metres` metres. Where a projection has no answer, a point keeps its
 * numbers: it was no place on the ground.
 */
export class PieceLattice {
  /** Whether the conversion is approximate: across BD72 while NGI's grid isn't read (D20). */
  readonly approximate: boolean;
  private readonly side: number;
  private readonly maps = new Map<number, PieceMap | null>();
  /** Points that are read come in runs from the same place. */
  private lastKey = -1;
  private lastMap: PieceMap | null = null;

  constructor(
    readonly from: string,
    readonly to: string,
    private readonly metres = 1,
  ) {
    this.approximate = from !== to && approximate(from, to);
    this.side = PIECE_SIZE / metres;
  }

  /** The map of the piece that a point is in, in the member's numbers but for `worst`, in metres; null where the projection has no answer. */
  mapAt(x: number, y: number): PieceMap | null {
    const [i, j] = [Math.floor(x / this.side), Math.floor(y / this.side)];
    if (!(Math.abs(i) < FARTHEST && Math.abs(j) < FARTHEST)) return null;
    const key = (i + FARTHEST) * 2 * FARTHEST + (j + FARTHEST);
    if (key === this.lastKey) return this.lastMap;
    let map = this.maps.get(key);
    if (map === undefined) {
      const m = this.metres;
      const fitted = pieceMap(this.from, this.to, [i * PIECE_SIZE, j * PIECE_SIZE, (i + 1) * PIECE_SIZE, (j + 1) * PIECE_SIZE]);
      map = fitted === null ? null : { ...fitted, from: [fitted.from[0] / m, fitted.from[1] / m], to: [fitted.to[0] / m, fitted.to[1] / m] };
      this.maps.set(key, map);
    }
    [this.lastKey, this.lastMap] = [key, map];
    return map;
  }

  /** Where a point goes. */
  point(x: number, y: number): Vec2 {
    const map = this.mapAt(x, y);
    return map === null ? [x, y] : applyPieceMap(map, [x, y]);
  }

  /**
   * The points `origin + positions[i..i + 2]`, three numbers a point, converted and counted from where `origin` goes: in 64-bit until the last
   * step. The third number of each, its height, stays.
   */
  points([ox, oy]: Vec2, positions: Float32Array): { readonly origin: Vec2; readonly positions: Float32Array } {
    const [bx, by] = this.point(ox, oy);
    const converted = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y] = [ox + positions[i], oy + positions[i + 1]];
      const map = this.mapAt(x, y);
      if (map === null) {
        converted[i] = x - bx;
        converted[i + 1] = y - by;
      } else {
        const {
          from,
          to,
          linear: [a, b, c, d],
        } = map;
        const [dx, dy] = [x - from[0], y - from[1]];
        converted[i] = to[0] + a * dx + b * dy - bx;
        converted[i + 1] = to[1] + c * dx + d * dy - by;
      }
      converted[i + 2] = positions[i + 2];
    }
    return { origin: [bx, by], positions: converted };
  }
}
