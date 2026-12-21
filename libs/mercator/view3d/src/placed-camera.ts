import { type OrbitCamera, MAX_PITCH, cameraAxes, cameraEye } from './camera';
import { type Look, lookAt } from './look';
import { type Bounds3, type Vec3, vec3Add, vec3Dot, vec3Length, vec3Normalize, vec3Scale, vec3Sub } from './math';

// A camera that was given a place (docs/mercator_3d_views_PRD.md D6, D7): always with perspective, in 64-bit and in the scene's own
// unit. It says where it stands and what it aims at, not how the window was turned, so it can look straight down and be tilted.

export interface PlacedCamera {
  readonly position: Vec3;
  readonly aim: Vec3;
  readonly up: Vec3;
  /** The focal length in mm, as on a camera with film of 36 by 24 mm: the frame's longer side is 36 mm. */
  readonly lens: number;
  /** The picture, in pixels. */
  readonly width: number;
  readonly height: number;
}

export const MIN_LENS = 8;
export const MAX_LENS = 600;
/** The most pixels a side: what a picture in tiles is made of without trouble (S1). */
export const MAX_FRAME = 8192;
const FILM = 36;

/** The tangent of half the angle from the bottom to the top of the picture. */
function tanHalfOf(lens: number, width: number, height: number): number {
  return (FILM / 2 / lens) * (height / Math.max(width, height));
}

/**
 * What the camera sees. A `picture` of another shape than its frame holds all of the frame and what is beside it, with `room` round it as a
 * part of the picture (0.1: a tenth on every side).
 */
export function lookOfCamera(camera: PlacedCamera, picture: { readonly width: number; readonly height: number } = camera, room = 0): Look {
  const tanHalf = tanHalfOf(camera.lens, camera.width, camera.height) * (picture.height / frameInWindow(camera, picture.width, picture.height, room).height);
  return lookAt(camera.position, camera.aim, camera.up, { kind: 'perspective', tanHalf });
}

/**
 * A camera from what a window shows now. All that is to be seen in the window is in the picture, whatever the shapes of the two are. A
 * window without perspective stands nowhere: its camera shows what is aimed at in the same size, from so far that all of `shown` is well
 * before it. The eye such a window is drawn from can be inside the case.
 */
export function cameraFromWindow(window: OrbitCamera, aspect: number, width: number, height: number, shown?: Bounds3): PlacedCamera {
  const distance = window.orthographic && shown !== undefined ? Math.max(window.distance, 4 * nearestBefore(window, shown)) : window.distance;
  const half = (Math.tan(window.fov / 2) * window.distance) / distance;
  const tanHalf = Math.max(half, (half * aspect * height) / width);
  const lens = Math.min(MAX_LENS, Math.max(MIN_LENS, ((FILM / 2) * height) / Math.max(width, height) / tanHalf));
  return { position: cameraEye({ ...window, distance }), aim: [...window.target], up: cameraAxes(window).up, lens, width, height };
}

/** How far the box comes towards the eye, from what the window aims at. */
function nearestBefore(window: OrbitCamera, { min, max }: Bounds3): number {
  const back = vec3Scale(cameraAxes(window).forward, -1);
  return Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => vec3Dot(back, vec3Sub([(i & 1 ? max : min)[0], (i & 2 ? max : min)[1], (i & 4 ? max : min)[2]], window.target))));
}

/** A part of the window, in the window's own pixels from its left top. */
export interface WindowFrame {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where a camera's picture lies in a window of so many pixels: in the middle, as large as it can be with some room round it. */
export function frameInWindow({ width, height }: Pick<PlacedCamera, 'width' | 'height'>, windowWidth: number, windowHeight: number, room = 0.06): WindowFrame {
  const scale = Math.min((windowWidth * (1 - 2 * room)) / width, (windowHeight * (1 - 2 * room)) / height);
  const [w, h] = [width * scale, height * scale];
  return { left: (windowWidth - w) / 2, top: (windowHeight - h) / 2, width: w, height: h };
}

/**
 * The window's camera to look through a placed one: its picture is exactly what lies in `frameInWindow`. The window can't be tilted, so a
 * camera that is keeps its tilt only as long as the window isn't turned (`cameraFromLook`).
 */
export function windowThrough(camera: PlacedCamera, windowWidth: number, windowHeight: number, room?: number): OrbitCamera {
  const frame = frameInWindow(camera, windowWidth, windowHeight, room);
  const back = vec3Sub(camera.position, camera.aim);
  const distance = Math.max(vec3Length(back), 1e-3);
  const [x, y, z] = vec3Scale(back, 1 / distance);
  const pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, Math.asin(Math.max(-1, Math.min(1, z)))));
  // Straight above or below, only the way up tells how the picture is turned.
  const flat = Math.hypot(x, y) < 1e-6;
  const yaw = flat ? Math.atan2(camera.up[1], camera.up[0]) + (z > 0 ? Math.PI : 0) : Math.atan2(y, x);
  const tanHalf = tanHalfOf(camera.lens, camera.width, camera.height) * (windowHeight / frame.height);
  return { target: [...camera.aim], distance, yaw, pitch, fov: 2 * Math.atan(tanHalf), orthographic: false };
}

/** The camera after the window that looks through it was turned, panned or zoomed. Its lens and its frame stay. */
export function cameraAfterWindow(camera: PlacedCamera, window: OrbitCamera): PlacedCamera {
  return { ...camera, position: cameraEye(window), aim: [...window.target], up: cameraAxes(window).up };
}

/** The camera with another place or aim. The way up stays "z is up"; nothing happens when the two would fall together. */
export function movedCamera(camera: PlacedCamera, to: { readonly position?: Vec3; readonly aim?: Vec3 }): PlacedCamera {
  const [position, aim] = [to.position ?? camera.position, to.aim ?? camera.aim];
  if (vec3Length(vec3Sub(aim, position)) < 1e-6) return camera;
  return { ...camera, position, aim, up: lookAt(position, aim, [0, 0, 1], { kind: 'perspective', tanHalf: 1 }).up };
}

/** The four corners of what the camera sees at a distance before it: left bottom, right bottom, right top, left top. */
export function cornersAt(camera: PlacedCamera, distance: number): [Vec3, Vec3, Vec3, Vec3] {
  const { eye, right, up, forward } = lookOfCamera(camera);
  const h = tanHalfOf(camera.lens, camera.width, camera.height) * distance;
  const w = (h * camera.width) / camera.height;
  const middle = vec3Add(eye, vec3Scale(vec3Normalize(forward), distance));
  const at = (x: number, y: number): Vec3 => vec3Add(middle, vec3Add(vec3Scale(right, x), vec3Scale(up, y)));
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
}
