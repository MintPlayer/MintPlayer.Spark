import type { Insert, XYZ } from '@mintplayer/mercator-cad';
import { type Mat4, type Vec3, mat4Multiply, vec3Cross, vec3Normalize } from '@mintplayer/mercator-view3d';

// Where a drawing's things stand in space (docs/mercator_3d_views_PRD.md D24). The plan's own transforms (`ocs` and `insert` in the render
// library's draw.ts) with the third dimension kept: seen from above, everything stands where the plan has it.

/**
 * Some survey programs write 1e100 or so for a height nobody measured. That is no height, as 0 is none: it would put one point beyond every
 * picture.
 */
const NO_HEIGHT = 1e20;
export const heightOf = (z: number): number => (Math.abs(z) < NO_HEIGHT ? z : 0);

export const placeOf = (p: XYZ): Vec3 => [p.x, p.y, heightOf(p.z)];

/** A place from its axes and where its origin stands. */
export function basis(x: readonly number[], y: readonly number[], z: readonly number[], at: readonly number[]): Mat4 {
  return Float64Array.of(x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, at[0], at[1], at[2], 1);
}

/**
 * The plane of a normal, `elevation` along it, by DXF's arbitrary axis algorithm: the X axis is Wy × N when the normal is within 1/64 of the
 * Z axis, else Wz × N.
 */
export function planeOf(normal: XYZ, elevation: number): Mat4 {
  if (normal.x === 0 && normal.y === 0 && normal.z > 0) return basis([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, elevation]);
  const n = vec3Normalize([normal.x, normal.y, normal.z]);
  const near = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64;
  const x = vec3Normalize(vec3Cross(near ? [0, 1, 0] : [0, 0, 1], n));
  const y = vec3Cross(n, x);
  return basis(x, y, n, [n[0] * elevation, n[1] * elevation, n[2] * elevation]);
}

/** Where a copy of an INSERT's block stands: its rows and columns lie in the INSERT's own plane, along its rotation. */
export function insertPlace(insert: Insert, column: number, row: number): Mat4 {
  const base = insert.block?.begin.basePoint ?? { x: 0, y: 0, z: 0 };
  const cos = Math.cos(insert.rotation);
  const sin = Math.sin(insert.rotation);
  const { xScale: sx, yScale: sy, zScale: sz } = insert;
  const dx = column * insert.columnSpacing - sx * base.x;
  const dy = row * insert.rowSpacing - sy * base.y;
  const at = [insert.insertPoint.x + cos * dx - sin * dy, insert.insertPoint.y + sin * dx + cos * dy, heightOf(insert.insertPoint.z) - sz * heightOf(base.z)];
  const lying = basis([cos * sx, sin * sx, 0], [-sin * sy, cos * sy, 0], [0, 0, sz], at);
  const { x, y, z } = insert.normal;
  return x === 0 && y === 0 && z > 0 ? lying : mat4Multiply(planeOf(insert.normal, 0), lying);
}
