// A body as the projector sees it (docs/mercator_3d_views_PRD.md D13): triangles, and which of them meet along which edge. A mesh
// for a screen has each corner once per face, so corners that lie together are first made one again.

export type Vec3 = readonly [number, number, number];

export interface Body {
  /** What it is called in the model; it stays the same when the model is built again. */
  readonly name: string;
  /** x, y, z a corner. */
  readonly positions: Float32Array | Float64Array;
  /** Three corners a triangle, counter-clockwise seen from outside. */
  readonly indices: Uint32Array;
  /** Where its numbers are counted from: a 4x4 matrix in 64-bit, column by column. At the origin when left out. */
  readonly place?: ArrayLike<number>;
}

/** No triangle, or more than two at an edge. */
export const NONE = -1;

export interface Topology {
  /** For each corner of the mesh the one that stands for all at that place. */
  readonly corner: Int32Array;
  readonly edges: number;
  /** Two corners an edge. */
  readonly ends: Int32Array;
  /** Two triangles an edge; the second is NONE where the surface ends, and where more than two meet. */
  readonly sides: Int32Array;
  /** 1 where the two triangles run the same way along the edge, so that one of them lies inside out. */
  readonly twisted: Uint8Array;
  /**
   * For each triangle the one whose direction it takes: itself, but for one whose corners lie in line the neighbour at its long
   * side. It has no direction of its own, and it would make sharp edges in the middle of a flat side.
   */
  readonly stands: Int32Array;
  /** Every edge has two triangles that agree: it has an inside, so what faces away can never be seen. */
  readonly closed: boolean;
  /** 1, or -1 when its triangles are wound the other way round. */
  readonly outward: 1 | -1;
}

const known = new WeakMap<object, { readonly indices: Uint32Array; readonly topology: Topology }>();

/** The body's topology, kept with its positions: thirty equal chips are looked at once. */
export function topologyOf({ positions, indices }: Pick<Body, 'positions' | 'indices'>): Topology {
  const have = known.get(positions);
  if (have?.indices === indices) return have.topology;
  const topology = makeTopology(positions, indices);
  known.set(positions, { indices, topology });
  return topology;
}

function makeTopology(positions: ArrayLike<number>, indices: Uint32Array): Topology {
  const corner = weld(positions);
  const triangles = Math.floor(indices.length / 3);
  const ends = new Int32Array(triangles * 6);
  const sides = new Int32Array(triangles * 6).fill(NONE);
  const twisted = new Uint8Array(triangles * 3);
  const forward = new Uint8Array(triangles * 3);
  const count = new Uint8Array(triangles * 3);
  const table = new Table(triangles * 3);
  let edges = 0;
  let volume = 0;
  let closed = triangles > 0;
  for (let t = 0; t < triangles; t++) {
    const at = [corner[indices[t * 3]], corner[indices[t * 3 + 1]], corner[indices[t * 3 + 2]]];
    // Two corners in one place: it covers nothing, and its neighbours meet each other.
    if (at[0] === at[1] || at[1] === at[2] || at[2] === at[0]) continue;
    const [a, b, c] = at.map((v) => v * 3);
    volume +=
      positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1]) -
      positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c]) +
      positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
    for (let k = 0; k < 3; k++) {
      const from = at[k];
      const to = at[(k + 1) % 3];
      const low = Math.min(from, to);
      const high = Math.max(from, to);
      let slot = table.slot(low, high, 0);
      while (table.at[slot] !== 0 && !(ends[(table.at[slot] - 1) * 2] === low && ends[(table.at[slot] - 1) * 2 + 1] === high)) slot = table.next(slot);
      let e = table.at[slot] - 1;
      if (e < 0) {
        e = edges++;
        table.at[slot] = e + 1;
        ends[e * 2] = low;
        ends[e * 2 + 1] = high;
        forward[e] = from === low ? 1 : 0;
      }
      count[e] = Math.min(count[e] + 1, 3);
      if (count[e] <= 2) sides[e * 2 + count[e] - 1] = t;
      if (count[e] === 2 && forward[e] === (from === low ? 1 : 0)) twisted[e] = 1;
      if (count[e] === 3) sides[e * 2 + 1] = NONE;
    }
  }
  for (let e = 0; closed && e < edges; e++) closed = count[e] === 2 && twisted[e] === 0;
  return {
    corner,
    edges,
    ends: ends.slice(0, edges * 2),
    sides: sides.slice(0, edges * 2),
    twisted: twisted.slice(0, edges),
    stands: standIns(positions, corner, indices, ends, sides, edges),
    closed,
    outward: volume < 0 ? -1 : 1,
  };
}

