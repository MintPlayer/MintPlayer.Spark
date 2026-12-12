import { describe, expect, it } from 'vitest';
import { type TangentCurve, type Vec2 } from '@mintplayer/mercator-core';
import { connectCurve, crossings, moveEnd, openCurveOf, reachCurve, type OpenCurve } from './reach';

// Pythagoras' extend, trim and connect on lines and arcs (styles PRD D44), as pure geometry.

const line = (a: Vec2, b: Vec2): OpenCurve => ({ kind: 'line', a, b });
const arc = (center: Vec2, radius: number, start: number, sweep: number): OpenCurve => ({ kind: 'arc', center, radius, start, sweep });
const wall: TangentCurve = { kind: 'line', a: [10, -5], b: [10, 5] };
const near = (p: Vec2, q: Vec2) => expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThan(1e-9);

describe('openCurveOf', () => {
  it('takes a one-segment line, and an arc however many segments it is in; nothing else', () => {
    expect(openCurveOf({ vertices: [[0, 0, 0], [4, 0, 0]], closed: false })).toEqual(line([0, 0], [4, 0]));
    expect(openCurveOf({ vertices: [[0, 0, 0], [4, 0, 0], [4, 4, 0]], closed: false })).toBeNull();
    expect(openCurveOf({ vertices: [[0, 0, 0], [4, 0, 0]], closed: true })).toBeNull();
    const half = openCurveOf({ vertices: [[1, 0, Math.tan(Math.PI / 8)], [0, 1, Math.tan(Math.PI / 8)], [-1, 0, 0]], closed: false });
    expect(half?.kind).toBe('arc');
    expect((half as { radius: number }).radius).toBeCloseTo(1, 9);
    expect((half as { sweep: number }).sweep).toBeCloseTo(Math.PI, 9);
  });
});

describe('crossings', () => {
  it('finds where the carriers meet, past the ends', () => {
    near(crossings(line([0, 0], [4, 0]), wall)[0], [10, 0]);
    expect(crossings(line([0, 0], [4, 0]), { kind: 'line', a: [0, 1], b: [4, 1] })).toEqual([]);
    expect(crossings(line([0, 0], [4, 0]), { kind: 'circle', center: [10, 0], radius: 3 })).toHaveLength(2);
  });
});

describe('reachCurve, extend', () => {
  it('carries the nearer end of a line on to the boundary\'s line, extended', () => {
    const out = reachCurve(line([0, 0], [4, 0]), wall, 'extend') as OpenCurve;
    expect(out.kind).toBe('line');
    near((out as { b: Vec2 }).b, [10, 0]);
    near((out as { a: Vec2 }).a, [0, 0]);
    const back = reachCurve(line([4, 0], [0, 0]), { kind: 'line', a: [-6, -5], b: [-6, 5] }, 'extend') as { a: Vec2; b: Vec2 };
    near(back.a, [4, 0]);
    near(back.b, [-6, 0]);
  });

  it('leaves a line that already crosses, or runs parallel, alone', () => {
    expect(reachCurve(line([0, 0], [12, 0]), wall, 'extend')).toBeNull();
    expect(reachCurve(line([0, 0], [4, 0]), { kind: 'line', a: [0, 3], b: [4, 3] }, 'extend')).toBeNull();
  });

  it('carries an arc round its circle to the boundary', () => {
    // 10 to 40 degrees on the unit circle; the wall at x = -0.5 cuts it at 120 and 240 degrees, so the end goes on 80 degrees.
    const deg = Math.PI / 180;
    const out = reachCurve(arc([0, 0], 1, 10 * deg, 30 * deg), { kind: 'line', a: [-0.5, -2], b: [-0.5, 2] }, 'extend') as { kind: string; start: number; sweep: number };
    expect(out.kind).toBe('arc');
    expect(out.start).toBeCloseTo(10 * deg, 9);
    expect(out.sweep).toBeCloseTo(110 * deg, 9);
  });
});

