import earcut from 'earcut';
import {
  type Bounds3,
  type Mat4,
  type Vec3,
  mat4Determinant3,
  mat4Invert,
  transformPoint,
} from './math';

// Meshes and the builders that make them (docs/mercator_pcb_PRD.md §5.10 T1). A mesh is plain typed arrays: positions and normals
// (3 floats a vertex), triangle indices, and optionally an rgba colour per vertex. Triangles wind counter-clockwise seen from
// outside, and every builder gives each face its own normals, so edges stay crisp.

export interface MeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly colors?: Float32Array;
}

/** A polygon with holes: the outer ring first, then its holes; x, y pairs in mm; any winding. */
export type Loops = readonly (readonly number[])[];

const EMPTY: MeshData = {
  positions: new Float32Array(0),
  normals: new Float32Array(0),
  indices: new Uint32Array(0),
};

/** Collects vertices and triangles, then freezes them into a MeshData. */
export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly idx: number[] = [];

  get count(): number {
    return this.pos.length / 3;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    return this.pos.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  build(): MeshData {
    return {
      positions: Float32Array.from(this.pos),
      normals: Float32Array.from(this.nor),
      indices: Uint32Array.from(this.idx),
    };
  }
}

/** A ring without its repeated closing point, or null when fewer than 3 distinct points are left. */
function cleanRing(ring: readonly number[]): number[] | null {
  const pts: number[] = [];
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const x = ring[i];
    const y = ring[i + 1];
    const n = pts.length;
    if (n >= 2 && pts[n - 2] === x && pts[n - 1] === y) continue;
    pts.push(x, y);
  }
  const n = pts.length;
  if (n >= 4 && pts[0] === pts[n - 2] && pts[1] === pts[n - 1]) pts.length = n - 2;
  return pts.length >= 6 ? pts : null;
}

function signedArea(pts: readonly number[]): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
  }
  return a / 2;
}

function reversed(pts: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = pts.length / 2 - 1; i >= 0; i--) out.push(pts[i * 2], pts[i * 2 + 1]);
  return out;
}

/** The rings cleaned and wound: the outer counter-clockwise, the holes clockwise. Null when the outer ring is unusable. */
function normaliseLoops(loops: Loops): number[][] | null {
  if (loops.length === 0) return null;
  const outer = cleanRing(loops[0]);
  if (!outer || signedArea(outer) === 0) return null;
  const rings = [signedArea(outer) > 0 ? outer : reversed(outer)];
  for (let i = 1; i < loops.length; i++) {
    const hole = cleanRing(loops[i]);
    if (!hole || signedArea(hole) === 0) continue;
    rings.push(signedArea(hole) < 0 ? hole : reversed(hole));
  }
  return rings;
}

/** The triangles (vertex indices into the concatenated rings) that fill the polygon; every one counter-clockwise from +z. */
function triangulate(rings: readonly number[][]): { coords: number[]; tris: number[] } {
  const coords: number[] = [];
  const holes: number[] = [];
  for (let r = 0; r < rings.length; r++) {
    if (r > 0) holes.push(coords.length / 2);
    for (const v of rings[r]) coords.push(v);
  }
  const tris = earcut(coords, holes.length > 0 ? holes : null, 2);
  // earcut's output winding is not promised; make each triangle counter-clockwise ourselves.
  for (let i = 0; i + 2 < tris.length; i += 3) {
    const a = tris[i];
    const b = tris[i + 1];
    const c = tris[i + 2];
    const cross =
      (coords[b * 2] - coords[a * 2]) * (coords[c * 2 + 1] - coords[a * 2 + 1]) -
      (coords[b * 2 + 1] - coords[a * 2 + 1]) * (coords[c * 2] - coords[a * 2]);
    if (cross < 0) {
      tris[i + 1] = c;
      tris[i + 2] = b;
    }
  }
  return { coords, tris };
}

/** A face at one z: facing +z (counter-clockwise from above) when `up`, else -z. */
function addCap(b: MeshBuilder, coords: readonly number[], tris: readonly number[], z: number, up: boolean): void {
  const base = b.count;
  const nz = up ? 1 : -1;
  for (let i = 0; i < coords.length; i += 2) b.vertex(coords[i], coords[i + 1], z, 0, 0, nz);
  for (let i = 0; i + 2 < tris.length; i += 3) {
    if (up) b.triangle(base + tris[i], base + tris[i + 1], base + tris[i + 2]);
    else b.triangle(base + tris[i], base + tris[i + 2], base + tris[i + 1]);
  }
}

