import { mat4Identity, transformPoint } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import type { PcbModelFile } from '../annotate/annotation.protocol';
import { ModelCache, readModel, zUp } from './board3d-models';

const OBJ = ['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f 1 2 3'].join('\n');
const file = (name: string, format = 'obj'): PcbModelFile => ({ key: `drawings/fp/${name}`, drawing: 'drawings/fp', file: name, format });

describe('the models of the 3D window (PCB PRD §5.10 T7)', () => {
  it('stands a glTF model, y up, on the board, z up', () => {
    const [node] = zUp({ nodes: [{ name: 'n', mesh: { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) }, color: [1, 1, 1, 1], matrix: mat4Identity() }] }).nodes;
    const up = transformPoint(node.matrix, [0, 1, 0]);
    expect(up[0]).toBeCloseTo(0);
    expect(up[1]).toBeCloseTo(0);
    expect(up[2]).toBeCloseTo(1);
  });

  it('reads an OBJ model as it is', async () => {
    const model = await readModel('obj', new Blob([OBJ]));
    expect(model.nodes.length).toBeGreaterThan(0);
    expect(model.nodes[0].mesh.indices.length).toBe(3);
  });

  it('refuses a format it has no reader for', async () => {
    await expect(readModel('fbx', new Blob(['']))).rejects.toThrow(/fbx/);
  });

  it('reads each model once, and keeps a failed one as failed, its part a box', async () => {
    const asked: string[] = [];
    const cache = new ModelCache(async (_drawing, id) => {
      asked.push(id);
      if (id === 'gone') throw new Error('404');
      return new Blob([OBJ]);
    });
    const files = [file('a'), file('gone')];
    expect(cache.settled(files)).toBe(false);
    await cache.read(files);
    await cache.read(files);
    expect(asked).toEqual(['a', 'gone']);
    expect(cache.settled(files)).toBe(true);
    expect([...cache.ready(files).keys()]).toEqual(['drawings/fp/a']);
    expect(cache.failed(files)).toEqual(['drawings/fp/gone']);
  });
});
