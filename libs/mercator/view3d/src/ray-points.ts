import { type CutPlane, staysAfter } from './cut';
import { type Bounds3, type Mat4, type Vec3, distanceToBox, vec3Dot, vec3Normalize, vec3Scale } from './math';
import { MOVE_NUMBERS, type PointBlock, type PointMoves } from './points';
import { rayHitsBox } from './ray';
import type { SurfacePoint } from './scene';

// Which point of a cloud the user points at (docs/mercator_point_clouds_PRD.md D11). A point has no size, so it is one within a few
// pixels of the ray. Which way the surface looks there is what the points round it say.

/** Points that were given for a picture; `bounds` is round them, in the scene. */
export interface PlacedPoints {
  readonly place: Mat4;
  readonly bounds: Bounds3;
  readonly points: PointBlock;
  /** How its points are moved, slot by slot: a point is picked where it is drawn. */
  readonly moves?: PointMoves;
  readonly uncut?: boolean;
}

/** What one pixel covers: where a ray begins, and how much more with every unit along it. */
export interface PixelAlong {
  readonly start: number;
  readonly per: number;
}

/** How far from the ray, in pixels, a point may be seen. */
const REACH = 6;
/** How far round it, in pixels, points tell what the surface is like; the nearest of these that has enough of them. */
const ROUND = [12, 24, 48];
const ENOUGH = 12;

/** `direction` has length 1. */
export function rayOnPoints(clouds: readonly PlacedPoints[], origin: Vec3, direction: Vec3, cut: readonly CutPlane[], { start, per }: PixelAlong): SurfacePoint | null {
  const [dx, dy, dz] = direction;
  const near: { readonly point: Vec3; readonly along: number; readonly off: number }[] = [];
  let first = Infinity;
  for (const cloud of clouds) {
    const far = farthest(cloud.bounds, origin, direction);
    if (far <= 0 || !rayHitsBox(origin, direction, grown(cloud.bounds, REACH * (start + per * far)))) continue;
    eachFrom(cloud, origin, (x, y, z) => {
      const along = x * dx + y * dy + z * dz;
      const off = x * x + y * y + z * z - along * along;
      if (along <= 0 || off > (REACH * (start + per * along)) ** 2) return;
      const point: Vec3 = [origin[0] + x, origin[1] + y, origin[2] + z];
      if (!cloud.uncut && !staysAfter(cut, point)) return;
      near.push({ point, along, off });
      first = Math.min(first, along);
    });
  }
  // There are gaps between the points of a wall: of what is behind it, nothing counts.
  const behind = first + 2 * REACH * (start + per * first);
  const hit = near.reduce<(typeof near)[number] | null>((best, one) => (one.along <= behind && (best === null || one.off < best.off) ? one : best), null);
  if (hit === null) return null;
  const normal = surfaceRound(clouds, hit.point, start + per * hit.along, cut) ?? vec3Scale(direction, -1);
  return { point: hit.point, distance: hit.along, normal: vec3Dot(normal, direction) > 0 ? vec3Scale(normal, -1) : normal, guessed: true };
}

/** Across the points round a place; null when they are no surface. */
function surfaceRound(clouds: readonly PlacedPoints[], at: Vec3, pixel: number, cut: readonly CutPlane[]): Vec3 | null {
  const reaches = ROUND.map((pixels) => (pixels * pixel) ** 2);
  const most = reaches[reaches.length - 1];
  const round: { readonly from: Vec3; readonly off: number }[] = [];
  for (const cloud of clouds) {
    if (distanceToBox(at, cloud.bounds) ** 2 > most) continue;
    eachFrom(cloud, at, (x, y, z) => {
      const off = x * x + y * y + z * z;
      if (off <= most && (cloud.uncut || staysAfter(cut, [at[0] + x, at[1] + y, at[2] + z]))) round.push({ from: [x, y, z], off });
    });
  }
  const reach = reaches.find((one) => round.reduce((count, { off }) => count + (off <= one ? 1 : 0), 0) >= ENOUGH) ?? most;
  return acrossPoints(round.filter(({ off }) => off <= reach).map(({ from }) => from));
}

/** The normal of the plane that lies best through these; null when they are a line, or fewer than three. */
export function acrossPoints(points: readonly Vec3[]): Vec3 | null {
  if (points.length < 3) return null;
  const middle = [0, 1, 2].map((axis) => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
  let [xx, xy, xz, yy, yz, zz] = [0, 0, 0, 0, 0, 0];
  for (const point of points) {
    const [x, y, z] = [point[0] - middle[0], point[1] - middle[1], point[2] - middle[2]];
    xx += x * x;
    xy += x * y;
    xz += x * z;
    yy += y * y;
    yz += y * z;
    zz += z * z;
  }
  // The plane is written as x of y and z, or y, or z: as the one that it is the least steep for.
  const ways: readonly { readonly size: number; readonly normal: Vec3 }[] = [
    { size: yy * zz - yz * yz, normal: [yy * zz - yz * yz, xz * yz - xy * zz, xy * yz - xz * yy] },
    { size: xx * zz - xz * xz, normal: [xz * yz - xy * zz, xx * zz - xz * xz, xy * xz - yz * xx] },
    { size: xx * yy - xy * xy, normal: [xy * yz - xz * yy, xy * xz - yz * xx, xx * yy - xy * xy] },
  ];
  const { size, normal } = ways.reduce((best, way) => (way.size > best.size ? way : best));
  return size <= 1e-9 * (xx + yy + zz) ** 2 ? null : vec3Normalize(normal);
}

/** Every point of it in the scene, counted from a place: small numbers, so nothing is lost of them. */
function eachFrom({ place: m, points: { positions, slots }, moves }: PlacedPoints, from: Vec3, use: (x: number, y: number, z: number) => void): void {
  const [ox, oy, oz] = [m[12] - from[0], m[13] - from[1], m[14] - from[2]];
  for (let i = 0, p = 0; p + 2 < positions.length; i++, p += 3) {
    let [x, y, z] = [positions[p], positions[p + 1], positions[p + 2]];
    if (moves !== undefined) {
      const s = (slots === undefined ? 0 : slots[i]) * MOVE_NUMBERS;
      [x, y, z] = [
        moves[s] * x + moves[s + 1] * y + moves[s + 2] * z + moves[s + 3],
        moves[s + 4] * x + moves[s + 5] * y + moves[s + 6] * z + moves[s + 7],
        moves[s + 8] * x + moves[s + 9] * y + moves[s + 10] * z + moves[s + 11],
      ];
    }
    use(m[0] * x + m[4] * y + m[8] * z + ox, m[1] * x + m[5] * y + m[9] * z + oy, m[2] * x + m[6] * y + m[10] * z + oz);
  }
}

/** How far along a ray the last corner of a box is. */
const farthest = ({ min, max }: Bounds3, origin: Vec3, direction: Vec3): number =>
  direction.reduce((sum, along, axis) => sum + along * ((along > 0 ? max[axis] : min[axis]) - origin[axis]), 0);

const grown = ({ min, max }: Bounds3, by: number): Bounds3 => ({ min: [min[0] - by, min[1] - by, min[2] - by], max: [max[0] + by, max[1] + by, max[2] + by] });
