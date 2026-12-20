import {
  type Bounds3,
  type Mat4,
  type Vec3,
  boundsCenter,
  boundsRadius,
  mat4Invert,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  transformPoint,
  vec3Add,
  vec3Cross,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
} from './math';

// The orbit camera as pure functions (docs/mercator_pcb_PRD.md §5.10 T1). The camera sits on a sphere round `target`: yaw turns
// round z (0 puts the eye on +x, seen looking back along -x), pitch lifts it (+90 degrees is straight above). Perspective and
// orthographic share one size rule: the visible half height at the target is `distance * tan(fov / 2)`, so switching between them
// keeps the picture the same size.

export type ViewName = 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'iso';

export interface OrbitCamera {
  target: Vec3;
  distance: number;
  /** Radians round z. */
  yaw: number;
  /** Radians above the horizon. */
  pitch: number;
  /** Vertical field of view, radians. */
  fov: number;
  orthographic: boolean;
}

/** Just short of straight up, so the up vector never degenerates. */
export const MAX_PITCH = Math.PI / 2 - 1e-4;
const MIN_DISTANCE = 1e-3;
const MAX_DISTANCE = 1e9;

export function createCamera(): OrbitCamera {
  return { target: [0, 0, 0], distance: 100, yaw: -Math.PI / 4, pitch: Math.PI / 6, fov: Math.PI / 4, orthographic: false };
}

export function cameraEye(c: OrbitCamera): Vec3 {
  const cp = Math.cos(c.pitch);
  return [
    c.target[0] + c.distance * cp * Math.cos(c.yaw),
    c.target[1] + c.distance * cp * Math.sin(c.yaw),
    c.target[2] + c.distance * Math.sin(c.pitch),
  ];
}

export function cameraView(c: OrbitCamera): Mat4 {
  return mat4LookAt(cameraEye(c), c.target, [0, 0, 1]);
}

/** The screen's right and up directions in the world, and the way the camera looks. */
export function cameraAxes(c: OrbitCamera): { right: Vec3; up: Vec3; forward: Vec3 } {
  const forward = vec3Normalize(vec3Sub(c.target, cameraEye(c)));
  const right = vec3Normalize(vec3Cross(forward, [0, 0, 1]));
  const up = vec3Cross(right, forward);
  return { right, up, forward };
}

/** Near and far for the scene: the sphere round the bounds decides, and an empty scene gets a range round the target. */
export function cameraClip(c: OrbitCamera, bounds: Bounds3 | null): { near: number; far: number } {
  if (!bounds) return { near: c.distance * 0.01, far: c.distance * 100 };
  const eye = cameraEye(c);
  const centre = boundsCenter(bounds);
  const r = boundsRadius(bounds) * 1.01 + 1e-6;
  const d = Math.hypot(centre[0] - eye[0], centre[1] - eye[1], centre[2] - eye[2]);
  const far = Math.max(d + r, 1e-3);
  // An orthographic view may keep geometry behind the eye; a perspective one cannot, and a tiny near wrecks the depth precision.
  const near = c.orthographic ? d - r : Math.max(d - r, far * 1e-4);
  return { near, far };
}

export function cameraProjection(c: OrbitCamera, aspect: number, near: number, far: number): Mat4 {
  if (c.orthographic) {
    const h = c.distance * Math.tan(c.fov / 2);
    return mat4Ortho(-h * aspect, h * aspect, -h, h, near, far);
  }
  return mat4Perspective(c.fov, aspect, near, far);
}

export function cameraViewProjection(c: OrbitCamera, aspect: number, bounds: Bounds3 | null): Mat4 {
  const { near, far } = cameraClip(c, bounds);
  return mat4Multiply(cameraProjection(c, aspect, near, far), cameraView(c));
}

/** The camera turned to look along an axis (or iso: from the front, right and above); the target and distance are kept. */
export function viewCamera(c: OrbitCamera, view: ViewName): OrbitCamera {
  // The front looks along +y, so the eye sits at -y.
  let yaw = -Math.PI / 2;
  let pitch = 0;
  switch (view) {
    case 'top':
      pitch = MAX_PITCH;
      break;
    case 'bottom':
      // Turned over as a page is: up stays up, so what is written on the underside reads upright (docs/mercator_pcb_quality_PRD.md Q-D24).
      yaw = Math.PI / 2;
      pitch = -MAX_PITCH;
      break;
    case 'front':
      break;
    case 'back':
      yaw = Math.PI / 2;
      break;
    case 'right':
      yaw = 0;
      break;
    case 'left':
      yaw = Math.PI;
      break;
    case 'iso':
      yaw = -Math.PI / 4;
      pitch = Math.atan(1 / Math.SQRT2);
      break;
  }
  return { ...c, target: [...c.target], yaw, pitch };
}