describe('reachCurve, trim', () => {
  it('cuts the shorter stretch of a line off at the boundary', () => {
    const out = reachCurve(line([0, 0], [12, 0]), wall, 'trim') as { a: Vec2; b: Vec2 };
    near(out.a, [0, 0]);
    near(out.b, [10, 0]);
    const start = reachCurve(line([8, 0], [20, 0]), wall, 'trim') as { a: Vec2; b: Vec2 };
    near(start.a, [10, 0]);
    near(start.b, [20, 0]);
  });

  it('leaves a line that does not reach the boundary alone', () => {
    expect(reachCurve(line([0, 0], [4, 0]), wall, 'trim')).toBeNull();
  });

  it('shortens an arc at the boundary', () => {
    const out = reachCurve(arc([0, 0], 1, 0, Math.PI / 2), { kind: 'line', a: [-2, 0.5], b: [2, 0.5] }, 'trim') as { kind: string; start: number; sweep: number };
    expect(out.kind).toBe('arc');
    // The line y = 0.5 cuts the unit circle at 30 degrees; the shorter stretch, 0 to 30, goes.
    expect(out.start).toBeCloseTo(Math.PI / 6, 9);
    expect(out.sweep).toBeCloseTo(Math.PI / 3, 9);
  });
});

describe('moveEnd', () => {
  it('moves the end nearest the pick to a point on the line, longer or shorter', () => {
    const longer = moveEnd(line([0, 0], [4, 0]), [3.5, 0], [10, 0]) as { a: Vec2; b: Vec2 };
    near(longer.b, [10, 0]);
    const shorter = moveEnd(line([0, 0], [4, 0]), [0.2, 0], [2, 0]) as { a: Vec2; b: Vec2 };
    near(shorter.a, [2, 0]);
    near(shorter.b, [4, 0]);
  });

  it('refuses to turn a line inside out', () => {
    expect(moveEnd(line([0, 0], [4, 0]), [3.5, 0], [-2, 0])).toBeNull();
  });

  it('moves an arc\'s end round its circle', () => {
    const out = moveEnd(arc([0, 0], 1, 0, Math.PI / 2), [0, 1], [-1, 0]) as { start: number; sweep: number };
    expect(out.start).toBeCloseTo(0, 9);
    expect(out.sweep).toBeCloseTo(Math.PI, 9);
  });
});

describe('connectCurve (docs/mercator_line_tools_PRD.md D2, F8)', () => {
  it('runs the nearer end on past an end', () => {
    const out = connectCurve(line([0, 0], [4, 0]), [3.5, 0], [10, 0]) as { a: Vec2; b: Vec2 };
    near(out.a, [0, 0]);
    near(out.b, [10, 0]);
    const before = connectCurve(line([0, 0], [4, 0]), [0.5, 0], [-6, 0]) as { a: Vec2; b: Vec2 };
    near(before.a, [-6, 0]);
    near(before.b, [4, 0]);
  });

  it('cuts back inside the curve, and the part that was clicked stays', () => {
    const past = connectCurve(line([0, 0], [15, 0]), [14, 0], [10, 0]) as { a: Vec2; b: Vec2 };
    near(past.a, [10, 0]);
    near(past.b, [15, 0]);
    const short = connectCurve(line([0, 0], [15, 0]), [2, 0], [10, 0]) as { a: Vec2; b: Vec2 };
    near(short.a, [0, 0]);
    near(short.b, [10, 0]);
  });

  it('leaves a curve that already ends there, and a point that is on no side of it', () => {
    expect(connectCurve(line([0, 0], [4, 0]), [3.5, 0], [4, 0])).toBeNull();
    expect(connectCurve(line([0, 0], [4, 0]), [3.5, 0], [0, 0])).toBeNull();
  });

  it('changes an arc as little as possible: the end it is nearer to runs on', () => {
    const quarter = arc([0, 0], 10, 0, Math.PI / 4);
    const ahead = connectCurve(quarter, [10, 0], [0, 10]) as { start: number; sweep: number };
    expect(ahead.start).toBeCloseTo(0, 9);
    expect(ahead.sweep).toBeCloseTo(Math.PI / 2, 9);
    const behind = connectCurve(quarter, [10, 0], [10, -0.001 * 10]) as { start: number; sweep: number };
    expect(behind.sweep).toBeGreaterThan(Math.PI / 4);
    expect(behind.start).toBeLessThan(0);
  });

  it('cuts an arc back at a point inside it, keeping the clicked part', () => {
    const half = arc([0, 0], 10, 0, Math.PI);
    const kept = connectCurve(half, [0, 10], [0, 10]) as { start: number; sweep: number };
    expect(kept.start).toBeCloseTo(Math.PI / 2, 9);
    expect(kept.sweep).toBeCloseTo(Math.PI / 2, 9);
    const first = connectCurve(half, [10, 0], [0, 10]) as { start: number; sweep: number };
    expect(first.start).toBeCloseTo(0, 9);
    expect(first.sweep).toBeCloseTo(Math.PI / 2, 9);
  });
});
