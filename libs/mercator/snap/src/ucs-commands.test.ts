import { CommandRegistry, type Ucs } from '@mintplayer/mercator-core';
import type { Draft } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { cell, drive, near, typed } from './command-drive.testing';
import { DRAFTING_COMMANDS } from './drafting-commands';
import { MODIFY_COMMANDS } from './modify-commands';
import { NODE_COMMANDS } from './node-commands';
import { ORGANISE_COMMANDS } from './organise-commands';
import { SELECTION_COMMANDS } from './selection-commands';
import { UCS_COMMANDS } from './ucs-commands';

// The coordinate systems (styles PRD D37, D8, M8): the UCS commands, and every point-entry path of the library under a
// turned system. The app's own paths are listed in the api notes of this milestone.

const draft = (id: string) => DRAFTING_COMMANDS.find((c) => c.id === id)!.run;
const ucsCommand = (id: string) => UCS_COMMANDS.find((c) => c.id === id)!.run;

// X runs along world +y: a quarter turn, origin (10, 20).
const quarter: Ucs = { name: 'Q', origin: [10, 20], angle: Math.PI / 2 };
const lineOf = (drafts: readonly Draft[]) => drafts[0] as Extract<Draft, { kind: 'line' }>;

describe('the UCS commands (D37)', () => {
  it('give every name to one command, beside the others', () => {
    expect(() => new CommandRegistry([DRAFTING_COMMANDS, MODIFY_COMMANDS, SELECTION_COMMANDS, ORGANISE_COMMANDS, NODE_COMMANDS, UCS_COMMANDS].flat())).not.toThrow();
  });

  it('Origin: one point moves the origin and keeps the axes', async () => {
    const { ops } = await drive(ucsCommand('ucs'), [typed('3,4'), typed('')], quarter);
    // The point is typed in the current system: (3, 4) there is (6, 23) in the world.
    expect(ops).toEqual([{ kind: 'ucs', ucs: { name: null, origin: [6, 23], angle: Math.PI / 2 }, temporary: false }]);
  });

  it('Origin: a second point on the X axis turns it too', async () => {
    const { ops } = await drive(ucsCommand('ucs'), [typed('3,4'), typed('3,10')]);
    expect(ops).toHaveLength(1);
    const op = ops[0] as Extract<(typeof ops)[number], { kind: 'ucs' }>;
    near(op.ucs.origin, [3, 4]);
    expect(op.ucs.angle).toBeCloseTo(Math.PI / 2, 12);
    expect(op.temporary).toBe(false);
  });

  it('Origin: two points that coincide make no system', async () => {
    const { ops, said } = await drive(ucsCommand('ucs'), [typed('3,4'), typed('3,4')]);
    expect(ops).toEqual([]);
    expect(said).toEqual(['noUcs']);
  });

  it('Object: a line puts the origin at the end nearer the pick and the X axis along it', async () => {
    const ctx = cell([[0, 0, 10, 10]]);
    const { ops } = await drive(ucsCommand('ucs'), [typed('OB'), (s) => s.pick([9, 9.02], ctx)]);
    const op = ops[0] as Extract<(typeof ops)[number], { kind: 'ucs' }>;
    near(op.ucs.origin, [10, 10]);
    expect(op.ucs.angle).toBeCloseTo((5 * Math.PI) / 4, 9);
  });

  it('Object: a circle puts the origin at its centre and the X axis through the pick', async () => {
    const ctx = cell([], [[5, 5, 2]]);
    const { ops } = await drive(ucsCommand('ucs'), [typed('OB'), (s) => s.pick([5, 7.01], ctx)]);
    const op = ops[0] as Extract<(typeof ops)[number], { kind: 'ucs' }>;
    near(op.ucs.origin, [5, 5]);
    expect(op.ucs.angle).toBeCloseTo(Math.PI / 2, 2);
  });

  it('Named: save, restore and delete by name', async () => {
    const save = await drive(ucsCommand('ucs'), [typed('NA'), typed('S'), typed('Plot A')]);
    expect(save.ops).toEqual([{ kind: 'ucsSave', name: 'Plot A' }]);
    const restore = await drive(ucsCommand('ucs'), [typed('NA'), typed('R'), typed('Plot A')]);
    expect(restore.ops).toEqual([{ kind: 'ucsRestore', name: 'Plot A' }]);
    const gone = await drive(ucsCommand('ucs'), [typed('NA'), typed('D'), typed('Plot A')]);
    expect(gone.ops).toEqual([{ kind: 'ucsDelete', name: 'Plot A' }]);
  });

  it('World, by option or by Enter, and Previous', async () => {
    expect((await drive(ucsCommand('ucs'), [typed('W')])).ops).toEqual([{ kind: 'ucsWorld' }]);
    expect((await drive(ucsCommand('ucs'), [typed('')])).ops).toEqual([{ kind: 'ucsWorld' }]);
    expect((await drive(ucsCommand('ucs'), [typed('P')])).ops).toEqual([{ kind: 'ucsPrevious' }]);
    expect((await drive(ucsCommand('ucsWorld'), [])).ops).toEqual([{ kind: 'ucsWorld' }]);
    expect((await drive(ucsCommand('ucsPrevious'), [])).ops).toEqual([{ kind: 'ucsPrevious' }]);
  });

  it('the temporary system is never saved, and needs both points', async () => {
    const { ops } = await drive(ucsCommand('ucsTemporary'), [typed('1,1'), typed('1,5')]);
    const op = ops[0] as Extract<(typeof ops)[number], { kind: 'ucs' }>;
    expect(op.temporary).toBe(true);
    expect(op.ucs.name).toBeNull();
    // Enter after the origin is not an answer: the X axis point is asked for.
    const waiting = await drive(ucsCommand('ucsTemporary'), [typed('1,1'), (s) => expect(s.enter()).toBe(false), (s) => s.escape()]);
    expect(waiting.ops).toEqual([]);
  });
});

