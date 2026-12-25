import { box, cornersAt, depthOf, mat4Multiply, mat4Scale, mat4Translate, pixelSize, SceneNode, vec3Length, vec3Scale, vec3Sub, type Look, type PlacedCamera, type Rgba, type Vec3 } from '@mintplayer/mercator-view3d';

// A camera seen from outside (docs/mercator_3d_views_PRD.md D7): a small body where it stands and lines round what it sees. One that can be moved has a
// block on what it aims at as well: the body and the block are what a press takes hold of. None of it is ever in a picture.

export interface CameraMark {
  readonly node: SceneNode;
  /** Where it stands, and the corners of what it sees. */
  readonly points: readonly Vec3[];
  /** The nodes to take hold of, with what they move. */
  readonly handles: ReadonlyMap<SceneNode, 'position' | 'aim'>;
  /** Gives the blocks their size on the screen: `half` a side in pixels, in a picture of so many pixels high. */
  sized(look: Look, height: number, half: number): void;
  /** With its body, or its lines alone: among many only the nearest have one (D35). */
  body(shown: boolean): void;
}

/** Of the body of a camera that can't be moved, in parts of one that can. */
const STILL = 0.5;

const COLOR: Rgba = [1, 0.7, 0.15, 1];
const AIM_COLOR: Rgba = [0.35, 0.8, 1, 1];

/** Where a camera stands, and the corners of what it sees at what it aims at: left bottom, right bottom, right top, left top. */
export const cameraPoints = (camera: PlacedCamera): readonly Vec3[] => [camera.position, ...cornersAt(camera, vec3Length(vec3Sub(camera.aim, camera.position)))];

/** Of the lines round what a camera sees, when there are many cameras: whole, those would hide the model that they all look at. */
export const SHORT = 0.15;

/** A camera nearer than this part of the way to what it aims at is the window itself: it was placed from there, or is looked through again. */
const AT_THE_EYE = 0.02;

/** `reach`: how far its lines go to what it aims at, 1 for all the way. */
export function cameraMark(camera: PlacedCamera, movable: boolean, reach = 1): CameraMark {
  // Its lines are counted from where it stands: 32-bit numbers hold them wherever that is.
  const node = Object.assign(new SceneNode(), { name: 'camera', matrix: mat4Translate(...camera.position) });
  const from = (point: Vec3): Vec3 => vec3Sub(point, camera.position);
  const points = cameraPoints(camera);
  const corners = points.slice(1).map((point) => vec3Scale(from(point), reach));
  const [, , rightTop, leftTop] = corners;
  // A roof over the frame says which side is up.
  const roof = [0, 1, 2].map((i) => {
    const middle = (rightTop[i] + leftTop[i]) / 2;
    return middle + (camera.up[i] / (vec3Length(camera.up) || 1)) * vec3Length(vec3Sub(rightTop, leftTop)) * 0.15;
  }) as [number, number, number];
  const eye: Vec3 = [0, 0, 0];
  const away = vec3Length(from(camera.aim));
  const lines = [...corners.flatMap((corner, i) => [eye, corner, corner, corners[(i + 1) % 4]]), leftTop, roof, roof, rightTop];
  node.lines = Float32Array.from(lines.flat());
  node.color = COLOR;
  const block = (at: Vec3, color: Rgba): SceneNode => node.add(Object.assign(new SceneNode(), { matrix: mat4Translate(...at), mesh: box([-1, -1, -1], [1, 1, 1]), color, inFront: true, pressedThrough: !movable }));
  const blocks: { readonly handle: SceneNode; readonly what: 'position' | 'aim'; readonly part: number }[] = [{ handle: block(eye, COLOR), what: 'position', part: movable ? 1 : STILL }];
  if (movable) blocks.push({ handle: block(from(camera.aim), AIM_COLOR), what: 'aim', part: 0.75 });
  return {
    node,
    points,
    handles: new Map(movable ? blocks.map(({ handle, what }) => [handle, what]) : []),
    body: (shown) => {
      for (const { handle } of blocks) handle.visible = movable || shown;
    },
    sized: (look, height, half) => {
      for (const { handle, what, part } of blocks) {
        const at = camera[what];
        // One at the eye itself or behind it has no size, or it would be before everything that is pressed. A matrix of nothing can't be turned round.
        const depth = depthOf(look, at);
        const size = depth < AT_THE_EYE * away ? 1e-6 : Math.max(1e-6, pixelSize(look, height, depth) * half * part);
        handle.matrix = mat4Multiply(mat4Translate(...from(at)), mat4Scale(size, size, size));
      }
    },
  };
}
