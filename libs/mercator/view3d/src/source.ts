import type { CutPlane } from './cut';
import { type Look, type PicturePart, depthOf } from './look';
import { type Bounds3, type Mat4, type Rgba, type Vec3, boundsCenter, mat4Identity, mat4Multiply, vec3Add, vec3Normalize, vec3Scale } from './math';
import type { MeshData } from './mesh';
import type { PointBlock, PointMoves } from './points';
import { keptRay, rayOnMesh } from './ray';
import { type PixelAlong, rayOnPoints } from './ray-points';
import { type SceneNode, type SurfacePoint, boundsIn, coordsBounds } from './scene';

// What a scene is asked for a picture (docs/mercator_3d_views_PRD.md D4, D5). A board answers with all of it; a point cloud or a
// large drawing with what the look sees, as fine as the picture shows. The renderer and its callers don't know the difference.

export interface SceneAsk {
  readonly look: Look;
  /** The whole picture, in pixels. The detail follows from it, also when only a part is drawn. */
  readonly width: number;
  readonly height: number;
  /** The part that is drawn now; the whole picture when left out. */
  readonly part?: PicturePart;
  readonly cut: readonly CutPlane[];
  /** The most points to give. */
  readonly points: number;
  /** How far apart, in pixels, the points may stand before finer ones are wanted. */
  readonly spacing: number;
}

/** Something to draw: small numbers, and the place in the scene they are counted from. */
export interface ScenePart {
  readonly place: Mat4;
  /** In the scene. */
  readonly bounds: Bounds3;
  readonly color: Rgba;
  readonly mesh?: MeshData;
  /** Line segments, x, y, z of both ends one after the other. */
  readonly lines?: Float32Array;
  /** Red, green, blue for each end of `lines`, 0..255; `color` is multiplied with it. */
  readonly lineColors?: Uint8Array;
  readonly flat?: FlatFaces;
  readonly points?: PointBlock;
  /** How its points are moved, slot by slot (`PointBlock.slots`). None: where they were read. */
  readonly moves?: PointMoves;
  /** It takes the colour of its height when the picture shows heights in colour (`Picture.heights`). */
  readonly byHeight?: boolean;
  /** It stays whole when the scene is cut. */
  readonly uncut?: boolean;
  /** It is seen through everything that stands before it. */
  readonly inFront?: boolean;
}

/** Faces in their own colour, without light on them, and just behind the lines that lie on them: a letter, a hatch, a drawing on the ground. */
export interface FlatFaces {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  /** Red, green, blue a corner, 0..255; the part's `color` is multiplied with it. */
  readonly colors: Uint8Array;
}

export interface SceneAnswer {
  readonly parts: readonly ScenePart[];
  /** Nothing that this ask wants is still being read. */
  readonly complete: boolean;
  /** The ask's budget left something out, so a finer picture exists. */
  readonly trimmed: boolean;
}

export interface SceneSource {
  /** Round everything it holds, read or not, in the scene; null when it holds nothing. */
  bounds(): Bounds3 | null;
  /**
   * Round nearly everything it holds, without what stands far from the rest: what a window shows at first, and what a cut goes through the middle of.
   * The same as `bounds` where it is left out.
   */
  main?(): Bounds3 | null;
  /** What there is to draw now. It never waits: what is still missing is started on, and `arrived` tells when it is there. */
  ask(ask: SceneAsk): SceneAnswer;
  /** Settles when the same ask would be answered completely; rejects when something can't be read, or on the signal. */
  load(ask: SceneAsk, signal?: AbortSignal): Promise<void>;
  /** Calls back whenever there is more to draw; gives back how to stop that. */
  arrived(listener: () => void): () => void;
}

/** A tree of nodes as a source: it is all there, always. */
export class NodeSource implements SceneSource {
  constructor(readonly root: SceneNode) {}

  bounds(): Bounds3 | null {
    return this.root.worldBounds();
  }

  ask(): SceneAnswer {
    const parts: ScenePart[] = [];
    const walk = (node: SceneNode, above: Mat4, whole: boolean): void => {
      if (!node.visible) return;
      const uncut = whole || node.uncut;
      const place = mat4Multiply(above, node.matrix);
      const { color, mesh, lines, inFront } = node;
      const meshBounds = mesh && boundsIn(mesh.positions, place);
      if (mesh && meshBounds) parts.push({ place, bounds: meshBounds, color, mesh, uncut, inFront });
      const lineBounds = lines && boundsIn(lines, place);
      if (lines && lineBounds) parts.push({ place, bounds: lineBounds, color, lines, uncut, inFront });
      for (const child of node.children) walk(child, place, uncut);
    };
    walk(this.root, this.root.parent ? this.root.parent.worldMatrix() : mat4Identity(), false);
    return { parts, complete: true, trimmed: false };
  }

  async load(): Promise<void> {
    // Nothing to wait for.
  }

  arrived(): () => void {
    return () => undefined;
  }
}

/** The nearest place where a ray meets what a source gave: its bodies, its flat faces, and its points when is said what a pixel covers. Not its lines. */
export function rayOnParts(parts: readonly ScenePart[], origin: Vec3, direction: Vec3, cut: readonly CutPlane[], pixel?: PixelAlong): SurfacePoint | null {
  const dir = vec3Normalize(direction);
  const [all, left] = [keptRay([], origin, dir), keptRay(cut, origin, dir)];
  let best: SurfacePoint | null = null;
  for (const { mesh, flat, place, uncut } of parts) {
    const kept = uncut ? all : left;
    if (kept === null) continue;
    for (const faces of [mesh, flat]) {
      if (!faces) continue;
      const hit = rayOnMesh(faces, faces === mesh ? mesh : null, place, coordsBounds(faces.positions), origin, dir, kept);
      if (hit && (!best || hit.distance < best.distance)) best = { ...hit, point: vec3Add(origin, vec3Scale(dir, hit.distance)) };
    }
  }
  const clouds = parts.flatMap(({ points, ...part }) => (points ? [{ ...part, points }] : []));
  const point = pixel === undefined || clouds.length === 0 ? null : rayOnPoints(clouds, origin, dir, cut, pixel);
  return point !== null && (best === null || point.distance < best.distance) ? point : best;
}

/** The order to draw in: what is solid as it comes, then what shines through, from far to near, and then what is seen through all of that. */
export function drawingOrder(parts: readonly ScenePart[], look: Look): { solid: ScenePart[]; clear: ScenePart[]; front: ScenePart[] } {
  const solid: ScenePart[] = [];
  const front: ScenePart[] = [];
  const clear: { part: ScenePart; depth: number }[] = [];
  for (const part of parts) {
    if (part.inFront) front.push(part);
    else if (part.color[3] >= 1) solid.push(part);
    else clear.push({ part, depth: depthOf(look, boundsCenter(part.bounds)) });
  }
  clear.sort((a, b) => b.depth - a.depth);
  return { solid, clear: clear.map(({ part }) => part), front };
}
