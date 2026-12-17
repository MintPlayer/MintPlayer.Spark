import type { Model3D } from './gltf';
import { type Rgba, mat4Identity } from './math';
import type { MeshData } from './mesh';

// Wavefront OBJ (with its MTL) as a Model3D (docs/mercator_pcb_PRD.md §5.10 T1). The numbers are taken as mm.

const DEFAULT_COLOR: Rgba = [0.8, 0.8, 0.8, 1];

/** The colours of an MTL text by material name: Kd, with the alpha from d (or Tr, which is 1 - d). */
export function parseMtl(text: string): Map<string, Rgba> {
  const out = new Map<string, Rgba>();
  let name: string | null = null;
  let rgb: [number, number, number] = [0.8, 0.8, 0.8];
  let alpha = 1;
  const flush = (): void => {
    if (name !== null) out.set(name, [rgb[0], rgb[1], rgb[2], alpha]);
  };
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.trim().split(/\s+/);
    switch (parts[0]) {
      case 'newmtl':
        flush();
        name = parts.slice(1).join(' ');
        rgb = [0.8, 0.8, 0.8];
        alpha = 1;
        break;
      case 'Kd':
        rgb = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
        break;
      case 'd':
        alpha = Number(parts[1]);
        break;
      case 'Tr':
        alpha = 1 - Number(parts[1]);
        break;
    }
  }
  flush();
  return out;
}

interface Group {
  name: string;
  color: Rgba;
  positions: number[];
  normals: number[];
  indices: number[];
  /** Vertex dedupe: "v/vn" for a corner that has a normal, "v/fN" for one that takes its face's. */
  cache: Map<string, number>;
}

/** Reads an OBJ: v, vn, f (triangles and polygons, fanned; negative indices count back), o and g start a node, usemtl its colour. */
export function readObj(text: string, mtl?: string): Model3D {
  const materials = mtl ? parseMtl(mtl) : new Map<string, Rgba>();
  const v: number[] = [];
  const vn: number[] = [];
  const groups: Group[] = [];
  let name = 'object';
  let color: Rgba = DEFAULT_COLOR;
  let current: Group | null = null;
  let faceNo = 0;

  const open = (): Group => {
    if (!current) {
      current = { name, color, positions: [], normals: [], indices: [], cache: new Map() };
      groups.push(current);
    }
    return current;
  };

  // A 1-based (or negative, counting back from the last) OBJ index as a 0-based one.
  const resolve = (token: string | undefined, count: number): number | null => {
    if (!token) return null;
    const n = parseInt(token, 10);
    if (!Number.isFinite(n) || n === 0) return null;
    const i = n > 0 ? n - 1 : count + n;
    return i >= 0 && i < count ? i : null;
  };

  const lines = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    switch (parts[0]) {
      case 'v':
        v.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
        break;
      case 'vn':
        vn.push(Number(parts[1]), Number(parts[2]), Number(parts[3]));
        break;
      case 'o':
      case 'g':
        name = parts.slice(1).join(' ') || name;
        current = null;
        break;
      case 'usemtl':
        color = materials.get(parts.slice(1).join(' ')) ?? DEFAULT_COLOR;
        current = null;
        break;
      case 'f': {
        const corners = parts.slice(1).map((t) => t.split('/'));
        const vi = corners.map((c) => resolve(c[0], v.length / 3));
        if (vi.length < 3 || vi.some((i) => i === null)) break;
        const ni = corners.map((c) => resolve(c[2], vn.length / 3));
        const g = open();
        faceNo++;
        // Newell's normal of the polygon, for corners that name no normal of their own.
        let fx = 0, fy = 0, fz = 0;
        for (let k = 0; k < vi.length; k++) {
          const a = (vi[k] as number) * 3;
          const b = (vi[(k + 1) % vi.length] as number) * 3;
          fx += (v[a + 1] - v[b + 1]) * (v[a + 2] + v[b + 2]);
          fy += (v[a + 2] - v[b + 2]) * (v[a] + v[b]);
          fz += (v[a] - v[b]) * (v[a + 1] + v[b + 1]);
        }
        const fl = Math.hypot(fx, fy, fz) || 1;
        const corner = (k: number): number => {
          const p = vi[k] as number;
          const n = ni[k];
          const key = n === null ? `${p}/f${faceNo}` : `${p}/${n}`;
          let id = g.cache.get(key);
          if (id === undefined) {
            id = g.positions.length / 3;
            g.cache.set(key, id);
            g.positions.push(v[p * 3], v[p * 3 + 1], v[p * 3 + 2]);
            if (n === null) g.normals.push(fx / fl, fy / fl, fz / fl);
            else g.normals.push(vn[n * 3], vn[n * 3 + 1], vn[n * 3 + 2]);
          }
          return id;
        };
        const first = corner(0);
        for (let k = 1; k + 1 < vi.length; k++) g.indices.push(first, corner(k), corner(k + 1));
        break;
      }
    }
  }

  return {
    nodes: groups
      .filter((g) => g.indices.length > 0)
      .map((g) => {
        const mesh: MeshData = {
          positions: Float32Array.from(g.positions),
          normals: Float32Array.from(g.normals),
          indices: Uint32Array.from(g.indices),
        };
        return { name: g.name, mesh, color: g.color, matrix: mat4Identity() };
      }),
  };
}
