import { box, cutGrips, cutOutline, depthOf, mat4Multiply, mat4Scale, mat4Translate, pixelSize, SceneNode, vec3Add, vec3Length, vec3Normalize, vec3Scale, vec3Sub, type Bounds3, type Cut, type CutGrip, type Look, type Rgba, type Vec3 } from '@mintplayer/mercator-view3d';

// Cuts in the picture (docs/mercator_3d_views_PRD.md D34, D35): the outline of each, and of the chosen one the blocks that it is moved by. None of it is ever in an
// image.

export interface CutMark {
  readonly node: SceneNode;
  /** Two corners of its outline: its name stands at the first. */
  readonly points: readonly [Vec3, Vec3];
  /** The nodes to take hold of. */
  readonly grips: ReadonlyMap<SceneNode, CutGrip>;
  /** Gives the blocks their size on the screen: `half` a side in pixels, in a picture of so many pixels high. */
  sized(look: Look, height: number, half: number): void;
}

const COLOR: Rgba = [1, 0.35, 0.6, 1];
/** Of one that doesn't cut now. */
const DIM_COLOR: Rgba = [0.55, 0.32, 0.43, 1];
const SIDE_COLOR: Rgba = [0.6, 0.9, 0.35, 1];
const BLOCK = box([-1, -1, -1], [1, 1, 1]);
/** Of the line through a block that says which way it goes, in halves of its side. */
const REACH = 4;
/** Of the arrow at the corner of a plane, in parts of its outline's first side. */
const ARROW = 0.06;

/** To the side that is looked at: what a plane leaves. */
function arrowOf(cut: Cut, lines: Float32Array): number[] {
  if (cut.kind !== 'plane') return [];
  const [from, to] = [[lines[0], lines[1], lines[2]], [lines[3], lines[4], lines[5]]] as const;
  const side = vec3Sub(to, from);
  const [long, forth] = [ARROW * vec3Length(side), vec3Scale(vec3Normalize(cut.normal), -1)];
  const tip = vec3Add(from, vec3Scale(forth, long));
  const back = vec3Sub(tip, vec3Scale(forth, long / 3));
  const wide = vec3Scale(side, ARROW / 6);
  return [from, tip, tip, vec3Add(back, wide), tip, vec3Sub(back, wide)].flat();
}

export interface CutMarkLook {
  /** It has blocks to be moved by. */
  readonly grips?: boolean;
  /** It doesn't cut now. */
  readonly dim?: boolean;
}

/** `shown`: the box round what is cut, which the outline goes round. */
export function cutMark(cut: Cut, shown: Bounds3, { grips: movable = true, dim = false }: CutMarkLook = {}): CutMark {
  const origin = cut.kind === 'box' ? cut.center : cut.at;
  // Counted from the cut: 32-bit numbers hold its lines wherever it is.
  const outline = cutOutline(cut, shown, origin);
  const node = Object.assign(new SceneNode(), { name: 'cut', matrix: mat4Translate(...origin), lines: Float32Array.from([...outline, ...arrowOf(cut, outline)]), color: dim ? DIM_COLOR : COLOR });
  const corner = (at: number): Vec3 => vec3Add(origin, [outline[at], outline[at + 1], outline[at + 2]]);
  const grips = (movable ? cutGrips(cut) : []).map((grip, i) => {
    // A slice is moved by its middle, and gets thicker by its side.
    const side = cut.kind === 'slice' && i === 1;
    const ends = [vec3Scale(grip.along, -REACH), vec3Scale(grip.along, REACH)];
    const handle = node.add(Object.assign(new SceneNode(), { mesh: BLOCK, lines: Float32Array.from(ends.flat()), color: side ? SIDE_COLOR : COLOR, inFront: true }));
    return { handle, grip, side };
  });
  return {
    node,
    points: [corner(0), corner(3)],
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
