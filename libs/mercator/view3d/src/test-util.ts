import type { MeshData } from './mesh';
import type { PointBlock } from './points';
import type { CloudStore, CloudTile } from './tiled-cloud';

// Helpers for the tests: checks a mesh's shape without a GL context, and makes up a point cloud.

/** A corner of the made-up survey, in mm: about where Belgian Lambert coordinates are. */
export const FAR = [150_000_000, 170_000_000, 20_000] as const;
const SIDE = 200_000;
const HILL = 8_000;
const LEVELS = 5;

/**
 * Made-up hills of 200 by 200 m in mm, in tiles of five levels, each with a quarter of the spacing's square of the one above. A
 * tile's points are drawn from its own name, so reading it again gives the same ones, and nothing is kept.
 */
export function madeUpCloud(points: number): CloudStore & { readonly reads: string[] } {
  const each = Math.ceil(points / ((4 ** LEVELS - 1) / 3));
  const tile = (level: number, x: number, y: number): CloudTile => {
    const side = SIDE / 2 ** level;
    const [x0, y0, z0] = [FAR[0] + x * side, FAR[1] + y * side, FAR[2]];
    return {
      id: `${level}-${x}-${y}`,
      bounds: { min: [x0, y0, z0], max: [x0 + side, y0 + side, z0 + HILL] },
      spacing: side / Math.sqrt(each),
      count: each,
      children: level + 1 === LEVELS ? [] : [0, 1, 2, 3].map((q) => tile(level + 1, 2 * x + (q & 1), 2 * y + (q >> 1))),
    };
  };
  const reads: string[] = [];
  return {
    root: tile(0, 0, 0),
    reads,
    read: async ({ id, bounds: { min, max }, count }): Promise<PointBlock> => {
      reads.push(id);
      let seed = [...id].reduce((s, c) => Math.imul(s ^ c.charCodeAt(0), 16777619), 2166136261);
      const random = (): number => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const positions = new Float32Array(count * 3);
      const colors = new Uint8Array(count * 3);
      for (let i = 0; i < count; i++) {
        const x = random() * (max[0] - min[0]);
        const y = random() * (max[1] - min[1]);
        const [east, north] = [min[0] - FAR[0] + x, min[1] - FAR[1] + y];
        const z = (HILL / 4) * (2 + Math.sin(east / 21_000) + Math.cos(north / 17_000));
        positions.set([x, y, z], i * 3);
        colors.set([80 + (z / HILL) * 150, 140, 70], i * 3);
      }
      return { origin: [...min], positions, colors };
    },
  };
}

/** The volume by the divergence theorem: positive when the triangles wind counter-clockwise seen from outside. */
export function meshVolume(m: MeshData): number {
  let v = 0;
  const p = m.positions;
  for (let i = 0; i + 2 < m.indices.length; i += 3) {
    const a = m.indices[i] * 3;
    const b = m.indices[i + 1] * 3;
    const c = m.indices[i + 2] * 3;
    v +=
      (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
        p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
      6;
  }
  return v;
}

/** Closed means every directed edge (by position, so faces that do not share vertices still count) has its reverse exactly once. */
export function isClosed(m: MeshData): boolean {
  const key = (i: number): string =>
    [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]].map((v) => v.toFixed(4)).join(',');
  const edges = new Map<string, number>();
  for (let i = 0; i + 2 < m.indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const e = `${key(m.indices[i + k])}>${key(m.indices[i + ((k + 1) % 3)])}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  for (const [e, n] of edges) {
    const [a, b] = e.split('>');
    if (n !== 1 || edges.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}

/** Does every triangle's own (winding) normal agree with the normals stored at its vertices? */
export function normalsMatchWinding(m: MeshData): boolean {
  const p = m.positions;
  for (let i = 0; i + 2 < m.indices.length; i += 3) {
    const a = m.indices[i] * 3;
    const b = m.indices[i + 1] * 3;
    const c = m.indices[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const dot = nx * m.normals[a] + ny * m.normals[a + 1] + nz * m.normals[a + 2];
    if (dot <= 0) return false;
  }
  return true;
}

export function triangleCount(m: MeshData): number {
  return m.indices.length / 3;
}

/** The sorted, rounded triangles of a mesh: a way to compare two meshes that hold the same faces. */
export function triangleSet(m: MeshData, digits = 3): string[] {
  const out: string[] = [];
  for (let i = 0; i + 2 < m.indices.length; i += 3) {
    const corner = (k: number): string =>
      [0, 1, 2].map((a) => m.positions[m.indices[i + k] * 3 + a].toFixed(digits)).join(',');
    out.push([corner(0), corner(1), corner(2)].sort().join('|'));
  }
  return out.sort();
}
