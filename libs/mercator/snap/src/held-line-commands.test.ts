import type { Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { cell, drive, near, typed } from './command-drive.testing';
import { DRAFTING_COMMANDS } from './drafting-commands';

// PAR, PERP and Draw parallel, Pythagoras' way (styles PRD D40, D41, D12), driven as the page drives them.

const run = (id: string) => DRAFTING_COMMANDS.find((c) => c.id === id)!.run;
const lineOf = (drafts: readonly Draft[]) => drafts[0] as Extract<Draft, { kind: 'line' }>;

// '1': the reference, along x. '2': a vertical line crossing it at (3, 0).
const lines = [
  [0, 0, 10, 0],
  [3, -5, 3, 5],
] as const;

describe('PAR, Pythagoras\' way (D40)', () => {
  it('a start on a line offers the perpendicular distance first, then the two distances (D9, D10)', async () => {
    const ctx = cell(lines);
    let fields: readonly string[] = [];
    let first = '';
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([5, 0.02], ctx),
      (s) => {
        s.hover([3.02, 2], ctx);
        fields = s.panel()!.fields.map((f) => f.field);
        first = s.panel()!.first;
        // Two clicks: the click on the line holds the start, D typed moves it: 4 from the reference, on the vertical line.
        s.pick([3.02, 2], ctx);
        expect(s.panel()!.held).toBe(true);
        expect(s.typePanel('perpendicular', '4')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      (s) => {
        s.hover([9, 4.5], ctx);
        expect(s.cursor?.point).toEqual([9, 4]);
        expect(s.type('5', () => null)).toBe(true);
      },
    ]);
    expect(fields).toEqual(['perpendicular', 'near', 'far']);
    expect(first).toBe('perpendicular');
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [3, 4, 8, 4]);
  });

  it('the other fields count from the line\'s ends', async () => {
    const ctx = cell(lines);
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([5, 0.02], ctx),
      (s) => {
        s.hover([3.02, 4], ctx);
        // 1 from the nearer end, (3, 5): (3, 4).
        s.pick([3.02, 4], ctx);
        expect(s.typePanel('near', '1')).toBe(true);
        expect(s.enter()).toBe(true);
      },
      (s) => s.type('2', () => null),
    ]);
    near([...lineOf(drawn[0]).from], [3, 4]);
  });

  it('a lone number at a start on a line is the perpendicular distance', async () => {
    const ctx = cell(lines);
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([5, 0.02], ctx),
      (s) => {
        s.hover([3.02, 2], ctx);
        expect(s.type('2', () => null)).toBe(true);
      },
      (s) => s.type('1', () => null),
    ]);
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [3, 2, 4, 2]);
  });

  it('has no fields away from a line', async () => {
    const ctx = cell(lines);
    let panel: unknown = 'x';
    await drive(run('parallel'), [
      (s) => s.pick([5, 0.02], ctx),
      (s) => {
        s.hover([6, 3], ctx);
        panel = s.panel();
        s.escape();
      },
    ]);
    expect(panel).toBeNull();
  });

  it('the end takes the first line it meets, with an intersection marker', async () => {
    const ctx = cell(lines);
    let marked: string | undefined;
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([5, 0.02], ctx),
      typed('0,2'),
      (s) => {
        s.hover([3.02, 2.03], ctx);
        marked = s.cursor?.snap?.kind;
        s.pick([3.02, 2.03], ctx);
      },
    ]);
    expect(marked).toBe('intersection');
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [0, 2, 3, 2]);
  });

  it('a length typed runs towards the cursor, or the other way when negative', async () => {
    const ctx = cell(lines);
    const { drawn } = await drive(run('parallel'), [(s) => s.pick([5, 0.02], ctx), typed('0,2'), (s) => s.hover([1, 7], ctx), typed('-3')]);
    near([...lineOf(drawn[0]).to], [-3, 2]);
  });

  it('on a circle draws a tangent from the start, the one the cursor is nearer', async () => {
    const ctx = cell([], [[0, 0, 1]]);
    const { drawn } = await drive(run('parallel'), [
      (s) => s.pick([1, 0.02], ctx),
      typed('2,0'),
      (s) => {
        s.hover([-1, 1], ctx);
        expect(s.type('3', () => null)).toBe(true);
      },
    ]);
    // The tangents from (2, 0) leave at 150 and 210 degrees; the cursor is up and to the left.
    near([...lineOf(drawn[0]).to], [2 - 3 * Math.cos(Math.PI / 6), 1.5]);
  });

  it('says so when no tangent can be drawn from inside the circle', async () => {
    const ctx = cell([], [[0, 0, 5]]);
    const { drawn, said } = await drive(run('parallel'), [(s) => s.pick([5, 0.02], ctx), typed('1,1')]);
    expect(drawn).toEqual([]);
    expect(said).toEqual(['noHeldLine']);
  });
});

