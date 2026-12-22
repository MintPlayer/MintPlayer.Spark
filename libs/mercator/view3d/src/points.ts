import type { Bounds3, Mat4, Vec3 } from './math';

// Points, and what of space a picture sees (docs/mercator_3d_views_PRD.md D4). Points come in blocks, and each block counts from
// an origin of its own: in 32-bit numbers a place at 150 km would be 16 mm coarse.

export interface PointBlock {
  /** Where its positions are counted from, in the scene, in 64-bit. */
  readonly origin: Vec3;
  readonly positions: Float32Array;
  /** Red, green, blue a point, 0..255. */
  readonly colors?: Uint8Array;
  /**
   * Which part of its cloud each point is of, as an index into `parts`, in order: the points of one part stand together. None when the
   * block is of one part.
   */
  readonly slots?: Uint8Array | Uint16Array;
  /** The cloud's part for each slot; without `slots`, the one part that all points are of. None: part 0. */
  readonly parts?: readonly number[];
}

/**
 * How the points of each slot of a block are moved, in the block's own numbers: three rows of four numbers a slot, so that a point moves to
 * row · (x, y, z, 1). A correction moves a scan this way without reading it again (docs/mercator_field_scans_PRD.md D23).
 */
export type PointMoves = Float32Array;

/** The numbers of a move a slot. */
export const MOVE_NUMBERS = 12;

/** The block's points where their moves put them; the block itself when nothing moves. */
export function movedPoints(block: PointBlock, moves: PointMoves | undefined): PointBlock {
  if (moves === undefined) return block;
  const { positions, slots } = block;
  const moved = new Float32Array(positions.length);
  for (let i = 0, p = 0; p + 2 < positions.length; i++, p += 3) {
    const m = (slots === undefined ? 0 : slots[i]) * MOVE_NUMBERS;
    const [x, y, z] = [positions[p], positions[p + 1], positions[p + 2]];
    moved[p] = moves[m] * x + moves[m + 1] * y + moves[m + 2] * z + moves[m + 3];
    moved[p + 1] = moves[m + 4] * x + moves[m + 5] * y + moves[m + 6] * z + moves[m + 7];
    moved[p + 2] = moves[m + 8] * x + moves[m + 9] * y + moves[m + 10] * z + moves[m + 11];
  }
  return { ...block, positions: moved };
}

/** The first point whose slot is `slot` or after it, in a block whose points stand in the order of their slots. */
export function firstOfSlot(slots: Uint8Array | Uint16Array | undefined, slot: number, count: number): number {
  if (slots === undefined) return slot <= 0 ? 0 : count;
  let [low, high] = [0, count];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (slots[middle] < slot) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The six planes of the frustum of a view-projection matrix, each (a, b, c, d) with the inside where a*x + b*y + c*z + d >= 0. */
export function frustumPlanes(m: Mat4): number[][] {
  const row = (r: number): number[] => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0);
  const r1 = row(1);
  const r2 = row(2);
  const r3 = row(3);
  const add = (a: number[], b: number[], s: number): number[] => a.map((v, i) => v + s * b[i]);
  return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), add(r3, r2, 1), add(r3, r2, -1)];
}

/** Is any of the box inside the frustum? (It may say yes for a box near a corner that is just outside; never no for one inside.) */
export function boxInFrustum(planes: readonly number[][], b: Bounds3): boolean {
  for (const p of planes) {
    // The corner furthest along the plane's normal: if even that is outside, the whole box is.
    const x = p[0] >= 0 ? b.max[0] : b.min[0];
    const y = p[1] >= 0 ? b.max[1] : b.min[1];
    const z = p[2] >= 0 ? b.max[2] : b.min[2];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}
