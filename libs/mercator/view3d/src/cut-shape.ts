import { cutPlanes, type Cut, type CutPlane } from './cut';
import { type Bounds3, type Vec3, mat4RotateZ, transformDirection, vec3Add, vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Scale, vec3Sub } from './math';
import type { SurfacePoint } from './scene';

// A cut as the user handles it (docs/mercator_3d_views_PRD.md D34): what it is moved by, its outline in the picture, and its numbers.

/** A place that a cut is moved by, along a line. */
export interface CutGrip {
  readonly at: Vec3;
  /** Of length 1. */
  readonly along: Vec3;
  /** The cut when the grip is moved so far. */
  moved(by: number): Cut;
}

/** What a side of a box, or a slice, can't get thinner than. */
export const THINNEST_CUT = 1e-3;

export function cutGrips(cut: Cut): CutGrip[] {
  switch (cut.kind) {
    case 'plane': {
      const along = vec3Normalize(cut.normal);
      return [{ at: cut.at, along, moved: (by) => ({ ...cut, at: vec3Add(cut.at, vec3Scale(along, by)) }) }];
    }
    case 'slice': {
      const along = vec3Normalize(cut.normal);
      return [
        { at: cut.at, along, moved: (by) => ({ ...cut, at: vec3Add(cut.at, vec3Scale(along, by)) }) },
        // Its middle stays where it is.
        { at: vec3Add(cut.at, vec3Scale(along, cut.thickness / 2)), along, moved: (by) => ({ ...cut, thickness: Math.max(THINNEST_CUT, cut.thickness + 2 * by) }) },
      ];
    }
    case 'box':
      return boxAxes(cut.turn).flatMap((axis, a) =>
        [1, -1].map((side): CutGrip => {
          const along = vec3Scale(axis, side);
          return {
            at: vec3Add(cut.center, vec3Scale(along, cut.size[a] / 2)),
            along,
            // The side across from it stays where it is.
            moved: (by) => {
              const grown = Math.max(THINNEST_CUT - cut.size[a], by);
              const size: [number, number, number] = [...cut.size];
              size[a] += grown;
              return { ...cut, size, center: vec3Add(cut.center, vec3Scale(along, grown / 2)) };
            },
          };
        }),
      );
  }
}

const boxAxes = (turn: number): Vec3[] => ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((axis) => transformDirection(mat4RotateZ(turn), axis));

/** Line segments that show a cut in the picture, x, y, z counted from `origin`: a frame as wide as what is cut, or the edges of a box. */
export function cutOutline(cut: Cut, shown: Bounds3, origin: Vec3): Float32Array {
  const out: number[] = [];
  const line = (from: Vec3, to: Vec3): void => void out.push(...vec3Sub(from, origin), ...vec3Sub(to, origin));
  const round = (corners: readonly Vec3[]): void => corners.forEach((corner, i) => line(corner, corners[(i + 1) % corners.length]));
  if (cut.kind === 'box') {
    const [x, y, z] = boxAxes(cut.turn).map((axis, a) => vec3Scale(axis, cut.size[a] / 2));
    const ring = (up: number): Vec3[] =>
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => vec3Add(cut.center, vec3Add(vec3Add(vec3Scale(x, a), vec3Scale(y, b)), vec3Scale(z, up))));
    const [low, high] = [ring(-1), ring(1)];
    round(low);
    round(high);
    low.forEach((corner, i) => line(corner, high[i]));
  } else for (const plane of cutPlanes([cut])) round(frameOf(plane, shown));
  return Float32Array.from(out);
}

/** Four corners in the plane, round where a box lies when it is looked at straight. */
function frameOf({ at, normal: n }: CutPlane, { min, max }: Bounds3): Vec3[] {
  const u = Math.abs(n[2]) > 0.9 ? vec3Normalize([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]) : vec3Normalize([-n[1], n[0], 0]);
  const v = vec3Cross(n, u);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const corner = vec3Sub([(i & 1 ? max : min)[0], (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]], at);
    const [a, b] = [vec3Dot(corner, u), vec3Dot(corner, v)];
    [u0, u1, v0, v1] = [Math.min(u0, a), Math.max(u1, a), Math.min(v0, b), Math.max(v1, b)];
  }
  const room = 0.03 * Math.max(u1 - u0, v1 - v0);
  return [[u0 - room, v0 - room], [u1 + room, v0 - room], [u1 + room, v1 + room], [u0 - room, v1 + room]].map(([a, b]) => vec3Add(at, vec3Add(vec3Scale(u, a), vec3Scale(v, b))));
}

