import type { CutPlane } from './cut';
import { isClosedMesh } from './cut-faces';
import { type Bounds3, type Mat4, type Vec3, mat4Invert, transformDirection, transformPoint, vec3Cross, vec3Dot, vec3Normalize, vec3Scale, vec3Sub } from './math';
import type { MeshData } from './mesh';

// Where a ray meets something, on the CPU: what the user points at. A cut is part of it (docs/mercator_3d_views_PRD.md D34): what is
// taken away can't be pointed at, and a cut face can.

/** The part of a ray that lies in what the cuts leave; `through` is the direction of the plane that it comes in by. */
export interface KeptRay {
  readonly from: number;
  readonly to: number;
  readonly through: Vec3 | null;
}

export interface SurfaceHit {
  readonly distance: number;
  /** Of length 1, towards where the ray came from. */
  readonly normal: Vec3;
}

/** What cuts leave of a ray, which is one piece; null when that is nothing. */
export function keptRay(planes: readonly CutPlane[], origin: Vec3, direction: Vec3): KeptRay | null {
  let [from, to] = [0, Infinity];
  let through: Vec3 | null = null;
  for (const { at, normal } of planes) {
    const away = vec3Dot(normal, vec3Sub(origin, at));
    const slope = vec3Dot(normal, direction);
    if (Math.abs(slope) < 1e-12) {
      if (away > 0) return null;
      continue;
    }
    const meets = -away / slope;
    if (slope > 0) to = Math.min(to, meets);
    else if (meets > from) [from, through] = [meets, normal];
  }
  return from < to ? { from, to, through } : null;
}

/** The first place where a ray meets these triangles, or the cut face of a body when they are `solid`. `direction` has length 1. */
export function rayOnMesh(mesh: Pick<MeshData, 'positions' | 'indices'>, solid: MeshData | null, place: Mat4, box: Bounds3 | null, origin: Vec3, direction: Vec3, kept: KeptRay): SurfaceHit | null {
  const inverse = mat4Invert(place);
  if (inverse === null || box === null) return null;
  // In the mesh's own space, where its box stands straight. A distance along the ray stays the same number there.
  const o = transformPoint(inverse, origin);
  const d = transformDirection(inverse, direction);
  if (!rayHitsBox(o, d, box)) return null;
  const { nearest, triangle, round } = crossings(mesh, o, d, kept);
  // Between going in and coming out: the plane opens the body here.
  if (kept.through !== null && round !== 0 && solid !== null && isClosedMesh(solid)) return { distance: kept.from, normal: vec3Normalize(kept.through) };
  if (triangle < 0) return null;
  const { positions: p, indices } = mesh;
  const [a, b, c] = [0, 1, 2].map((k) => {
    const i = indices[triangle + k] * 3;
    return transformPoint(place, [p[i], p[i + 1], p[i + 2]]);
  });
  const normal = vec3Normalize(vec3Cross(vec3Sub(b, a), vec3Sub(c, a)));
  return { distance: nearest, normal: vec3Dot(normal, direction) > 0 ? vec3Scale(normal, -1) : normal };
}

/** The slab test: does the ray (in front of its origin) cross the box. */
export function rayHitsBox(o: Vec3, d: Vec3, box: Bounds3): boolean {
  let tMin = 0;
  let tMax = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-15) {
      if (o[a] < box.min[a] || o[a] > box.max[a]) return false;
    } else {
      let t0 = (box.min[a] - o[a]) / d[a];
      let t1 = (box.max[a] - o[a]) / d[a];
      if (t0 > t1) [t0, t1] = [t1, t0];
      tMin = Math.max(tMin, t0);
      tMax = Math.min(tMax, t1);
      if (tMin > tMax) return false;
    }
  }
  return true;
}

/**
 * Möller-Trumbore over every triangle, both faces: the nearest one that the cuts leave, and how often the ray went in more than it came
 * out before that part of it starts.
 */
function crossings({ positions: p, indices: idx }: Pick<MeshData, 'positions' | 'indices'>, o: Vec3, d: Vec3, { from, to }: KeptRay): { nearest: number; triangle: number; round: number } {
  let nearest = Infinity;
  let triangle = -1;
  let round = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
    const px = d[1] * e2z - d[2] * e2y;
    const py = d[2] * e2x - d[0] * e2z;
    const pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-18) continue;
    const inv = 1 / det;
    const tx = o[0] - p[a], ty = o[1] - p[a + 1], tz = o[2] - p[a + 2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t <= 1e-9) continue;
    if (t < from) round += det > 0 ? 1 : -1;
    else if (t <= to && t < nearest) [nearest, triangle] = [t, i];
  }
  return { nearest, triangle, round };
}

/** The place on a line that a ray comes closest to; null when the two run (almost) the same way. `along` and `direction` have length 1. */
export function nearestOnLine(at: Vec3, along: Vec3, origin: Vec3, direction: Vec3): Vec3 | null {
  const same = vec3Dot(along, direction);
  const apart = 1 - same * same;
  if (apart < 1e-4) return null;
  const from = vec3Sub(origin, at);
  const far = (vec3Dot(along, from) - same * vec3Dot(direction, from)) / apart;
  return [at[0] + along[0] * far, at[1] + along[1] * far, at[2] + along[2] * far];
}
