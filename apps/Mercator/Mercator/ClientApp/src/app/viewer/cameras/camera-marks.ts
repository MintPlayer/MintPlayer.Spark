import { box, cornersAt, mat4Translate, SceneNode, vec3Length, vec3Sub, type PlacedCamera, type Rgba, type Vec3 } from '@mintplayer/mercator-view3d';

// A camera seen from outside (docs/mercator_3d_views_PRD.md D7): a small body where it stands, lines round what it sees, and a block on what it
// aims at. The body and the block are what a press takes hold of. None of it is ever in a picture.

export interface CameraMark {
  readonly node: SceneNode;
  /** The nodes to take hold of, with what they move. */
  readonly handles: ReadonlyMap<SceneNode, 'position' | 'aim'>;
}

const COLOR: Rgba = [1, 0.7, 0.15, 1];
const AIM_COLOR: Rgba = [0.35, 0.8, 1, 1];

/** `size` is half the body's side, in the scene's mm. */
export function cameraMark(camera: PlacedCamera, size: number): CameraMark {
  // Its lines are counted from where it stands: 32-bit numbers hold them wherever that is.
  const node = Object.assign(new SceneNode(), { name: 'camera', matrix: mat4Translate(...camera.position) });
  const from = (point: Vec3): Vec3 => vec3Sub(point, camera.position);
  const corners = cornersAt(camera, vec3Length(from(camera.aim))).map(from);
  const [, , rightTop, leftTop] = corners;
  // A roof over the frame says which side is up.
  const roof = [0, 1, 2].map((i) => {
    const middle = (rightTop[i] + leftTop[i]) / 2;
    return middle + (camera.up[i] / (vec3Length(camera.up) || 1)) * vec3Length(vec3Sub(rightTop, leftTop)) * 0.15;
  }) as [number, number, number];
  const eye: Vec3 = [0, 0, 0];
  const lines = [...corners.flatMap((corner, i) => [eye, corner, corner, corners[(i + 1) % 4]]), leftTop, roof, roof, rightTop];
  node.lines = Float32Array.from(lines.flat());
  node.color = COLOR;
  const block = (at: Vec3, half: number, color: Rgba): SceneNode =>
    node.add(Object.assign(new SceneNode(), { matrix: mat4Translate(...at), mesh: box([-half, -half, -half], [half, half, half]), color }));
  return {
    node,
    handles: new Map([
      [block(eye, size, COLOR), 'position'],
      [block(from(camera.aim), size * 0.6, AIM_COLOR), 'aim'],
    ]),
  };
}
