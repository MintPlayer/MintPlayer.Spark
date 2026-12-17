import type { MeshData } from './mesh';

// Helpers for the tests: checks a mesh's shape without a GL context.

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
