import { box, cornersAt, depthOf, mat4Multiply, mat4Scale, mat4Translate, pixelSize, SceneNode, vec3Length, vec3Sub, type Look, type PlacedCamera, type Rgba, type Vec3 } from '@mintplayer/mercator-view3d';

// A camera seen from outside (docs/mercator_3d_views_PRD.md D7): a small body where it stands, lines round what it sees, and a block on what it
// aims at. The body and the block are what a press takes hold of. None of it is ever in a picture.

export interface CameraMark {
  readonly node: SceneNode;
  /** The nodes to take hold of, with what they move. */
  readonly handles: ReadonlyMap<SceneNode, 'position' | 'aim'>;
  /** Gives the blocks their size on the screen: `half` a side in pixels, in a picture of so many pixels high. */
  sized(look: Look, height: number, half: number): void;
}

const COLOR: Rgba = [1, 0.7, 0.15, 1];
const AIM_COLOR: Rgba = [0.35, 0.8, 1, 1];

export function cameraMark(camera: PlacedCamera): CameraMark {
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
  const block = (at: Vec3, color: Rgba): SceneNode => node.add(Object.assign(new SceneNode(), { matrix: mat4Translate(...at), mesh: box([-1, -1, -1], [1, 1, 1]), color, inFront: true }));
  const [body, aim] = [block(eye, COLOR), block(from(camera.aim), AIM_COLOR)];
  return {
    node,
    handles: new Map([
      [body, 'position'],
      [aim, 'aim'],
    ]),
    sized: (look, height, half) => {
      for (const [handle, at, part] of [[body, camera.position, 1], [aim, camera.aim, 0.75]] as const) {
        // One at the eye itself or behind it has no size, and a matrix of nothing can't be turned round.
        const size = Math.max(1e-6, pixelSize(look, height, depthOf(look, at)) * half * part);
        handle.matrix = mat4Multiply(mat4Translate(...from(at)), mat4Scale(size, size, size));
      }
    },
  };
}
