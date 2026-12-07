import { DEFAULT_PLANE_FILL, type Primitive } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import { planeFillOf, planeSourceOfPrimitives } from './plane-host';

// Styles PRD D33, D34: the curves a plane's boundary is found among, and the fill a new plane takes from the current style.

const segment = (ax: number, ay: number, bx: number, by: number, chord = false): Primitive => ({ k: 'segment', a: [ax, ay], b: [bx, by], ...(chord ? { chord: true as const } : {}) });

describe('planeSourceOfPrimitives', () => {
  it('makes an open source of a line, and a closed one of a polyline that returns to its start', () => {
    expect(planeSourceOfPrimitives('A', [segment(0, 0, 4, 0)])).toMatchObject({ id: 'A', closed: false });
    const square = [segment(0, 0, 4, 0), segment(4, 0, 4, 4), segment(4, 4, 0, 4), segment(0, 4, 0, 0)];
    expect(planeSourceOfPrimitives('B', square)).toMatchObject({ closed: true });
    expect(planeSourceOfPrimitives('B', square)?.segments).toHaveLength(4);
  });

  it('makes a closed source of a circle, as two half circles', () => {
    const source = planeSourceOfPrimitives('C', [{ k: 'arc', c: [0, 0], r: 2, start: 0, end: 0, full: true }]);
    expect(source?.closed).toBe(true);
    expect(source?.segments).toHaveLength(2);
  });

  it('leaves out an entity drawn in chords alone, and one with no curve', () => {
    expect(planeSourceOfPrimitives('D', [segment(0, 0, 1, 0, true), segment(1, 0, 1, 1, true)])).toBeNull();
    expect(planeSourceOfPrimitives('E', [{ k: 'point', p: [0, 0], kind: 'node' }])).toBeNull();
  });
});

describe('planeFillOf', () => {
  it('is the default pattern without a current style', () => {
    expect(planeFillOf(undefined)).toEqual(DEFAULT_PLANE_FILL);
  });

  it('takes the Plane tab rows of the current style', () => {
    const fill = planeFillOf([
      { key: 'fill', value: 'shading' },
      { key: 'shading', value: 25 },
      { key: 'pattern', value: 'CROSS' },
      { key: 'patternScale', value: 2 },
      { key: 'backgroundColor', value: 7 },
    ]);
    expect(fill).toMatchObject({ kind: 'shading', shading: 25, pattern: 'CROSS', patternScale: 2, background: 7 });
  });

  it('ignores a fill that is none of the four and a background of none (-1)', () => {
    const fill = planeFillOf([
      { key: 'fill', value: 'gradient' },
      { key: 'backgroundColor', value: -1 },
    ]);
    expect(fill.kind).toBe(DEFAULT_PLANE_FILL.kind);
    expect(fill.background).toBeNull();
  });
});
