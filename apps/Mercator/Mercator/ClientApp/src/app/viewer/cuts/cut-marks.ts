import { box, cutGrips, cutOutline, depthOf, mat4Multiply, mat4Scale, mat4Translate, pixelSize, SceneNode, vec3Add, vec3Scale, vec3Sub, type Bounds3, type Cut, type CutGrip, type Look, type Rgba } from '@mintplayer/mercator-view3d';

// The chosen cut in the picture (docs/mercator_3d_views_PRD.md D34): its outline, and the blocks that it is moved by. None of it is ever in an image.

export interface CutMark {
  readonly node: SceneNode;
  /** The nodes to take hold of. */
  readonly grips: ReadonlyMap<SceneNode, CutGrip>;
  /** Gives the blocks their size on the screen: `half` a side in pixels, in a picture of so many pixels high. */
  sized(look: Look, height: number, half: number): void;
}

const COLOR: Rgba = [1, 0.35, 0.6, 1];
const SIDE_COLOR: Rgba = [0.6, 0.9, 0.35, 1];
const BLOCK = box([-1, -1, -1], [1, 1, 1]);
/** Of the line through a block that says which way it goes, in halves of its side. */
const REACH = 4;

/** `shown`: the box round what is cut, which the outline goes round. */
export function cutMark(cut: Cut, shown: Bounds3): CutMark {
  const origin = cut.kind === 'box' ? cut.center : cut.at;
  // Counted from the cut: 32-bit numbers hold its lines wherever it is.
  const node = Object.assign(new SceneNode(), { name: 'cut', matrix: mat4Translate(...origin), lines: cutOutline(cut, shown, origin), color: COLOR });
  const grips = cutGrips(cut).map((grip, i) => {
    // A slice is moved by its middle, and gets thicker by its side.
    const side = cut.kind === 'slice' && i === 1;
    const ends = [vec3Scale(grip.along, -REACH), vec3Scale(grip.along, REACH)];
    const handle = node.add(Object.assign(new SceneNode(), { mesh: BLOCK, lines: Float32Array.from(ends.flat()), color: side ? SIDE_COLOR : COLOR, inFront: true }));
    return { handle, grip, side };
  });
  return {
    node,
    grips: new Map(grips.map(({ handle, grip }) => [handle, grip])),
    sized: (look, height, half) => {
      for (const { handle, grip, side } of grips) {
        // One at the eye itself or behind it has no size, and a matrix of nothing can't be turned round.
        const size = Math.max(1e-6, pixelSize(look, height, depthOf(look, grip.at)) * half);
        // Clear of the block in the middle, however thin the slice is.
        const at = side ? vec3Add(grip.at, vec3Scale(grip.along, size * (REACH + 1))) : grip.at;
        handle.matrix = mat4Multiply(mat4Translate(...vec3Sub(at, origin)), mat4Scale(size, size, size));
      }
    },
  };
}