/** A polygon with holes, closed: caps at z0 and z1 and a wall along every ring, all facing out of the solid. */
export function extrudePolygon(loops: Loops, z0: number, z1: number): MeshData {
  const rings = normaliseLoops(loops);
  if (!rings) return EMPTY;
  const lo = Math.min(z0, z1);
  const hi = Math.max(z0, z1);
  const { coords, tris } = triangulate(rings);
  const b = new MeshBuilder();
  addCap(b, coords, tris, hi, true);
  addCap(b, coords, tris, lo, false);
  if (hi > lo) {
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[i * 2];
        const ay = ring[i * 2 + 1];
        const bx = ring[j * 2];
        const by = ring[j * 2 + 1];
        const dx = bx - ax;
        const dy = by - ay;
        const len = Math.hypot(dx, dy);
        if (len === 0) continue;
        // The outer ring runs counter-clockwise and the holes clockwise, so "right of the direction of travel" is outwards for both.
        const nx = dy / len;
        const ny = -dx / len;
        const v0 = b.vertex(ax, ay, lo, nx, ny, 0);
        const v1 = b.vertex(bx, by, lo, nx, ny, 0);
        const v2 = b.vertex(bx, by, hi, nx, ny, 0);
        const v3 = b.vertex(ax, ay, hi, nx, ny, 0);
        b.triangle(v0, v1, v2);
        b.triangle(v0, v2, v3);
      }
    }
  }
  return b.build();
}

/** One face of the polygon at z, facing +z when `up`, else -z. */
export function flatPolygon(loops: Loops, z: number, up: boolean): MeshData {
  const rings = normaliseLoops(loops);
  if (!rings) return EMPTY;
  const { coords, tris } = triangulate(rings);
  const b = new MeshBuilder();
  addCap(b, coords, tris, z, up);
  return b.build();
}

/** A cylinder (inner 0) or a barrel (inner > 0): walls, and rings or discs on both ends. */
export function tube(
  x: number,
  y: number,
  outer: number,
  inner: number,
  z0: number,
  z1: number,
  segments = 24,
): MeshData {
  const n = Math.max(3, Math.floor(segments));
  const lo = Math.min(z0, z1);
  const hi = Math.max(z0, z1);
  const hollow = inner > 0 && inner < outer;
  const b = new MeshBuilder();
  const cos = (i: number): number => Math.cos((i / n) * Math.PI * 2);
  const sin = (i: number): number => Math.sin((i / n) * Math.PI * 2);

  // A wall: one vertex pair per segment, with radial normals (smooth round the barrel), turned inwards for the inner wall.
  const wall = (r: number, flip: boolean): void => {
    const base = b.count;
    const s = flip ? -1 : 1;
    for (let i = 0; i < n; i++) {
      b.vertex(x + r * cos(i), y + r * sin(i), lo, s * cos(i), s * sin(i), 0);
      b.vertex(x + r * cos(i), y + r * sin(i), hi, s * cos(i), s * sin(i), 0);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a0 = base + i * 2;
      const a1 = a0 + 1;
      const b0 = base + j * 2;
      const b1 = b0 + 1;
      if (!flip) {
        b.triangle(a0, b0, b1);
        b.triangle(a0, b1, a1);
      } else {
        b.triangle(a0, b1, b0);
        b.triangle(a0, a1, b1);
      }
    }
  };
  wall(outer, false);
  if (hollow) wall(inner, true);

  const cap = (z: number, up: boolean): void => {
    const nz = up ? 1 : -1;
    const base = b.count;
    if (hollow) {
      for (let i = 0; i < n; i++) {
        b.vertex(x + outer * cos(i), y + outer * sin(i), z, 0, 0, nz);
        b.vertex(x + inner * cos(i), y + inner * sin(i), z, 0, 0, nz);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const o0 = base + i * 2;
        const i0 = o0 + 1;
        const o1 = base + j * 2;
        const i1 = o1 + 1;
        if (up) {
          b.triangle(o0, o1, i1);
          b.triangle(o0, i1, i0);
        } else {
          b.triangle(o0, i1, o1);
          b.triangle(o0, i0, i1);
        }
      }
    } else {
      const c = b.vertex(x, y, z, 0, 0, nz);
      for (let i = 0; i < n; i++) b.vertex(x + outer * cos(i), y + outer * sin(i), z, 0, 0, nz);
      for (let i = 0; i < n; i++) {
        const p = c + 1 + i;
        const q = c + 1 + ((i + 1) % n);
        if (up) b.triangle(c, p, q);
        else b.triangle(c, q, p);
      }
    }
  };
  cap(hi, true);
  cap(lo, false);
  return b.build();
}

/** A stroke of the given width between two points, with round ends, as one counter-clockwise ring of x, y pairs. */
export function strokeOutline(x0: number, y0: number, x1: number, y1: number, width: number, segments = 16): number[] {
  const r = width / 2;
  const n = Math.max(2, Math.floor(segments));
  const out: number[] = [];
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (Math.hypot(dx, dy) === 0) {
    // A dot: a whole circle.
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2;
      out.push(x0 + r * Math.cos(a), y0 + r * Math.sin(a));
    }
    return out;
  }
  const dir = Math.atan2(dy, dx);
  // The far end's half circle from the right of travel round to the left, then the near end's back again.
  for (let i = 0; i <= n; i++) {
    const a = dir - Math.PI / 2 + (i / n) * Math.PI;
    out.push(x1 + r * Math.cos(a), y1 + r * Math.sin(a));
  }
  for (let i = 0; i <= n; i++) {
    const a = dir + Math.PI / 2 + (i / n) * Math.PI;
    out.push(x0 + r * Math.cos(a), y0 + r * Math.sin(a));
  }
  return out;
}

