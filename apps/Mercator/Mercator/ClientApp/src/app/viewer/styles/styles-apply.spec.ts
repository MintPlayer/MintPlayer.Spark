import { describe, expect, it } from 'vitest';
import type { RecordObject } from '@mintplayer/mercator-cad';
import type { BlockPlan } from '@mintplayer/mercator-snap';
import { symbolSpec } from './styles-apply';

// A style drawing's shapes as a symbol's block takes them into another drawing (styles PRD D25): nothing that only means
// something in the drawing they come from goes along.

const plan: BlockPlan = {
  name: 'Survey$Hydrant',
  base: [0, 0],
  shapes: [0, 1].map(() => ({ draft: { kind: 'point', at: [0, 0] }, byBlock: { color: true, lineType: true, lineWeight: true } }) as const),
  snapPoints: [],
  data: {},
};

describe('symbolSpec', () => {
  it('leaves out the handles of the style drawing: a text\'s style is one, a hatch\'s is its own number (#802)', () => {
    const text: RecordObject = { $t: 'MText', value: 'H', height: 1, layer: { $h: '2A' }, style: { $h: '11' } };
    const hatch: RecordObject = { $t: 'Hatch', isSolid: true, layer: { $h: '2A' }, style: 1 };
    const { shapes } = symbolSpec(plan, [[['30', text]], [['31', hatch]]], { layer: '10', byBlock: null }, new Map());
    expect(shapes.map((records) => records[0][1])).toEqual([
      { $t: 'MText', value: 'H', height: 1 },
      { $t: 'Hatch', isSolid: true, style: 1 },
    ]);
    expect(text['style']).toEqual({ $h: '11' });
  });
});
