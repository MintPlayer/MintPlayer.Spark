import {
  type Bounds3,
  type Mat4,
  type Rgba,
  type Vec3,
  mat4Identity,
  mat4Multiply,
  transformPoint,
  unionBounds,
  vec3Add,
  vec3Normalize,
  vec3Scale,
} from './math';
import type { CutPlane } from './cut';
import { type MeshData, meshBounds } from './mesh';
import { keptRay, rayOnMesh } from './ray';

// The scene graph: nodes with a matrix, an optional mesh and optional line segments, a colour and children
// (docs/mercator_pcb_PRD.md §5.10 T1), and the raycast through it. How it is drawn beside other things is in source.ts.

export class SceneNode {
  name = '';
  /** The node's place in its parent, column-major. */
  matrix: Mat4 = mat4Identity();
  mesh: MeshData | null = null;
  /** Line segments, x, y, z of both ends one after the other. */
  lines: Float32Array | null = null;
  color: Rgba = [1, 1, 1, 1];
  visible = true;
  /** It and what is under it stay whole when the scene is cut: a handle, an outline. */
  uncut = false;
  /** It is seen through everything that stands before it: something to take hold of. */
  inFront = false;
  /** A press goes through it, to what is behind it: a sign that is only to be seen. */
  pressedThrough = false;
  /** Its meshes are thin sheets, such as copper: they have no inside, and that is as it should be. */
  sheet = false;
  /** Free text for the owner of the scene, to find a node again (the viewer ignores it). */
  tag = '';
  readonly children: SceneNode[] = [];
  parent: SceneNode | null = null;

  add(child: SceneNode): SceneNode {
    if (child.parent) child.parent.remove(child);
    child.parent = this;
    this.children.push(child);
    return child;
  }

  remove(child: SceneNode): void {
    const i = this.children.indexOf(child);
    if (i < 0) return;
    this.children.splice(i, 1);
    child.parent = null;
  }

  /** The node's matrix times all its ancestors'. */
  worldMatrix(): Mat4 {
    let m = this.matrix;
    for (let p = this.parent; p; p = p.parent) m = mat4Multiply(p.matrix, m);
    return m;
  }

  /** The box round everything visible in this node and below it, in world space; null when there is nothing to show. */
  worldBounds(): Bounds3 | null {
    const parent = this.parent ? this.parent.worldMatrix() : mat4Identity();
    return subtreeBounds(this, mat4Multiply(parent, this.matrix));
  }
}

function subtreeBounds(node: SceneNode, world: Mat4): Bounds3 | null {
  if (!node.visible) return null;
  let b: Bounds3 | null = null;
  if (node.mesh) b = unionBounds(b, transformedBounds(node.mesh.positions, world));
  if (node.lines) b = unionBounds(b, transformedBounds(node.lines, world));
  for (const c of node.children) b = unionBounds(b, subtreeBounds(c, mat4Multiply(world, c.matrix)));
  return b;
}

function transformedBounds(coords: Float32Array, m: Mat4): Bounds3 | null {
  if (coords.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i + 2 < coords.length; i += 3) {
    const p = transformPoint(m, [coords[i], coords[i + 1], coords[i + 2]]);
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
    if (p[2] < z0) z0 = p[2];
    if (p[2] > z1) z1 = p[2];
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] };
}

/** A place on what is seen. */
export interface SurfacePoint {
  readonly point: Vec3;
  /** Which way the surface looks there: of length 1, towards the eye. */
  readonly normal: Vec3;
  /** The points round it say which way: there is no face that knows. */
  readonly guessed?: boolean;
  readonly distance: number;
}

export interface RayHit extends SurfacePoint {
  readonly node: SceneNode;
}

/** The nearest triangle of a visible mesh the ray crosses, on the CPU, or the face where a cut opens a body; each node's box is tried before its triangles. */
export function raycast(root: SceneNode, origin: Vec3, direction: Vec3, cut: readonly CutPlane[] = []): RayHit | null {
  const dir = vec3Normalize(direction);
  if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) return null;
  const [all, left] = [keptRay([], origin, dir), keptRay(cut, origin, dir)];
  let best: RayHit | null = null;
  const walk = (node: SceneNode, world: Mat4, whole: boolean): void => {
    if (!node.visible) return;
    const uncut = whole || node.uncut;
    const kept = uncut ? all : left;
    if (kept !== null && !node.pressedThrough && node.mesh && node.mesh.indices.length >= 3) {
      const hit = rayOnMesh(node.mesh, node.mesh, world, coordsBounds(node.mesh.positions), origin, dir, kept);
      if (hit && (!best || hit.distance < best.distance)) best = { ...hit, point: vec3Add(origin, vec3Scale(dir, hit.distance)), node };
    }
    for (const c of node.children) walk(c, mat4Multiply(world, c.matrix), uncut);
  };
  walk(root, mat4Multiply(root.parent ? root.parent.worldMatrix() : mat4Identity(), root.matrix), false);
  return best;
}

const boundsCache = new WeakMap<Float32Array, Bounds3 | null>();

/** The box of a coordinate array, remembered per array (a mesh is replaced, not edited, when it changes). */
export function coordsBounds(coords: Float32Array): Bounds3 | null {
  if (!boundsCache.has(coords)) {
    boundsCache.set(coords, meshBounds({ positions: coords, normals: coords, indices: new Uint32Array(0) }));
  }
  return boundsCache.get(coords) ?? null;
}

/** Forgets the remembered box of an array that was edited in place. */
export function forgetBounds(coords: Float32Array): void {
  boundsCache.delete(coords);
}

/** The box round coordinates, through the matrix: cheap, and exact unless the node is turned. */
export function boundsIn(coords: Float32Array, m: Mat4): Bounds3 | null {
  const lb = coordsBounds(coords);
  return lb && boundsThrough(lb, m);
}

/** The box round the eight corners of a box, through the matrix. */
export function boundsThrough({ min, max }: Bounds3, m: Mat4): Bounds3 {
  let b: Bounds3 | null = null;
  for (let i = 0; i < 8; i++) {
    const p = transformPoint(m, [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
    b = unionBounds(b, { min: p, max: p });
  }
  return b!;
}

