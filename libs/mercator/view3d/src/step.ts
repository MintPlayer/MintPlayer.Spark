import type { Model3D } from './gltf';
import { type Rgba, mat4Identity } from './math';
import { type MeshData, computeNormals } from './mesh';

// STEP models (docs/mercator_pcb_PRD.md §5.10 T1, D20). The reading itself is done by occt-import-js, an LGPL package the app
// loads on its own, so this library never imports it: it only knows the shape of the result, typed here, and turns it into a Model3D.

export interface OcctMesh {
  name?: string;
  color?: number[];
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
  brep_faces?: { first: number; last: number; color: number[] | null }[];
}
export interface OcctNode {
  name: string;
  meshes: number[];
  children: OcctNode[];
}
export interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes: OcctMesh[];
}

const DEFAULT_COLOR: Rgba = [0.8, 0.8, 0.8, 1];

function rgba(c: number[] | null | undefined): Rgba | null {
  return c && c.length >= 3 ? [c[0], c[1], c[2], 1] : null;
}

/** ReadStepFile's result (mm) as a Model3D: one node per mesh the tree names, then any mesh the tree left out. */
export function stepModel(result: OcctResult): Model3D {
  if (!result.success) throw new Error('The STEP file could not be read.');
  const order: { name: string; index: number }[] = [];
  const seen = new Set<number>();
  const walk = (node: OcctNode, depth: number): void => {
    for (const m of node.meshes) {
      if (m >= 0 && m < result.meshes.length) {
        order.push({ name: result.meshes[m].name || node.name || `part ${m}`, index: m });
        seen.add(m);
      }
    }
    if (depth < 64) for (const c of node.children) walk(c, depth + 1);
  };
  walk(result.root, 0);
  result.meshes.forEach((m, i) => {
    if (!seen.has(i)) order.push({ name: m.name || `part ${i}`, index: i });
  });

  return {
    nodes: order.map(({ name, index }) => {
      const m = result.meshes[index];
      const positions = Float32Array.from(m.attributes.position.array);
      const indices = Uint32Array.from(m.index.array);
      const normals =
        m.attributes.normal && m.attributes.normal.array.length === positions.length
          ? Float32Array.from(m.attributes.normal.array)
          : computeNormals(positions, indices);
      const base = rgba(m.color) ?? DEFAULT_COLOR;
      const coloredFaces = (m.brep_faces ?? []).filter((f) => rgba(f.color));
      if (coloredFaces.length === 0) {
        return { name, mesh: { positions, normals, indices } as MeshData, color: base, matrix: mat4Identity() };
      }
      // Per-face colours go to the vertices of the face's triangles (first..last count triangles); the node's own colour is then white,
      // so the two do not tint each other.
      const colors = new Float32Array((positions.length / 3) * 4);
      for (let i = 0; i < colors.length; i += 4) colors.set(base, i);
      for (const f of coloredFaces) {
        const c = rgba(f.color) as Rgba;
        for (let t = f.first; t <= f.last && t * 3 + 2 < indices.length; t++) {
          for (let k = 0; k < 3; k++) colors.set(c, indices[t * 3 + k] * 4);
        }
      }
      const mesh: MeshData = { positions, normals, indices, colors };
      return { name, mesh, color: [1, 1, 1, 1] as Rgba, matrix: mat4Identity() };
    }),
  };
}
