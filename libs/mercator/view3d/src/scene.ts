import {
  type Bounds3,
  type Mat4,
  type Rgba,
  type Vec3,
  mat4Identity,
  mat4Invert,
  mat4Multiply,
  transformDirection,
  transformPoint,
  unionBounds,
  vec3Normalize,
} from './math';
import { type MeshData, meshBounds } from './mesh';

// The scene graph: nodes with a matrix, an optional mesh and optional line segments, a colour and children
// (docs/mercator_pcb_PRD.md §5.10 T1). Also the pure parts of drawing it: which nodes draw and in which order, and the CPU raycast.

export class SceneNode {
  name = '';
  /** The node's place in its parent, column-major. */
  matrix: Mat4 = mat4Identity();
  mesh: MeshData | null = null;
  /** Line segments, x, y, z of both ends one after the other. */
  lines: Float32Array | null = null;
  color: Rgba = [1, 1, 1, 1];
  visible = true;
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

/** One node to draw, with its world matrix and the centre of its bounds (for sorting). */
export interface Drawable {
  readonly node: SceneNode;
  readonly world: Mat4;
  readonly center: Vec3;
}

export interface DrawPlan {
  /** The box round everything drawn (a little loose for turned nodes: it comes from their local boxes' corners). */
  readonly bounds: Bounds3 | null;
  readonly opaque: Drawable[];
  /** Back to front from the eye. */
  readonly transparent: Drawable[];
}

/** Walks the visible nodes that have something to draw: opaque ones in scene order, transparent ones sorted far to near. */
export function planDraw(root: SceneNode, eye: Vec3): DrawPlan {
  const opaque: Drawable[] = [];
  const transparent: Drawable[] = [];
  let all: Bounds3 | null = null;
  const walk = (node: SceneNode, world: Mat4): void => {
    if (!node.visible) return;
    if (node.mesh || node.lines) {
      let b: Bounds3 | null = null;
      if (node.mesh) b = unionBounds(b, cornerBounds(node.mesh.positions, world));
      if (node.lines) b = unionBounds(b, cornerBounds(node.lines, world));
      if (b) {
        all = unionBounds(all, b);
        const center: Vec3 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
        (node.color[3] < 1 ? transparent : opaque).push({ node, world, center });
      }
    }
    for (const c of node.children) walk(c, mat4Multiply(world, c.matrix));
  };
  walk(root, mat4Multiply(root.parent ? root.parent.worldMatrix() : mat4Identity(), root.matrix));
  const dist = (d: Drawable): number =>
    (d.center[0] - eye[0]) ** 2 + (d.center[1] - eye[1]) ** 2 + (d.center[2] - eye[2]) ** 2;
  transparent.sort((a, b) => dist(b) - dist(a));
  return { bounds: all, opaque, transparent };
}

export interface RayHit {
  point: Vec3;
  node: SceneNode;
  distance: number;
}

/** The nearest triangle of a visible mesh the ray crosses, on the CPU; each node's box is tried before its triangles. */
export function raycast(root: SceneNode, origin: Vec3, direction: Vec3): RayHit | null {
  const dir = vec3Normalize(direction);
  if (dir[0] === 0 && dir[1] === 0 && dir[2] === 0) return null;
  let best: RayHit | null = null;
  const walk = (node: SceneNode, world: Mat4): void => {
    if (!node.visible) return;
    if (node.mesh && node.mesh.indices.length >= 3) {
      const inv = mat4Invert(world);
      if (inv) {
        // Work in the node's own space, where the mesh's box is axis-aligned.
        const o = transformPoint(inv, origin);
        const d = transformDirection(inv, dir);
        const box = localBounds(node.mesh);
        if (box && rayHitsBox(o, d, box)) {
          const t = nearestTriangle(node.mesh, o, d);
          if (t !== null) {
            const local: Vec3 = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
            const point = transformPoint(world, local);
            const distance = Math.hypot(point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]);
            if (!best || distance < best.distance) best = { point, node, distance };
          }
        }
      }
    }
    for (const c of node.children) walk(c, mat4Multiply(world, c.matrix));
  };
  walk(root, mat4Multiply(root.parent ? root.parent.worldMatrix() : mat4Identity(), root.matrix));
  return best;
}

const boundsCache = new WeakMap<Float32Array, Bounds3 | null>();

/** The box of a coordinate array, remembered per array (a mesh is replaced, not edited, when it changes). */
function coordsBounds(coords: Float32Array): Bounds3 | null {
  if (!boundsCache.has(coords)) {
    boundsCache.set(coords, meshBounds({ positions: coords, normals: coords, indices: new Uint32Array(0) }));
  }
  return boundsCache.get(coords) ?? null;
}

/** Forgets the remembered box of an array that was edited in place. */
export function forgetBounds(coords: Float32Array): void {
  boundsCache.delete(coords);
}

function localBounds(mesh: MeshData): Bounds3 | null {
  return coordsBounds(mesh.positions);
}

/** The box round the eight corners of the local box, through the matrix: cheap, and exact unless the node is turned. */
function cornerBounds(coords: Float32Array, m: Mat4): Bounds3 | null {
  const lb = coordsBounds(coords);
  if (!lb) return null;
  let b: Bounds3 | null = null;
  for (let i = 0; i < 8; i++) {
    const p = transformPoint(m, [i & 1 ? lb.max[0] : lb.min[0], i & 2 ? lb.max[1] : lb.min[1], i & 4 ? lb.max[2] : lb.min[2]]);
    b = unionBounds(b, { min: p, max: p });
  }
  return b;
}

/** The slab test: does the ray (in front of its origin) cross the box. */
function rayHitsBox(o: Vec3, d: Vec3, box: Bounds3): boolean {
  let tMin = 0;
  let tMax = Infinity;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-15) {
      if (o[a] < box.min[a] || o[a] > box.max[a]) return false;
    } else {
      let t0 = (box.min[a] - o[a]) / d[a];
      let t1 = (box.max[a] - o[a]) / d[a];
      if (t0 > t1) [t0, t1] = [t1, t0];
      tMin = Math.max(tMin, t0);
      tMax = Math.min(tMax, t1);
      if (tMin > tMax) return false;
    }
  }
  return true;
}

/** Möller-Trumbore over every triangle, both faces; the smallest positive t, or null. */
function nearestTriangle(mesh: MeshData, o: Vec3, d: Vec3): number | null {
  const p = mesh.positions;
  const idx = mesh.indices;
  let best: number | null = null;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = idx[i] * 3;
    const b = idx[i + 1] * 3;
    const c = idx[i + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[c] - p[a], e2y = p[c + 1] - p[a + 1], e2z = p[c + 2] - p[a + 2];
    const px = d[1] * e2z - d[2] * e2y;
    const py = d[2] * e2x - d[0] * e2z;
    const pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-18) continue;
    const inv = 1 / det;
    const tx = o[0] - p[a], ty = o[1] - p[a + 1], tz = o[2] - p[a + 2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 1e-9 && (best === null || t < best)) best = t;
  }
  return best;
}
