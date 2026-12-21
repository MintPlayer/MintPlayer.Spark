import type { MeshData } from './mesh';
import { meshVolume } from './prisms';
import type { Rgba } from './math';

// What a cutting plane meets in a mesh (docs/mercator_3d_views_PRD.md D19, D20). Each triangle it goes through gives one straight
// piece, and the pieces of a closed body all run the same way round it. That is enough to fill the cut face: how often the pieces go
// round a place says whether it is inside, also where two bodies lie in each other. They need not be joined to outlines for it, and
// not be divided in triangles either, which took ten times as long for a board with 600 holes (S7).

/** One body or one sheet of a mesh. */
export interface CutBody {
  /** Where each of its triangles starts in the mesh's indices. */
  readonly triangles: Uint32Array;
  /** It has an inside, so its cut face is filled. A sheet, or a body with a hole in it, gives a line. */
  readonly closed: boolean;
  /** Null for a mesh without colours of its own. */
  readonly color: Rgba | null;
}

/** What a plane cuts from a body, or from a sheet. */
export interface BodyCut {
  readonly closed: boolean;
  readonly color: Rgba | null;
  /** x, y, z of both ends of each piece. */
  readonly pieces: Float32Array;
}

const known = new WeakMap<MeshData, readonly CutBody[]>();
const inward = new WeakMap<MeshData, boolean>();

/**
 * A mesh taken apart: a drawing has all houses of a layer in one mesh, and a loose face beside them must not keep them from being
 * filled. Triangles belong together when they share a corner. Remembered per mesh, since a mesh is replaced and not edited.
 */
export function cutBodies(mesh: MeshData): readonly CutBody[] {
  let bodies = known.get(mesh);
  if (!bodies) known.set(mesh, (bodies = takenApart(mesh)));
  return bodies;
}

/** A mesh was edited in place, so what is remembered of it is wrong. */
export function forgetBodies(mesh: MeshData): void {
  known.delete(mesh);
  inward.delete(mesh);
}

/** Its triangles wind the wrong way round, as some models from elsewhere do. A hollow inside its bodies doesn't make it so. */
export function isInsideOut(mesh: MeshData): boolean {
  let answer = inward.get(mesh);
  if (answer === undefined) inward.set(mesh, (answer = meshVolume(mesh) < 0));
  return answer;
}

/** What a plane cuts from each body and sheet that it goes through. */
export function cutMesh(mesh: MeshData, plane: ArrayLike<number>): BodyCut[] {
  return cutBodies(mesh).flatMap(({ triangles, closed, color }) => {
    const pieces = cutPieces(mesh, triangles, plane);
    return pieces.length === 0 ? [] : [{ closed, color, pieces }];
  });
}

/** Whether every part of the mesh has an inside. */
export function isClosedMesh(mesh: MeshData): boolean {
  const bodies = cutBodies(mesh);
  return bodies.length > 0 && bodies.every(({ closed }) => closed);
}

function takenApart(mesh: MeshData): CutBody[] {
  const { indices, colors } = mesh;
  const corner = sameCorners(mesh.positions);
  const root = Int32Array.from(corner.keys());
  const find = (c: number): number => {
    while (root[c] !== c) c = root[c] = root[root[c]];
    return c;
  };
  const edges = new EdgeTable(indices.length);
  const end = indices.length - (indices.length % 3);
  for (let t = 0; t < end; t += 3) {
    const [a, b, c] = [corner[indices[t]], corner[indices[t + 1]], corner[indices[t + 2]]];
    root[find(b)] = find(a);
    root[find(c)] = find(a);
    // Two corners in one place: it covers nothing, and its other two sides cancel each other out.
    edges.pass(a, b);
    edges.pass(b, c);
    edges.pass(c, a);
  }
  const open = new Set<number>();
  edges.unbalanced((c) => open.add(find(c)));

  const of = (t: number): number => find(corner[indices[t]]);
  const colorOf = colors ? largestColors(mesh, end, of) : null;
  const bodies = new Map<number, number[]>();
  for (let t = 0; t < end; t += 3) {
    const body = of(t);
    const have = bodies.get(body);
    if (have) have.push(t);
    else bodies.set(body, [t]);
  }
  return [...bodies].map(([body, triangles]) => {
    const at = colorOf ? indices[colorOf.get(body)!.triangle] * 4 : 0;
    return { triangles: Uint32Array.from(triangles), closed: !open.has(body), color: colors ? [colors[at], colors[at + 1], colors[at + 2], colors[at + 3]] : null };
  });
}

/** For each body the colour that covers most of it, in steps of a fifteenth, and a triangle that has it. */
function largestColors({ positions: p, indices, colors }: MeshData, end: number, of: (t: number) => number): Map<number, { triangle: number; area: number }> {
  const areas = new Map<number, { body: number; triangle: number; area: number }>();
  for (let t = 0; t < end; t += 3) {
    let shade = 0;
    for (let k = 0; k < 4; k++) shade = shade * 16 + Math.round(Math.min(1, Math.max(0, colors![indices[t] * 4 + k])) * 15);
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const body = of(t);
    const key = body * 65536 + shade;
    const have = areas.get(key);
    if (have) have.area += area;
    else areas.set(key, { body, triangle: t, area });
  }
  const largest = new Map<number, { triangle: number; area: number }>();
  for (const one of areas.values()) if (one.area > (largest.get(one.body)?.area ?? -1)) largest.set(one.body, one);
  return largest;
}

