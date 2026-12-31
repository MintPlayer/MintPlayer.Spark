import { describe, expect, it } from 'vitest';
import { cursorHandles, frameOf, handleAt, knobAt, placeOf, shareAt, withCursor, type PlotHandle } from './plot-handles';

// What the user takes hold of on an instrument's picture (docs/mercator_simulation_PRD.md D33).

const ground = (letter: string, at: number, slot: number): PlotHandle => ({ id: `offset${letter}`, kind: 'ground', at, text: letter, slot });
const LEVEL: PlotHandle = { id: 'level', kind: 'level', at: 0.5, text: '', slot: 0 };
const HANDLES = [ground('A', 0.5, 0), ground('B', 0.5, 1), LEVEL, ...cursorHandles([0.3, 0.7], [0.75, 0.25], 0, (at) => `${at} s`, (at) => `${at} V`)];
const FRAME = frameOf(HANDLES, 400, 228);

describe('the handles of a picture', () => {
  it('give the picture the room that they leave', () => {
    expect(FRAME).toEqual({ left: 84, top: 8, width: 302, height: 200 });
    expect(frameOf([], 400, 228)).toEqual({ left: 52, top: 8, width: 340, height: 200 });
  });

  it('are each taken at their own place, also two grounds on one height', () => {
    for (const handle of HANDLES.filter(({ kind }) => kind === 'ground' || kind === 'level')) {
      expect(handleAt(HANDLES, FRAME, ...placeOf(handle, HANDLES, FRAME), false)?.id).toBe(handle.id);
    }
    expect(handleAt(HANDLES, FRAME, 84 + 0.3 * 302 + 4, 100, false)?.id).toBe('x1');
    expect(handleAt(HANDLES, FRAME, 200, 8 + 0.75 * 200 - 4, false)?.id).toBe('y2');
    expect(handleAt(HANDLES, FRAME, 220, 100, false)).toBeNull();
  });

  it('are reached from further with a finger', () => {
    const x = 84 + 0.3 * 302 + 14;
    expect([handleAt(HANDLES, FRAME, x, 100, false), handleAt(HANDLES, FRAME, x, 100, true)?.id]).toEqual([null, 'x1']);
  });

  it('stand at the edge when their value is off the screen, and can be taken back from there', () => {
    const low = [ground('A', -3, 0)];
    const frame = frameOf(low, 400, 228);
    expect(placeOf(low[0], low, frame)).toEqual([8, 208]);
    expect(handleAt(low, frame, 8, 208, false)?.id).toBe('offsetA');
  });

  it('go along their own way', () => {
    expect(shareAt(HANDLES[0], FRAME, 8, 58)).toBeCloseTo(0.75);
    expect(shareAt(HANDLES[3], FRAME, 84 + 151, 58)).toBeCloseTo(0.5);
  });

  it('move one cursor and leave the others', () => {
    const cursors = { across: [0.3, 0.7], up: [0.75, 0.25] } as const;
    expect(withCursor(cursors, 'x2', 0.9)).toEqual({ across: [0.3, 0.9], up: [0.75, 0.25] });
    expect(withCursor(cursors, 'y1', 0.1)).toEqual({ across: [0.3, 0.7], up: [0.1, 0.25] });
    expect(HANDLES.slice(3).map(({ text }) => text)).toEqual(['X1 0.3 s', 'X2 0.7 s', 'Y1 0.75 V', 'Y2 0.25 V']);
  });

  it('give the wheel a knob over the scales, and leave it to the window over the traces', () => {
    expect(knobAt(HANDLES, FRAME, 200, 220)).toEqual({ turns: 'time', ground: null });
    expect(knobAt(HANDLES, FRAME, 20, 50)).toEqual({ turns: 'scale', ground: 'offsetB' });
    expect(knobAt(HANDLES, FRAME, 60, 50)).toEqual({ turns: 'scale', ground: null });
    expect(knobAt(HANDLES, FRAME, 200, 100)).toBeNull();
  });
});