export function box(min: Vec3, max: Vec3): MeshData {
  const b = new MeshBuilder();
  const [x0, y0, z0] = [Math.min(min[0], max[0]), Math.min(min[1], max[1]), Math.min(min[2], max[2])];
  const [x1, y1, z1] = [Math.max(min[0], max[0]), Math.max(min[1], max[1]), Math.max(min[2], max[2])];
  // Each face: its normal, then four corners counter-clockwise seen from outside.
  const faces: [Vec3, Vec3[]][] = [
    [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
    [[-1, 0, 0], [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]]],
    [[0, 1, 0], [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]]],
    [[0, -1, 0], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]],
    [[0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]],
    [[0, 0, -1], [[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]]],
  ];
  for (const [n, corners] of faces) {
    const v = corners.map((c) => b.vertex(c[0], c[1], c[2], n[0], n[1], n[2]));
    b.triangle(v[0], v[1], v[2]);
    b.triangle(v[0], v[2], v[3]);
  }
  return b.build();
}

export function mergeMeshes(meshes: readonly MeshData[]): MeshData {
  let vertices = 0;
  let indices = 0;
  let anyColors = false;
  for (const m of meshes) {
    vertices += m.positions.length / 3;
    indices += m.indices.length;
    if (m.colors) anyColors = true;
  }
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const idx = new Uint32Array(indices);
  const colors = anyColors ? new Float32Array(vertices * 4).fill(1) : undefined;
  let v = 0;
  let i = 0;
  for (const m of meshes) {
    positions.set(m.positions, v * 3);
    normals.set(m.normals, v * 3);
    if (colors && m.colors) colors.set(m.colors, v * 4);
    for (let k = 0; k < m.indices.length; k++) idx[i + k] = m.indices[k] + v;
    v += m.positions.length / 3;
    i += m.indices.length;
  }
  return colors ? { positions, normals, indices: idx, colors } : { positions, normals, indices: idx };
}

/** The mesh through the matrix. Normals go by the inverse transpose; a mirroring matrix flips the winding so faces still face out. */
export function transformMesh(mesh: MeshData, matrix: Mat4): MeshData {
  const n = mesh.positions.length / 3;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  const inv = mat4Invert(matrix);
  for (let i = 0; i < n; i++) {
    const p = transformPoint(matrix, [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]]);
    positions[i * 3] = p[0];
    positions[i * 3 + 1] = p[1];
    positions[i * 3 + 2] = p[2];
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    // The inverse transpose's product with a column vector is the inverse's rows dotted with it: inv[col * 4 + row] read by column.
    let tx = nx;
    let ty = ny;
    let tz = nz;
    if (inv) {
      tx = inv[0] * nx + inv[1] * ny + inv[2] * nz;
      ty = inv[4] * nx + inv[5] * ny + inv[6] * nz;
      tz = inv[8] * nx + inv[9] * ny + inv[10] * nz;
    }
    const l = Math.hypot(tx, ty, tz) || 1;
    normals[i * 3] = tx / l;
    normals[i * 3 + 1] = ty / l;
    normals[i * 3 + 2] = tz / l;
  }
  const indices = Uint32Array.from(mesh.indices);
  if (mat4Determinant3(matrix) < 0) {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const t = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = t;
    }
  }
  return mesh.colors ? { positions, normals, indices, colors: mesh.colors } : { positions, normals, indices };
}

export function meshBounds(mesh: MeshData): Bounds3 | null {
  const p = mesh.positions;
  if (p.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < x0) x0 = p[i];
    if (p[i] > x1) x1 = p[i];
    if (p[i + 1] < y0) y0 = p[i + 1];
    if (p[i + 1] > y1) y1 = p[i + 1];
    if (p[i + 2] < z0) z0 = p[i + 2];
    if (p[i + 2] > z1) z1 = p[i + 2];
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1] };
}

/** Smooth normals from the triangles (each corner gets the area-weighted mean of the faces that share its vertex). */
export function computeNormals(positions: Float32Array, indices: ArrayLike<number>): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    // The cross product's length is twice the area, which is the weight we want.
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) {
      normals[o] += nx;
      normals[o + 1] += ny;
      normals[o + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (l > 0) {
      normals[i] /= l;
      normals[i + 1] /= l;
      normals[i + 2] /= l;
    } else {
      normals[i + 2] = 1;
    }
  }
  return normals;
}