/** The numbers of a plane or a slice. */
export interface CutNumbers {
  /** How far it lies from the scene's 0, along its own direction: of a level plane its height. */
  readonly position: number;
  /** 0 for a level plane, 90 for an upright one, in degrees. */
  readonly tilt: number;
  /** To which side it leans or looks: 0 is to the right (east), counter-clockwise, in degrees. */
  readonly turn: number;
}

type Flat = Extract<Cut, { normal: Vec3 }>;

/** Which of its two directions counts as forward: a flipped plane at a height of 40 still lies at 40. */
const forward = (n: Vec3): 1 | -1 => (n[2] > 1e-9 || (Math.abs(n[2]) <= 1e-9 && (n[0] > 1e-9 || (Math.abs(n[0]) <= 1e-9 && n[1] >= 0))) ? 1 : -1);

export function numbersOf({ at, normal }: Flat): CutNumbers {
  const unit = vec3Normalize(normal);
  const n = vec3Scale(unit, forward(unit));
  const level = Math.hypot(n[0], n[1]) < 1e-9;
  return { position: vec3Dot(n, at), tilt: degrees(Math.acos(Math.min(1, n[2]))), turn: level ? 0 : degrees(Math.atan2(n[1], n[0])) };
}

/** The same cut with another number. Tilting and turning go round the place that it is held by, and leave its other side where it was. */
export function withNumbers<T extends Flat>(cut: T, change: Partial<CutNumbers>): T {
  const unit = vec3Normalize(cut.normal);
  const side = forward(unit);
  const now = numbersOf(cut);
  let { at, normal } = cut;
  if (change.tilt !== undefined || change.turn !== undefined) {
    const [tilt, turn] = [radians(change.tilt ?? now.tilt), radians(change.turn ?? now.turn)];
    normal = vec3Scale([clean(Math.sin(tilt) * Math.cos(turn)), clean(Math.sin(tilt) * Math.sin(turn)), clean(Math.cos(tilt))], side);
  }
  if (change.position !== undefined) at = vec3Add(at, vec3Scale(vec3Scale(unit, side), change.position - now.position));
  return { ...cut, at, normal };
}

/** The other side goes. A slice and a box have no other side. */
export const flipped = (cut: Cut): Cut => (cut.kind === 'plane' ? { ...cut, normal: vec3Scale(cut.normal, -1) } : cut);

/** Without a thickness a plane, with one a slice. */
export function withThickness({ at, normal }: Flat, thickness: number | null): Flat {
  return thickness === null ? { kind: 'plane', at, normal } : { kind: 'slice', at, normal, thickness: Math.max(THINNEST_CUT, thickness) };
}

/** The same cut in a scene whose heights are shown so many times larger. */
export function stretchedCut(cut: Cut, times: number): Cut {
  if (times === 1) return cut;
  const up = ([x, y, z]: Vec3): Vec3 => [x, y, z * times];
  if (cut.kind === 'box') return { ...cut, center: up(cut.center), size: up(cut.size) };
  const unit = vec3Normalize(cut.normal);
  const normal: Vec3 = [unit[0], unit[1], unit[2] / times];
  const long = vec3Length(normal);
  const stretched = { ...cut, at: up(cut.at), normal: vec3Scale(normal, 1 / long) };
  return stretched.kind === 'slice' ? { ...stretched, thickness: stretched.thickness / long } : stretched;
}

/** Below this a part of a face's normal is only what 32-bit numbers put it off. */
const HAIR = 1e-5;
/** The sine of how far ground may slope, or a wall lean, that is known by its points. */
const NEARLY = 0.15;

/**
 * A plane on what was pointed at: what is before it goes. A face is followed as it is. What points say of a surface is an estimate: nearly level ground
 * gives a level plane and a wall an upright one, while a roof keeps its slope. `times` is how much larger the heights are shown.
 */
export function cutOnSurface({ point, normal, guessed = false }: SurfacePoint, times = 1): Cut {
  const cut = stretchedCut({ kind: 'plane', at: point, normal }, 1 / times);
  if (cut.kind === 'box') return cut;
  const [x, y, z] = vec3Normalize(cut.normal);
  if (guessed && Math.hypot(x, y) < NEARLY) return { ...cut, normal: [0, 0, Math.sign(z)] };
  if (guessed && Math.abs(z) < NEARLY) return { ...cut, normal: vec3Normalize([x, y, 0]) };
  const exact = (v: number): number => (Math.abs(v) < HAIR ? 0 : v);
  return { ...cut, normal: vec3Normalize([exact(x), exact(y), exact(z)]) };
}

const degrees = (r: number): number => (r * 180) / Math.PI;
const radians = (d: number): number => (d * Math.PI) / 180;
/** The cosine of 90 degrees is a little beside 0, and then a level plane isn't level. */
const clean = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);