describe('every point-entry path under a turned system (M8, D37)', () => {
  it('typed absolute coordinates are the system\'s', async () => {
    const { drawn } = await drive(draft('line'), [typed('5,0'), typed('5,3'), typed('')], quarter);
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [10, 25, 7, 25]);
  });

  it('typed relative coordinates turn with it', async () => {
    const { drawn } = await drive(draft('line'), [typed('0,0'), typed('@2,0'), typed('')], quarter);
    near([...lineOf(drawn[0]).to], [10, 22]);
  });

  it('typed polar coordinates count their bearing from its Y axis, as a turn from its X axis', async () => {
    const { drawn } = await drive(draft('line'), [typed('0,0'), typed('@4<90'), typed('')], quarter);
    near([...lineOf(drawn[0]).to], [10, 24]);
  });

  it('a lone distance runs towards the cursor, whatever the system', async () => {
    const ctx = cell([], [], {});
    const { drawn } = await drive(draft('line'), [typed('0,0'), (s) => s.hover([40, 20], ctx), typed('5'), typed('')], quarter);
    near([...lineOf(drawn[0]).to], [15, 20]);
  });

  it('a turn typed at an angle prompt is counted from its X axis, a pick is the world\'s', async () => {
    const { ops } = await drive(draft('text'), [typed('0,0'), typed('2'), typed('30'), typed('Hi')], quarter);
    expect(ops[0]).toMatchObject({ kind: 'text', rotation: Math.PI / 2 + Math.PI / 6 });
    const picked = await drive(draft('text'), [typed('0,0'), typed('2'), (s) => s.pick([100, 20], cell([]) ), typed('Hi')], quarter);
    expect((picked.ops[0] as { rotation: number }).rotation).toBeCloseTo(0, 9);
  });

  it('ortho follows the system\'s axes', async () => {
    const ctx = cell([], [], { ortho: true });
    const { session } = await drive(draft('line'), [
      typed('0,0'),
      (s) => {
        // From the origin (10, 20), further up the screen than across: along X of the system.
        s.hover([11, 29], ctx);
        near(s.cursor!.point, [10, 29]);
        s.hover([19, 21], ctx);
        near(s.cursor!.point, [19, 20]);
        s.escape();
      },
    ], quarter);
    expect(session.done).toBe(true);
  });

  it('polar tracking counts its increments from the system\'s X axis', async () => {
    const ctx = cell([], [], { polar: true, increment: Math.PI / 4 });
    await drive(draft('line'), [
      typed('0,0'),
      (s) => {
        // 38 degrees from world X is -52 from the system's X axis, whose nearest ray is -45: world 45.
        const world = (38 * Math.PI) / 180;
        s.hover([10 + 10 * Math.cos(world), 20 + 10 * Math.sin(world)], ctx);
        const angle = Math.atan2(s.cursor!.point[1] - 20, s.cursor!.point[0] - 10);
        expect(angle).toBeCloseTo(Math.PI / 4, 9);
        expect(s.cursor!.guide?.kind).toBe('polar');
        s.escape();
      },
    ], quarter);
  });

  it('the grid snap runs along its axes, from its origin', async () => {
    const ctx = cell([], [], { gridSnap: true, snapSpacing: 5 });
    await drive(draft('line'), [
      (s) => {
        s.hover([14.8, 25.2], ctx);
        near(s.cursor!.point, [15, 25]);
        s.escape();
      },
    ], quarter);
  });

  it('RECTANG runs along its axes', async () => {
    const { drawn } = await drive(draft('rectangle'), [typed('0,0'), typed('@4,3')], quarter);
    const polyline = drawn[0][0] as Extract<Draft, { kind: 'polyline' }>;
    near(polyline.vertices.flat(), [10, 20, 0, 10, 24, 0, 7, 24, 0, 7, 20, 0]);
  });

  it('RECTANG without a system is the world\'s', async () => {
    const { drawn } = await drive(draft('rectangle'), [typed('0,0'), typed('@4,3')]);
    const polyline = drawn[0][0] as Extract<Draft, { kind: 'polyline' }>;
    near(polyline.vertices.flat(), [0, 0, 0, 4, 0, 0, 4, 3, 0, 0, 3, 0]);
  });

  it('PAR and PERP\'s typed starts and lengths are the system\'s coordinates and the world\'s directions', async () => {
    const ctx = cell([[0, 0, 10, 0]]);
    const { drawn } = await drive(draft('parallel'), [(s) => s.pick([5, 0.02], ctx), typed('1,0'), (s) => s.hover([10, 0], ctx), typed('2')], quarter);
    // Start (1, 0) in the system is (10, 21); the line runs along the picked line, which is world x.
    near([...lineOf(drawn[0]).from, ...lineOf(drawn[0]).to], [10, 21, 12, 21]);
  });
});
