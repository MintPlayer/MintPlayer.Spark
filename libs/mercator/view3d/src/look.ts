import { type OrbitCamera, cameraAxes, cameraEye } from './camera';
import {
  type Bounds3,
  type Mat4,
  type Vec3,
  boundsCenter,
  boundsRadius,
  mat4Identity,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from './math';

// How a picture looks at a scene (docs/mercator_3d_views_PRD.md D3, D6): a place and three directions, all in 64-bit, and a lens.
// The window's orbit camera, a placed camera and a view on a sheet each become a look, so the renderer knows only this one form.

export type Lens =
  /** The tangent of half the angle from the bottom to the top of the picture. */
  | { readonly kind: 'perspective'; readonly tanHalf: number }
  /** Half of what the picture shows from bottom to top, in the scene's unit. */
  | { readonly kind: 'parallel'; readonly halfHeight: number };

export interface Look {
  readonly eye: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly forward: Vec3;
  readonly lens: Lens;
}

/** A part of a picture, each from 0 to 1 of the whole, from its left and its bottom. */
export interface PicturePart {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly top: number;
}

/** A look from one point at another. Straight up or down, where "z is up" says nothing, north (+y) is up, as on a plan. */
export function lookAt(eye: Vec3, aim: Vec3, up: Vec3, lens: Lens): Look {
  const forward = vec3Normalize(vec3Sub(aim, eye));
  let right = vec3Cross(forward, vec3Normalize(up));
  if (vec3Length(right) < 1e-9) right = vec3Cross(forward, Math.abs(forward[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1]);
  right = vec3Normalize(right);
  return { eye, right, up: vec3Cross(right, forward), forward, lens };
}

export function lookOfOrbit(c: OrbitCamera): Look {
  const tanHalf = Math.tan(c.fov / 2);
  const lens: Lens = c.orthographic ? { kind: 'parallel', halfHeight: c.distance * tanHalf } : { kind: 'perspective', tanHalf };
  return { eye: cameraEye(c), ...cameraAxes(c), lens };
}

/** How far a point lies in front of the eye, along the look. */
export function depthOf(look: Look, p: readonly number[]): number {
  return vec3Dot(vec3Sub(p, look.eye), look.forward);
}

/** What one pixel covers at a depth, in the scene's unit, in a picture of so many pixels high. */
export function pixelSize(look: Look, height: number, depth: number): number {
  const half = look.lens.kind === 'parallel' ? look.lens.halfHeight : look.lens.tanHalf * Math.max(depth, 0);
  return (2 * half) / Math.max(1, height);
}

/** Where a point is seen in a picture, in its pixels from the left top; null for what a lens has behind it. It can lie beside the picture. */
export function onScreen(look: Look, width: number, height: number, point: Vec3): { readonly x: number; readonly y: number } | null {
  const depth = depthOf(look, point);
  if (look.lens.kind === 'perspective' && depth <= 0) return null;
  const size = pixelSize(look, height, depth);
  const from = vec3Sub(point, look.eye);
  return { x: width / 2 + vec3Dot(from, look.right) / size, y: height / 2 - vec3Dot(from, look.up) / size };
}

/** Near and far that take in all of the scene. An empty one gets a range that any lens can work with. */
export function clipRange(look: Look, bounds: Bounds3 | null): { near: number; far: number } {
  if (!bounds) return { near: 0.01, far: 100 };
  const r = boundsRadius(bounds) * 1.01 + 1e-6;
  const d = depthOf(look, boundsCenter(bounds));
  if (look.lens.kind === 'parallel') return { near: d - r, far: d + r };
  // A lens sees nothing behind itself, and a tiny near wrecks the depth's precision.
  const far = Math.max(d + r, 1e-3);
  return { near: Math.max(d - r, far * 1e-4), far };
}

/** The ray through a place in the picture, both from -1 to 1, y up. A parallel one starts at `near`, which may lie behind the eye. */
export function rayThrough(look: Look, aspect: number, x: number, y: number, near = 0): { origin: Vec3; direction: Vec3 } {
  const { eye, right, up, forward, lens } = look;
  const half = lens.kind === 'parallel' ? lens.halfHeight : lens.tanHalf;
  const aside = vec3Add(vec3Scale(right, x * half * aspect), vec3Scale(up, y * half));
  if (lens.kind === 'perspective') return { origin: eye, direction: vec3Normalize(vec3Add(forward, aside)) };
  return { origin: vec3Add(vec3Add(eye, aside), vec3Scale(forward, near)), direction: forward };
}

/** From the scene to the picture (or to one part of it), in 64-bit: a scene far from its origin loses nothing here. */
export function lookMatrix(look: Look, aspect: number, bounds: Bounds3 | null, part?: PicturePart): Mat4 {
  const { near, far } = clipRange(look, bounds);
  const { lens } = look;
  const projection =
    lens.kind === 'parallel'
      ? mat4Ortho(-lens.halfHeight * aspect, lens.halfHeight * aspect, -lens.halfHeight, lens.halfHeight, near, far)
      : mat4Perspective(2 * Math.atan(lens.tanHalf), aspect, near, far);
  const whole = mat4Multiply(projection, viewMatrix(look));
  return part ? mat4Multiply(partMatrix(part), whole) : whole;
}

function viewMatrix({ eye, right, up, forward }: Look): Mat4 {
  const m = mat4Identity();
  for (let a = 0; a < 3; a++) {
    m[a * 4] = right[a];
    m[a * 4 + 1] = up[a];
    m[a * 4 + 2] = -forward[a];
  }
  m[12] = -vec3Dot(right, eye);
  m[13] = -vec3Dot(up, eye);
  m[14] = vec3Dot(forward, eye);
  return m;
}

/** Stretches one part of the picture over the whole target; it works before the divide, so for both lenses. */
function partMatrix({ left, right, bottom, top }: PicturePart): Mat4 {
  const m = mat4Identity();
  m[0] = 1 / (right - left);
  m[5] = 1 / (top - bottom);
  m[12] = (1 - left - right) / (right - left);
  m[13] = (1 - bottom - top) / (top - bottom);
  return m;
}