function standIns(positions: ArrayLike<number>, corner: Int32Array, indices: Uint32Array, ends: Int32Array, sides: Int32Array, edges: number): Int32Array {
  const stands = Int32Array.from({ length: Math.floor(indices.length / 3) }, (_, t) => t);
  const far = (a: number, b: number): number => Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2]);
  const flat = new Map<number, number>();
  for (let t = 0; t < stands.length; t++) {
    const [a, b, c] = [far(corner[indices[t * 3]], corner[indices[t * 3 + 1]]), far(corner[indices[t * 3 + 1]], corner[indices[t * 3 + 2]]), far(corner[indices[t * 3 + 2]], corner[indices[t * 3]])];
    const long = Math.max(a, b, c);
    // How much longer the way over the third corner is: a height of a thousandth of the long side makes a few millionths.
    if (a + b + c - 2 * long <= long * 1e-6) flat.set(t, long);
  }
  if (flat.size === 0) return stands;
  for (let e = 0; e < edges; e++) {
    const long = far(ends[e * 2], ends[e * 2 + 1]);
    for (let k = 0; k < 2; k++) {
      const [own, other] = [sides[e * 2 + k], sides[e * 2 + 1 - k]];
      if (other !== NONE && flat.get(own) === long) stands[own] = other;
    }
  }
  // The neighbour may be such a one as well.
  for (const t of flat.keys()) for (let i = 0; i < 16 && stands[t] !== stands[stands[t]]; i++) stands[t] = stands[stands[t]];
  return stands;
}

/** Gives every corner the first one within a millionth of the body's size. */
function weld(positions: ArrayLike<number>): Int32Array {
  const corners = Math.floor(positions.length / 3);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < corners * 3; i++) {
    const v = positions[i];
    if (v < low[i % 3]) low[i % 3] = v;
    if (v > high[i % 3]) high[i % 3] = v;
  }
  const near = Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2], 1e-9) * 1e-6;
  const cell = near * 4;
  const same = new Int32Array(corners);
  const table = new Table(corners);
  const cells = new Int32Array(corners * 3);
  /** Per axis the cells to look in: a corner close to a cell's side may have its twin in the next. */
  const reach = [[0], [0], [0]];
  for (let i = 0; i < corners; i++) {
    const at = [0, 1, 2].map((a) => (positions[i * 3 + a] - low[a]) / cell);
    for (let a = 0; a < 3; a++) {
      const c = Math.floor(at[a]);
      const part = at[a] - c;
      cells[i * 3 + a] = c;
      reach[a] = part < 0.25 ? [c, c - 1] : part > 0.75 ? [c, c + 1] : [c];
    }
    let twin = -1;
    search: for (const x of reach[0]) for (const y of reach[1]) for (const z of reach[2]) {
      for (let slot = table.slot(x, y, z); table.at[slot] !== 0; slot = table.next(slot)) {
        const j = table.at[slot] - 1;
        if (
          Math.abs(positions[j * 3] - positions[i * 3]) <= near &&
          Math.abs(positions[j * 3 + 1] - positions[i * 3 + 1]) <= near &&
          Math.abs(positions[j * 3 + 2] - positions[i * 3 + 2]) <= near
        ) {
          twin = j;
          break search;
        }
      }
    }
    if (twin < 0) {
      let slot = table.slot(cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]);
      while (table.at[slot] !== 0) slot = table.next(slot);
      table.at[slot] = i + 1;
      twin = i;
    }
    same[i] = twin;
  }
  return same;
}

/** An open hash table of numbers above 0; what they stand for, and when two are equal, is up to its user. */
class Table {
  readonly at: Int32Array;
  private readonly mask: number;

  constructor(entries: number) {
    let size = 16;
    while (size < entries * 2) size *= 2;
    this.at = new Int32Array(size);
    this.mask = size - 1;
  }

  slot(a: number, b: number, c: number): number {
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    return (h ^ (h >>> 13)) & this.mask;
  }

  next(slot: number): number {
    return (slot + 1) & this.mask;
  }
}