describe('PERP, Pythagoras\' way (D40)', () => {
  it('holds the end perpendicular to the reference and drops it on the line it meets', async () => {
    const ctx = cell(lines);
    const { drawn } = await drive(run('perpendicular'), [(s) => s.pick([5, 0.02], ctx), typed('6,3'), (s) => s.pick([6.04, 0.03], ctx)]);
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [6, 3, 6, 0]);
  });

  it('on a circle runs along a radius', async () => {
    const ctx = cell([], [[0, 0, 1]]);
    const { drawn } = await drive(run('perpendicular'), [(s) => s.pick([1, 0.02], ctx), typed('3,0'), (s) => s.hover([5, 2], ctx), typed('1')]);
    near([...lineOf(drawn[0]).to], [4, 0]);
  });

  it('measures the station distance from a circle', async () => {
    const ctx = cell([[8, -10, 8, 10]], [[0, 0, 5]]);
    const { drawn } = await drive(run('perpendicular'), [
      (s) => s.pick([5, 0.02], ctx),
      (s) => {
        s.hover([8.02, 0.5], ctx);
        s.pick([8.02, 0.5], ctx);
        expect(s.typePanel('perpendicular', '3')).toBe(true);
        expect(s.placeHeld()).toBe(true);
      },
      typed('2'),
    ]);
    near([...lineOf(drawn[0]).from], [8, 0]);
  });
});

describe('Draw parallel (D41)', () => {
  it('holds LINE to the picked line\'s direction until the command ends', async () => {
    const ctx = cell([[0, 0, 10, 10]], [], {});
    const { drawn, session } = await drive(run('drawParallel'), [
      (s) => s.pick([5, 5.02], ctx),
      typed(''),
      typed('0,5'),
      (s) => {
        s.hover([6, 8], ctx);
        // The line through (0, 5) at 45 degrees, the cursor projected on it.
        near(s.cursor!.point, [4.5, 9.5]);
        expect(s.cursor?.guide?.kind).toBe('lock');
        s.pick([6, 8], ctx);
      },
      (s) => {
        s.hover([4.5, 12], ctx);
        s.pick([4.5, 12], ctx);
      },
      (s) => s.enter(),
    ]);
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [0, 5, 4.5, 9.5]);
    near([...lineOf(drawn[1]).from], [4.5, 9.5]);
    // Held to the same direction through the second segment: it climbs at 45 degrees too.
    const second = lineOf(drawn[1]);
    expect(second.to[1] - second.from[1]).toBeCloseTo(second.to[0] - second.from[0], 9);
    expect(session.done).toBe(true);
  });

  it('can draw a polyline instead', async () => {
    const ctx = cell([[0, 0, 10, 0]], [], {});
    const { drawn } = await drive(run('drawParallel'), [(s) => s.pick([5, 0.02], ctx), typed('PL'), typed('0,3'), typed('@2,0'), typed('@3,0'), typed('')]);
    expect(drawn).toHaveLength(1);
    expect(drawn[0][0].kind).toBe('polyline');
  });

  it('refuses an arc', async () => {
    const ctx = cell([], [[0, 0, 1]]);
    const { said } = await drive(run('drawParallel'), [(s) => s.pick([1, 0.02], ctx), (s) => s.escape()]);
    expect(said).toEqual(['notALine']);
  });
});
