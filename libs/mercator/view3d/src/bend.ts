import { type Bounds3, type Mat4, mat4Invert, mat4Multiply, unionBounds } from './math';
import type { PointBlock } from './points';

/**
 * How a member's own numbers go into the system that the scene is in, where the two differ (docs/mercator_field_scans_PRD.md D41): its plan
 * bends a little, its heights stay. Its points are converted where they are read, once, and not on the graphics card, so that a coarse tile,
 * which is drawn among fine ones, is as exact as they are.
 */
export interface Bend {
  /** Where a point of the member goes, in its own unit. */
  point(x: number, y: number): readonly [number, number];
  /** The points `origin + positions[i..i + 2]`, converted and counted from where `origin` goes; their heights stay. */
  points(origin: readonly [number, number], positions: Float32Array): { readonly origin: readonly [number, number]; readonly positions: Float32Array };
  /** The affine map that fits the conversion round a point of the member: a move made in the member's own numbers is carried through it. */
  near(x: number, y: number): Mat4;
}

/** The box round a box of the member's, converted: round its converted corners, which the conversion's bend between them doesn't take far. */
export function bentBounds({ min, max }: Bounds3, bend: Bend): Bounds3 {
  let all: Bounds3 | null = null;
  for (const [x, y] of [
    [min[0], min[1]],
    [max[0], min[1]],
    [min[0], max[1]],
    [max[0], max[1]],
  ]) {
    const [bx, by] = bend.point(x, y);
    all = unionBounds(all, { min: [bx, by, min[2]], max: [bx, by, max[2]] });
  }
  return all!;
}

/** A block with its points converted: its origin is where its own goes. */
export function bentBlock(block: PointBlock, bend: Bend): PointBlock {
  const { origin, positions } = bend.points([block.origin[0], block.origin[1]], block.positions);
  return { ...block, origin: [origin[0], origin[1], block.origin[2]], positions };
}

/**
 * A move made in the member's own numbers, as it moves its converted points round where `near` fits: near · move · near⁻¹. How far `near` is
 * from the exact conversion hardly matters: it is nearly the same at a point and where a correction moves it, centimetres away, and cancels.
 */
export function bentMove(move: Mat4, near: Mat4): Mat4 {
  const back = mat4Invert(near);
  return back === null ? move : mat4Multiply(near, mat4Multiply(move, back));
}
