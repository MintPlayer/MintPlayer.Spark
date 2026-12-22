import { boxAfterCut, planesIn, type CutPlane } from './cut';
import { cutMesh, isClosedMesh } from './cut-faces';
import { mat4Identity, mat4Multiply, type Mat4 } from './math';
import { boundsIn, type SceneNode } from './scene';

/**
 * The names of what these planes go through that should have an inside and has none: a model from elsewhere with a hole in it. Its cut
 * face can't be filled, so the user is told which it is (docs/mercator_3d_views_PRD.md D20). The name is that of the nearest node with a tag.
 */
export function openBodies(root: SceneNode, planes: readonly CutPlane[]): string[] {
  const names = new Set<string>();
  const walk = (node: SceneNode, above: Mat4, tagged: string): void => {
    if (!node.visible || node.uncut || node.sheet) return;
    const place = mat4Multiply(above, node.matrix);
    const name = node.tag === '' ? tagged : node.name;
    const { mesh } = node;
    if (mesh !== null && !names.has(name) && !isClosedMesh(mesh)) {
      const bounds = boundsIn(mesh.positions, place);
      const seen = planesIn(planes, place);
      const opened = (_: CutPlane, i: number): boolean => cutMesh(mesh, seen.subarray(i * 4, i * 4 + 4)).some(({ closed }) => !closed);
      if (bounds !== null && boxAfterCut(planes, bounds) === 'crossed' && planes.some(opened)) names.add(name);
    }
    for (const child of node.children) walk(child, place, name);
  };
  if (planes.length > 0) walk(root, root.parent ? root.parent.worldMatrix() : mat4Identity(), root.name);
  return [...names].filter((name) => name !== '');
}
