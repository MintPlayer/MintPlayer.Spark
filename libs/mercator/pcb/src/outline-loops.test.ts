import { describe, expect, it } from 'vitest';
import { outlineLoops, type OutlinePath } from './outline-loops';

// docs/mercator_command_ui_PRD.md D36, D37: the board's edge from what is drawn on the outline layer.

const open = (...points: number[]): OutlinePath => ({ points, closed: false });
const closed = (...points: number[]): OutlinePath => ({ points, closed: true });

/** A half circle from (x, y0) to (x, y1), bulging to the right, as chords. */
const half = (x: number, y0: number, y1: number, steps = 16): OutlinePath => {
  const [cy, r] = [(y0 + y1) / 2, (y1 - y0) / 2];
  return open(...Array.from({ length: steps + 1 }, (_, i) => -Math.PI / 2 + (Math.PI * i) / steps).flatMap((a) => [x + r * Math.cos(a), cy + r * Math.sin(a)]));
};

const boxOf = (points: readonly number[]): number[] => {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 1000) / 1000);
};

describe('outlineLoops', () => {
  it('joins four lines drawn in any order and direction into one edge', () => {
    const { loops, openEnds } = outlineLoops([open(0, 0, 40, 0), open(0, 30, 40, 30), open(40, 30, 40, 0), open(0, 30, 0, 0)]);
    expect(loops).toHaveLength(1);
    expect(loops[0].points).toHaveLength(8);
    expect(boxOf(loops[0].points)).toEqual([0, 0, 40, 30]);
    expect([...loops[0].paths].sort()).toEqual([0, 1, 2, 3]);
    expect(openEnds).toEqual([]);
  });

  it('keeps a round side round: three lines and an arc', () => {
    const { loops, openEnds } = outlineLoops([open(40, 30, 0, 30, 0, 0, 40, 0), half(40, 0, 30)]);
    expect(openEnds).toEqual([]);
    expect(loops).toHaveLength(1);
    expect(boxOf(loops[0].points)).toEqual([0, 0, 55, 30]);
    // The polyline's four corners and the arc's 17 points, without the two they share.
    expect(loops[0].points).toHaveLength((4 + 17 - 2) * 2);
  });

  it('takes a closed shape as a loop of its own, and an open one that ends where it starts', () => {
    const { loops } = outlineLoops([closed(0, 0, 100, 0, 100, 60, 0, 60), open(10, 10, 20, 10, 20, 20, 10, 10)]);
    expect(loops.map((loop) => loop.points.length)).toEqual([8, 6]);
    expect(loops.map((loop) => loop.paths)).toEqual([[0], [1]]);
  });

  it('says where an outline is open', () => {
    const { loops, openEnds } = outlineLoops([open(0, 0, 40, 0, 40, 30), open(40, 30, 0, 30, 0, 0.5)]);
    expect(loops).toEqual([]);
    expect(openEnds).toEqual([[0, 0], [0, 0.5]]);
  });

  it('closes a gap no mill can follow, and no larger one', () => {
    const square = (gap: number): OutlinePath[] => [open(0, 0, 10, 0, 10, 10), open(10 + gap, 10, 0, 10, 0, 0)];
    expect(outlineLoops(square(0.009)).loops).toHaveLength(1);
    expect(outlineLoops(square(0.02)).loops).toHaveLength(0);
  });

  it('finds the edge beside a line that leads nowhere, and reports that line', () => {
    const { loops, openEnds } = outlineLoops([open(0, 0, 10, 0), open(10, 0, 10, 10), open(10, 10, 0, 10), open(0, 10, 0, 0), open(10, 10, 15, 15), open(15, 15, 20, 15)]);
    expect(loops).toHaveLength(1);
    expect(boxOf(loops[0].points)).toEqual([0, 0, 10, 10]);
    expect(openEnds).toEqual([[20, 15]]);
  });

  it('counts a line drawn twice once', () => {
    const { loops, openEnds } = outlineLoops([open(0, 0, 10, 0), open(10, 0, 0, 0), open(10, 0, 10, 10), open(10, 10, 0, 0)]);
    expect(loops).toHaveLength(1);
    expect(openEnds).toEqual([]);
  });

  it('parts two loops that touch in a corner', () => {
    const { loops, openEnds } = outlineLoops([open(0, 0, 10, 0), open(10, 0, 10, 10), open(10, 10, 0, 0), open(10, 10, 20, 10), open(20, 10, 20, 20), open(20, 20, 10, 10)]);
    expect(openEnds).toEqual([]);
    expect(loops.map((loop) => boxOf(loop.points))).toEqual(expect.arrayContaining([[0, 0, 10, 10], [10, 10, 20, 20]]));
    expect(loops).toHaveLength(2);
  });

  it('makes nothing of nothing', () => {
    expect(outlineLoops([])).toEqual({ loops: [], openEnds: [] });
    expect(outlineLoops([open(1, 1), closed(0, 0, 5, 5)])).toEqual({ loops: [], openEnds: [] });
  });
});
