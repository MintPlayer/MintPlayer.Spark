import type { CaseModel } from '@mintplayer/mercator-cad';
import {
  mat4Multiply,
  mat4RotateX,
  mat4RotateY,
  mat4RotateZ,
  mat4Scale,
  mat4Translate,
  mergeMeshes,
  transformMesh,
  type Mat4,
  type MeshData,
  type Model3D,
} from '@mintplayer/mercator-view3d';

// A case that was bought (docs/mercator_multi_board_PRD.md D47): its file says what it looks like and nothing of what is what. The user says how it lies over
// the drawing, and which of its bodies is the lid.

/** Its triangles as it lies over the drawing. */
export interface BoughtCase {
  readonly case: MeshData | null;
  readonly lid: MeshData | null;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** From the file to the enclosure: its size, then its turns about x, y and z, then where it stands. */
export function modelPlacement({ x, y, z, rotateX, rotateY, rotateZ, scale }: CaseModel): Mat4 {
  const size = scale > 0 ? scale : 1;
  return [mat4RotateZ(radians(rotateZ)), mat4RotateY(radians(rotateY)), mat4RotateX(radians(rotateX)), mat4Scale(size, size, size)].reduce(mat4Multiply, mat4Translate(x, y, z));
}

/** The bodies that a file names, each once: one of them can be the lid. */
export const bodiesOf = ({ nodes }: Pick<Model3D, 'nodes'>): string[] => [...new Set(nodes.map(({ name }) => name).filter((name) => name !== ''))];

export function boughtCase(settings: CaseModel, { nodes }: Pick<Model3D, 'nodes'>): BoughtCase {
  const placement = modelPlacement(settings);
  const solid = (lid: boolean): MeshData | null => {
    const own = nodes.filter(({ name }) => (settings.lid !== '' && name === settings.lid) === lid);
    return own.length === 0 ? null : mergeMeshes(own.map(({ mesh, matrix }) => transformMesh(mesh, mat4Multiply(placement, matrix))));
  };
  return { case: solid(false), lid: solid(true) };
}
