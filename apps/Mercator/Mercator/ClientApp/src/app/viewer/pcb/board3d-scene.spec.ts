import type { Board3D, Item3D } from '@mintplayer/mercator-pcb';
import { box, mat4Identity, mat4Translate, type Model3D } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import { BOARD3D_LAYERS, boardScene } from './board3d-scene';

const square = (x: number, y: number, size: number): number[] => [x, y, x + size, y, x + size, y + size, x, y + size];
const GREEN = [0, 0.5, 0, 1] as const;
const GOLD = [0.8, 0.7, 0.2, 1] as const;
const GREY = [0.3, 0.3, 0.3, 1] as const;

const boardOf = (items: readonly Item3D[]): Board3D => ({ items, min: [0, 0, 0], max: [10, 10, 2], thickness: 1.6 });

const model: Model3D = { nodes: [{ name: 'body', mesh: box([0, 0, 0], [1, 1, 1]), color: [1, 0, 0, 1], matrix: mat4Identity() }] };

describe('boardScene (PCB PRD §5.10 T7)', () => {
  it('makes one node per layer, each colour of a layer one mesh', () => {
    const layers = boardScene(
      boardOf([
        { kind: 'slab', layer: 'board', pieces: [[square(0, 0, 10)]], z0: 0, z1: 1.6, color: GREEN },
        { kind: 'flat', layer: 'copper', side: 0, pieces: [[square(1, 1, 1)], [square(3, 3, 1)]], z: 1.61, color: GOLD },
        { kind: 'tube', layer: 'copper', x: 5, y: 5, outer: 0.5, inner: 0.3, z0: 0, z1: 1.6, color: GOLD },
      ]),
      new Map(),
    );
    expect([...layers.keys()]).toEqual([...BOARD3D_LAYERS]);
    expect(layers.get('board')?.children).toHaveLength(1);
    const copper = layers.get('copper')?.children ?? [];
    // The two pads and the barrel share their colour: one mesh.
    expect(copper).toHaveLength(1);
    expect(copper[0].color).toEqual(GOLD);
    expect(copper[0].mesh?.indices.length ?? 0).toBeGreaterThan(0);
    expect(layers.get('silk')?.children).toHaveLength(0);
  });

  it('draws a modelled part as its model at its place once read, and as its box until then', () => {
    const items: Item3D[] = [
      { kind: 'model', layer: 'parts', designator: 'U1', key: 'drawings/so8/f1', matrix: [...mat4Translate(4, 5, 1.6)] },
      { kind: 'body', layer: 'parts', designator: 'U1', pieces: [[square(3, 4, 2)]], z0: 1.6, z1: 3.35, color: GREY, model: 'drawings/so8/f1' },
    ];
    const before = boardScene(boardOf(items), new Map()).get('parts')?.children ?? [];
    expect(before).toHaveLength(1);
    expect(before[0].color).toEqual(GREY);

    const after = boardScene(boardOf(items), new Map([['drawings/so8/f1', model]])).get('parts')?.children ?? [];
    expect(after).toHaveLength(1);
    expect(after[0].name).toBe('U1');
    expect([...after[0].matrix.slice(12, 15)]).toEqual([4, 5, 1.6]);
    expect(after[0].children.map((node) => node.name)).toEqual(['body']);
  });

  it('keeps a generated body that names no model', () => {
    const items: Item3D[] = [{ kind: 'body', layer: 'parts', designator: 'R1', pieces: [[square(0, 0, 1)]], z0: 1.6, z1: 2.6, color: GREY }];
    expect(boardScene(boardOf(items), new Map([['x', model]])).get('parts')?.children).toHaveLength(1);
  });
});
