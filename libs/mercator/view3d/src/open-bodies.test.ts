import { describe, expect, it } from 'vitest';
import { cutPlanes } from './cut';
import { mat4Translate } from './math';
import { box, mergeMeshes, type MeshData } from './mesh';
import { openBodies } from './open-bodies';
import { SceneNode } from './scene';

const level = (z: number) => cutPlanes([{ kind: 'plane', at: [0, 0, z], normal: [0, 0, 1] }]);
/** One triangle of a mesh less. */
const opened = (mesh: MeshData): MeshData => ({ ...mesh, indices: mesh.indices.slice(3) });
const node = (props: Partial<SceneNode>): SceneNode => Object.assign(new SceneNode(), props);

describe('what is cut and can not be filled', () => {
  const root = node({ name: 'board' });
  const part = root.add(node({ name: 'R1', tag: 'R1', matrix: mat4Translate(0, 0, 10) }));
  const body = part.add(node({ name: 'Solid 1', mesh: opened(box([0, 0, 0], [2, 1, 1])) }));
  root.add(node({ name: 'C1', tag: 'C1', mesh: box([5, 0, 10], [6, 1, 11]) }));

  it('is named by the part that it belongs to, and only while it is cut', () => {
    expect(openBodies(root, level(10.5))).toEqual(['R1']);
    expect(openBodies(root, level(20))).toEqual([]);
    expect(openBodies(root, level(5))).toEqual([]);
    expect(openBodies(root, [])).toEqual([]);
    part.visible = false;
    expect(openBodies(root, level(10.5))).toEqual([]);
    part.visible = true;
  });

  it('is not a closed body that lies beside an open one in the same mesh', () => {
    body.mesh = mergeMeshes([opened(box([0, 0, 0], [2, 1, 1])), box([0, 0, 5], [2, 1, 6])]);
    expect(openBodies(root, level(15.5))).toEqual([]);
    expect(openBodies(root, level(10.5))).toEqual(['R1']);
  });

  it('is not a thin sheet, which has no inside', () => {
    body.sheet = true;
    expect(openBodies(root, level(10.5))).toEqual([]);
  });
});
