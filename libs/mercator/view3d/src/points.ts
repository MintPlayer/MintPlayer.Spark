import type { Bounds3, Mat4, Vec3 } from './math';

// Points, and what of space a picture sees (docs/mercator_3d_views_PRD.md D4). Points come in blocks, and each block counts from
// an origin of its own: in 32-bit numbers a place at 150 km would be 16 mm coarse.

export interface PointBlock {
  /** Where its positions are counted from, in the scene, in 64-bit. */
  readonly origin: Vec3;
  readonly positions: Float32Array;
  /** Red, green, blue a point, 0..255. */
  readonly colors?: Uint8Array;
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
