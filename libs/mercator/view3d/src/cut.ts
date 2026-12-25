import { type Bounds3, type Mat4, type Vec3, transformDirection, vec3Dot, vec3Normalize, vec3Scale, vec3Sub, vec3Add, mat4RotateZ } from './math';

// One kind of cut for everything (docs/mercator_3d_views_PRD.md D19): a plane, a slice or a box, through bodies, lines and points
// alike. Each comes down to planes, and what stays lies on the inner side of all of them. Places are in the scene, in 64-bit.

export type Cut =
  /** Takes away the side that the normal points to. */
  | { readonly kind: 'plane'; readonly at: Vec3; readonly normal: Vec3 }
  /** Keeps what lies within half the thickness on either side. */
  | { readonly kind: 'slice'; readonly at: Vec3; readonly normal: Vec3; readonly thickness: number }
  /** Keeps what lies in it; `turn` is in radians round z. `level`: it was drawn as a strip, an upright (false) or a level one, and stays that whatever its size. */
  | { readonly kind: 'box'; readonly center: Vec3; readonly size: Vec3; readonly turn: number; readonly level?: boolean };

export interface CutPlane {
  readonly at: Vec3;
  /** Points to what is taken away; of length 1. */
  readonly normal: Vec3;
}

/** The most planes in one picture: a box, and six more. */
export const MAX_CUT_PLANES = 12;

export function cutPlanes(cuts: readonly Cut[]): CutPlane[] {
  const planes = cuts.flatMap(planesOf);
  if (planes.length > MAX_CUT_PLANES) throw new Error(`A picture takes ${MAX_CUT_PLANES} cutting planes, and these are ${planes.length}.`);
  return planes;
}

function planesOf(cut: Cut): CutPlane[] {
  switch (cut.kind) {
    case 'plane':
      return [{ at: cut.at, normal: vec3Normalize(cut.normal) }];
    case 'slice':
      return bothSides(cut.at, vec3Normalize(cut.normal), cut.thickness / 2);
    case 'box': {
      const turn = mat4RotateZ(cut.turn);
      const axes: readonly Vec3[] = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ];
      return axes.flatMap((axis, a) => bothSides(cut.center, transformDirection(turn, axis), cut.size[a] / 2));
    }
  }
}

function bothSides(at: Vec3, normal: Vec3, half: number): CutPlane[] {
  const away = vec3Scale(normal, half);
  return [
    { at: vec3Add(at, away), normal },
    { at: vec3Sub(at, away), normal: vec3Scale(normal, -1) },
  ];
}

/**
 * The planes as a thing's own small numbers see them, four numbers each: (x, y, z, 1) times those four is above 0 for what is taken
 * away. The distance is worked out here in 64-bit, so the graphics card never sees a large number.
 */
export function planesIn(planes: readonly CutPlane[], place: Mat4): Float64Array {
  const out = new Float64Array(planes.length * 4);
  planes.forEach(({ at, normal }, i) => {
    const [nx, ny, nz] = normal;
    out[i * 4] = place[0] * nx + place[1] * ny + place[2] * nz;
    out[i * 4 + 1] = place[4] * nx + place[5] * ny + place[6] * nz;
    out[i * 4 + 2] = place[8] * nx + place[9] * ny + place[10] * nz;
    out[i * 4 + 3] = vec3Dot(normal, vec3Sub([place[12], place[13], place[14]], at));
  });
  return out;
}

export function staysAfter(planes: readonly CutPlane[], p: readonly number[]): boolean {
  return planes.every(({ at, normal }) => vec3Dot(normal, vec3Sub(p, at)) <= 0);
}

/** Whether a box stays whole, goes whole, or has to be looked into. It may say 'crossed' for one that goes, never the other way. */
export function boxAfterCut(planes: readonly CutPlane[], { min, max }: Bounds3): 'stays' | 'goes' | 'crossed' {
  let whole = true;
  for (const { at, normal } of planes) {
    const outermost: Vec3 = [normal[0] > 0 ? max[0] : min[0], normal[1] > 0 ? max[1] : min[1], normal[2] > 0 ? max[2] : min[2]];
    const innermost: Vec3 = [normal[0] > 0 ? min[0] : max[0], normal[1] > 0 ? min[1] : max[1], normal[2] > 0 ? min[2] : max[2]];
    if (vec3Dot(normal, vec3Sub(innermost, at)) > 0) return 'goes';
    if (vec3Dot(normal, vec3Sub(outermost, at)) > 0) whole = false;
  }
  return whole ? 'stays' : 'crossed';
}