/** The camera that frames the bounds, with a margin, keeping the viewing angles. */
export function fitCamera(c: OrbitCamera, bounds: Bounds3, aspect: number, margin = 1.1): OrbitCamera {
  // The box's eight corners, seen along the camera's axes, have to fit: a bounding sphere leaves a flat board half the picture
  // (the PCB hand check, 2026-12-17).
  const target = boundsCenter(bounds);
  const { right, up, forward } = cameraAxes({ ...c, target });
  const tanV = Math.tan(c.fov / 2);
  const tanH = tanV * Math.max(aspect, 1e-6);
  let distance = 1e-6;
  for (const x of [bounds.min[0], bounds.max[0]]) {
    for (const y of [bounds.min[1], bounds.max[1]]) {
      for (const z of [bounds.min[2], bounds.max[2]]) {
        const v: Vec3 = [x - target[0], y - target[1], z - target[2]];
        const across = Math.abs(dot(v, right)) * margin;
        const high = Math.abs(dot(v, up)) * margin;
        // Seen in perspective, a corner nearer the eye than the target needs more room, one further needs less.
        const depth = c.orthographic ? 0 : dot(v, forward);
        distance = Math.max(distance, across / tanH - depth, high / tanV - depth);
        // The eye stays in front of every corner.
        if (!c.orthographic) distance = Math.max(distance, -depth * 1.01);
      }
    }
  }
  return { ...c, target, distance: clampDistance(distance) };
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function clampDistance(d: number): number {
  return Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, d));
}

/** Orbit by pixel deltas (a drag to the right turns the scene to the right). */
export function orbitBy(c: OrbitCamera, dxPixels: number, dyPixels: number, radiansPerPixel = 0.008): OrbitCamera {
  return {
    ...c,
    target: [...c.target],
    yaw: c.yaw - dxPixels * radiansPerPixel,
    pitch: Math.min(MAX_PITCH, Math.max(-MAX_PITCH, c.pitch + dyPixels * radiansPerPixel)),
  };
}

/** Pan by pixel deltas: the scene follows the pointer. `height` is the canvas height in pixels. */
export function panBy(c: OrbitCamera, dxPixels: number, dyPixels: number, height: number): OrbitCamera {
  const perPixel = (2 * c.distance * Math.tan(c.fov / 2)) / Math.max(1, height);
  const { right, up } = cameraAxes(c);
  const move = vec3Add(vec3Scale(right, -dxPixels * perPixel), vec3Scale(up, dyPixels * perPixel));
  return { ...c, target: vec3Add(c.target, move) };
}

/**
 * Zoom by a factor (below 1 zooms in), keeping the point under the pointer where it is on the screen. `ndcX` and `ndcY` are the
 * pointer in -1..1 (y up). The point is the one on the plane through the target facing the camera; the target slides towards it.
 */
export function zoomAt(c: OrbitCamera, factor: number, ndcX: number, ndcY: number, aspect: number): OrbitCamera {
  const distance = clampDistance(c.distance * factor);
  const f = distance / c.distance;
  const half = Math.tan(c.fov / 2) * c.distance;
  const { right, up } = cameraAxes(c);
  const offset = vec3Add(vec3Scale(right, ndcX * aspect * half), vec3Scale(up, ndcY * half));
  return { ...c, distance, target: vec3Add(c.target, vec3Scale(offset, 1 - f)) };
}

/** The ray through a pixel's normalised position: where it starts (on the near plane) and which way it goes. */
export function pixelRay(viewProjection: Mat4, ndcX: number, ndcY: number): { origin: Vec3; direction: Vec3 } | null {
  const inv = mat4Invert(viewProjection);
  if (!inv) return null;
  const near = transformPoint(inv, [ndcX, ndcY, -1]);
  const far = transformPoint(inv, [ndcX, ndcY, 1]);
  const direction = vec3Normalize(vec3Sub(far, near));
  return { origin: near, direction };
}