/**
 * The pieces in which a plane goes through these triangles: x, y, z of both ends, in the mesh's own numbers. The plane is as
 * `planesIn` gives it. The pieces of a closed body fit end to start.
 */
export function cutPieces({ positions: p, indices }: MeshData, triangles: Uint32Array, plane: ArrayLike<number>): Float32Array {
  const [nx, ny, nz, d] = [plane[0], plane[1], plane[2], plane[3]];
  let at = 0;
  /** Where the plane crosses the edge between a corner that stays and one that goes. Asked the same way for both triangles there. */
  const cross = (stays: number, s: number, goes: number, g: number): void => {
    const part = s / (s - g);
    scratch[at++] = p[stays] + (p[goes] - p[stays]) * part;
    scratch[at++] = p[stays + 1] + (p[goes + 1] - p[stays + 1]) * part;
    scratch[at++] = p[stays + 2] + (p[goes + 2] - p[stays + 2]) * part;
  };
  // Written out, without small arrays: a plane that is dragged asks this for every triangle in every picture.
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    const a = indices[t] * 3;
    const b = indices[t + 1] * 3;
    const c = indices[t + 2] * 3;
    const da = p[a] * nx + p[a + 1] * ny + p[a + 2] * nz + d;
    const db = p[b] * nx + p[b + 1] * ny + p[b + 2] * nz + d;
    const dc = p[c] * nx + p[c + 1] * ny + p[c + 2] * nz + d;
    const ga = da > 0;
    const gb = db > 0;
    const gc = dc > 0;
    if (ga === gb && gb === gc) continue;
    if (at + 6 > scratch.length) scratch = grown(scratch);
    // It runs from the side that goes up through the plane to the side that comes down.
    if (gb === gc) {
      if (ga) cross(c, dc, a, da), cross(b, db, a, da);
      else cross(a, da, b, db), cross(a, da, c, dc);
    } else if (ga === gc) {
      if (gb) cross(a, da, b, db), cross(c, dc, b, db);
      else cross(b, db, c, dc), cross(b, db, a, da);
    } else {
      if (gc) cross(b, db, c, dc), cross(a, da, c, dc);
      else cross(c, dc, a, da), cross(c, dc, b, db);
    }
  }
  return at === 0 ? NOTHING : scratch.slice(0, at);
}

const NOTHING = new Float32Array(0);
/** Kept between cuts, so that a plane that is dragged doesn't make it anew each time. */
let scratch = new Float32Array(6 * 1024);

function grown(have: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  const more = new Float32Array(have.length * 2);
  more.set(have);
  return more;
}

/** Gives every corner the first one at the same place: a mesh for a screen has each corner once per face. */
function sameCorners(positions: Float32Array): Int32Array {
  const corners = Math.floor(positions.length / 3);
  const same = new Int32Array(corners);
  // -0 is the same place as 0, but has other bits.
  const clean = positions.map((v) => v + 0);
  const bits = new Int32Array(clean.buffer);
  const mask = tableSize(corners) - 1;
  const table = new Int32Array(mask + 1);
  for (let i = 0; i < corners; i++) {
    let slot = hash(bits[i * 3], bits[i * 3 + 1], bits[i * 3 + 2]) & mask;
    for (; table[slot] !== 0; slot = (slot + 1) & mask) {
      const j = table[slot] - 1;
      if (bits[j * 3] === bits[i * 3] && bits[j * 3 + 1] === bits[i * 3 + 1] && bits[j * 3 + 2] === bits[i * 3 + 2]) break;
    }
    if (table[slot] === 0) table[slot] = i + 1;
    same[i] = table[slot] - 1;
  }
  return same;
}

/** For each edge how much oftener it is passed one way than the other: 0 all round a body that has an inside. */
class EdgeTable {
  private readonly mask: number;
  private readonly low: Int32Array;
  private readonly high: Int32Array;
  private readonly balance: Int32Array;

  constructor(most: number) {
    const size = tableSize(most);
    this.mask = size - 1;
    this.low = new Int32Array(size).fill(-1);
    this.high = new Int32Array(size);
    this.balance = new Int32Array(size);
  }

  pass(from: number, to: number): void {
    if (from === to) return;
    const [low, high] = from < to ? [from, to] : [to, from];
    let slot = hash(low, high, 0) & this.mask;
    while (this.low[slot] >= 0 && (this.low[slot] !== low || this.high[slot] !== high)) slot = (slot + 1) & this.mask;
    this.low[slot] = low;
    this.high[slot] = high;
    this.balance[slot] += from === low ? 1 : -1;
  }

  unbalanced(tell: (corner: number) => void): void {
    for (let slot = 0; slot <= this.mask; slot++) if (this.balance[slot] !== 0) tell(this.low[slot]);
  }
}

function tableSize(entries: number): number {
  let size = 16;
  while (size < entries * 2) size *= 2;
  return size;
}

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return h ^ (h >>> 13);
}
