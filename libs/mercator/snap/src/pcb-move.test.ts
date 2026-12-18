import { mirrorAcross, rotationAbout, translation } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { cell, drive, settle, typed } from './command-drive.testing';
import { CommandSession, type CommandHost, type Modification } from './command-session';
import { mirroredLayers, movePartsCommand, octilinear, partAt, PartMove, tidied, winds, type MoveStart } from './pcb-move';
import type { BoardPart, RouteBoard } from './pcb-route';
import { SelectionSet } from './selection';

// Moving parts (docs/mercator_command_ui_PRD.md D43, S6): which part is pressed, how the tracks on it follow, what is unrouted meanwhile,
// and the command, dragged and clicked.

const rules = { width: 0.3, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3 };
const pad = (id: number, handle: string, net: number, x: number, y: number, layers = 1) => ({ id, handle, net, x, y, w: 1, h: 1, round: true, polygon: [], layers });
const track = (id: number, net: number, points: number[], layer = 0) => ({ id, handle: `T${id}`, layer, net, width: 0.3, points });
const part = (handle: string, name: string, x: number, y: number, reach = 1): BoardPart => ({ handle, name, x, y, box: [x - reach, y - reach, x + reach, y + reach] });

/** Two parts with a track between their pads on net 1, and R2's other pad on net 2, which C1 is on too. */
const board = (over: Partial<RouteBoard> = {}): RouteBoard => ({
  copperCount: 2,
  layer: 0,
  tracks: [track(10, 1, [0, 0, 6, 0, 10, 4])],
  vias: [],
  pads: [pad(1, 'R1', 1, 0, 0), pad(2, 'R2', 1, 10, 4), pad(3, 'R2', 2, 12, 4), pad(4, 'C1', 2, 12, 12)],
  nets: [
    { id: 1, name: 'SIG', ...rules },
    { id: 2, name: 'GND', ...rules },
    { id: 3, name: 'VCC', ...rules },
  ],
  rules,
  parts: [part('R1', 'R1', 0, 0), { handle: 'R2', name: 'R2', x: 11, y: 4, box: [9, 3, 13, 5] }, part('C1', 'C1', 12, 12)],
  grid: 0.5,
  ...over,
});

const moveOf = (over: Partial<RouteBoard> = {}, ...handles: string[]) => new PartMove(board(over), new Set(handles.length === 0 ? ['R2'] : handles));

describe('the part under the pointer', () => {
  it('is the smallest whose box holds it', () => {
    const parts = [part('U1', 'U1', 0, 0, 10), part('C1', 'C1', 3, 3, 1)];
    expect(partAt(parts, [3.5, 3])?.handle).toBe('C1');
    expect(partAt(parts, [-5, 0])?.handle).toBe('U1');
    expect(partAt(parts, [11, 0])).toBeNull();
  });
});

describe('the ways at 45°', () => {
  it('runs the diagonal first or last, and is one run when it is straight', () => {
    expect(octilinear([0, 0], [10, 4], true)).toEqual([4, 4, 10, 4]);
    expect(octilinear([0, 0], [10, 4], false)).toEqual([6, 0, 10, 4]);
    expect(octilinear([0, 0], [5, 0], true)).toEqual([5, 0]);
    expect(octilinear([0, 0], [-3, 3], false)).toEqual([-3, 3]);
  });

  it('has no corner on a straight run and no two at one place', () => {
    expect(tidied([0, 0, 2, 0, 2, 0, 6, 0, 10, 4])).toEqual([0, 0, 6, 0, 10, 4]);
    // Back the way it came is no straight run.
    expect(tidied([0, 0, 5, 0, 2, 0])).toEqual([0, 0, 5, 0, 2, 0]);
  });
});

describe('the tracks of a part that moves', () => {
  it('keep their way as far as they can, and turn gently to the pad', () => {
    const { tracks, lost, unrouted } = moveOf().at(translation(4, 0));
    expect(tracks).toEqual([{ id: 10, handle: 'T10', width: 0.3, points: [0, 0, 6, 0, 10, 4, 14, 4] }].map((item) => ({ ...item, points: expect.any(Array) })));
    const { points } = tracks[0];
    expect(points.slice(0, 2)).toEqual([0, 0]);
    expect(points.slice(-2)).toEqual([14, 4]);
    for (let i = 0; i + 3 < points.length; i += 2) {
      const [dx, dy] = [Math.abs(points[i + 2] - points[i]), Math.abs(points[i + 3] - points[i + 1])];
      expect(Math.min(dx, dy, Math.abs(dx - dy))).toBeLessThan(1e-9);
    }
    expect(lost).toEqual([]);
    // R2's other pad is still to be joined to C1.
    expect(unrouted).toEqual([12, 12, 16, 4]);
  });

  it('are the same where the part stays', () => {
    const odd = board().tracks.map((item) => ({ ...item, points: [0, 0, 3, 1, 10, 4] }));
    expect(moveOf({ tracks: odd }).at(translation(0, 0)).tracks[0].points).toEqual([0, 0, 3, 1, 10, 4]);
  });

  it('follow the pad at their start too, and keep their direction', () => {
    const { tracks } = moveOf({}, 'R1').at(translation(0, -2));
    expect(tracks[0].points.slice(0, 2)).toEqual([0, -2]);
    expect(tracks[0].points.slice(-2)).toEqual([10, 4]);
  });

  it('go along whole when both ends move', () => {
    const { tracks, lost } = moveOf({}, 'R1', 'R2').at(rotationAbout([0, 0], Math.PI / 2));
    expect(lost).toEqual([]);
    expect(tracks[0].points.map((value) => Math.round(value * 1e9) / 1e9 + 0)).toEqual([0, 0, 0, 6, -4, 10]);
  });

  it('go round copper of another net', () => {
    // A wall across the straight ways, open at its top.
    const wall = track(20, 3, [13, -10, 13, 8]);
    const { tracks, lost } = moveOf({ tracks: [...board().tracks, wall] }).at(translation(8, 0));
    expect(lost).toEqual([]);
    const { points } = tracks[0];
    expect(points.slice(-2)).toEqual([18, 4]);
    expect(Math.max(...points.filter((_, i) => i % 2 === 1))).toBeGreaterThan(8);
  });

  it('neither double back nor circle a pad to get there', () => {
    // A way round the end of a wall and back behind it is one; once round a pad is none, and neither is a sharp corner.
    expect(winds([0, 0, 0, 5, 1, 6, 2, 5, 2, 0], 1)).toBe(false);
    expect(winds([0, 0, 4, 0, 4, 4, -1, 4, -1, -3, 8, -3], 1)).toBe(true);
    expect(winds([0, 0, 4, 0, 1, 3], 1)).toBe(true);
    // Two pins whose nets cross once the part is turned: one track follows, the other is for the user.
    const pads = [pad(1, 'J1', 1, 0, 0), pad(2, 'J1', 2, 0, -2.5), pad(3, 'D1', 1, 20, 0), pad(4, 'D1', 2, 22.5, 0)];
    const tracks = [track(10, 1, [0, 0, 20, 0]), track(11, 2, [0, -2.5, 1, -1.5, 21.5, -1.5, 22.5, -0.5, 22.5, 0])];
    const turned = new PartMove(board({ pads, tracks }), new Set(['D1'])).at([0, 1, -1, 0, 30, -26]);
    expect(turned.lost).toEqual(['T11']);
    expect(turned.unrouted).toHaveLength(4);
  });

  it('are taken off when there is no way, and the unrouted line is back', () => {
    const cage = track(20, 3, [14, 0, 22, 0, 22, 8, 14, 8, 14, 0]);
    const { tracks, lost, unrouted } = moveOf({ tracks: [...board().tracks, cage] }).at(translation(8, 0));
    expect(tracks).toEqual([]);
    expect(lost).toEqual(['T10']);
    expect(unrouted).toHaveLength(8);
  });

  it('stay where another track of the net joins them', () => {
    const branch = track(11, 1, [4, 0, 4, -6]);
    const { tracks } = moveOf({ tracks: [...board().tracks, branch] }).at(translation(-9, 6));
    // The run from R1 to the branch is kept, though the way from R1 itself is shorter.
    expect(tracks[0].points).toEqual([0, 0, 4, 0, 4, 7, 1, 10]);
    const cage = track(20, 3, [14, 0, 22, 0, 22, 8, 14, 8, 14, 0]);
    const cut = moveOf({ tracks: [...board().tracks, branch, cage] }).at(translation(8, 0));
    expect(cut.lost).toEqual([]);
    expect(cut.tracks[0].points).toEqual([0, 0, 4, 0]);
  });

  it('are taken off when the part goes to the other side, where a pad on both sides keeps them', () => {
    const over = mirrorAcross([11, 4], [11, 5]);
    expect(mirroredLayers(0b0001, 4)).toBe(0b1000);
    expect(moveOf().at(over).lost).toEqual(['T10']);
    const through = board().pads.map((item) => ({ ...item, layers: 3 }));
    const { tracks, lost } = moveOf({ pads: through }).at(over);
    expect(lost).toEqual([]);
    expect(tracks[0].points.slice(-2)).toEqual([12, 4]);
  });

  it('leave a net with a pour to the worker, and one pin alone has no line', () => {
    expect([...moveOf().nets]).toEqual([1, 2]);
    expect([...moveOf({ poured: [2] }).nets]).toEqual([1]);
    expect([...moveOf({ nets: board().nets.map((net) => (net.id === 2 ? { ...net, free: true } : net)) }).nets]).toEqual([1]);
    expect(moveOf({ poured: [2] }).at(translation(4, 0)).unrouted).toEqual([]);
  });
});

/** The command as the page drives it: the pointer too. */
async function pointed(start: MoveStart | null, steps: ((session: CommandSession) => unknown)[], selected: readonly string[] = [], over: Partial<RouteBoard> = {}) {
  const modified: { name: string; change: Modification }[] = [];
  const said: string[] = [];
  const selection = new SelectionSet();
  const host: CommandHost = {
    draw: () => undefined,
    modify: (name, _, change) => modified.push({ name, change }),
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection,
    say: (message) => said.push(message),
  };
  if (selected.length > 0) selection.apply(selected.map((handle) => ({ handle, cell: 0 })), 'replace');
  const session = new CommandSession('pcbMove', movePartsCommand(start), host);
  const read = (): unknown => session.submit(board(over));
  for (const step of [read, ...steps]) {
    await settle();
    step(session);
  }
  await settle();
  return { ops: modified.map(({ change }) => (change as { op: Record<string, unknown> }).op), said, session, selection };
}

const empty = cell([]);
const click = (at: Vec2) => (session: CommandSession) => session.pick(at, empty);
const release = (at: Vec2) => (session: CommandSession) => session.pick(at, empty, { drag: true });
const press = (key: string) => (session: CommandSession) => expect(session.key(key)).toBe(true);

describe('MOVEPART', () => {
  it('puts a dragged part on the grid, held where it was pressed', async () => {
    const { ops, session } = await pointed({ handles: ['R2'], at: [12.5, 4.5] }, [release([16.6, 4.6])]);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'moveParts', parts: ['R2'], matrix: [1, 0, 0, 1, 4, 0], lost: [] });
    expect((ops[0]['tracks'] as { handle: string }[]).map(({ handle }) => handle)).toEqual(['T10']);
    expect(session.done).toBe(true);
  });

  it('turns with R and goes to the other side with F, each key on its own', async () => {
    const { ops, said } = await pointed({ handles: ['C1'], at: [12, 12] }, [press('r'), press('F'), release([12, 12])]);
    const matrix = (ops[0]['matrix'] as number[]).map((value) => Math.round(value * 1e6) / 1e6 + 0);
    // A quarter turn, then mirrored about the part's own upright axis.
    expect(matrix.slice(0, 4)).toEqual([0, 1, 1, 0]);
    expect(said).toEqual([]);
  });

  it('asks for a part and goes on with the next', async () => {
    const { ops, said, session } = await pointed(null, [click([30, 30]), click([0.2, 0]), click([0.2, -3]), (s) => s.submit(board())]);
    expect(said).toEqual(['pcbMoveNoPart']);
    expect(ops[0]).toMatchObject({ parts: ['R1'], matrix: [1, 0, 0, 1, 0, -3] });
    expect(session.request?.prompt).toBe('pcbMovePick');
  });

  it('moves what is selected, which stays selected, by its origin under the pointer', async () => {
    const { ops, selection, session } = await pointed(null, [click([20, 4])], ['R2', 'C1', 'T10']);
    expect(ops[0]).toMatchObject({ parts: ['R2', 'C1'], matrix: [1, 0, 0, 1, 9, 0] });
    expect(selection.size).toBe(3);
    expect(session.done).toBe(true);
  });

  it('puts the origin at a typed place, off the grid too', async () => {
    const { modified } = await drive(movePartsCommand({ handles: ['C1'], at: [12.4, 12] }), [(s) => s.submit(board()), typed('20.3,11.1')]);
    const { matrix } = (modified[0].change as unknown as { op: { matrix: number[] } }).op;
    expect(matrix.slice(4).map((value) => Math.round(value * 1e6) / 1e6)).toEqual([8.3, -0.9]);
  });

  it('says how many tracks found no way, and that there are no parts', async () => {
    const cage = track(20, 3, [14, 0, 22, 0, 22, 8, 14, 8, 14, 0]);
    const caged = await pointed({ handles: ['R2'], at: [11, 4] }, [release([19, 4])], [], { tracks: [...board().tracks, cage] });
    expect(caged.ops[0]).toMatchObject({ lost: ['T10'], tracks: [] });
    expect(caged.said).toEqual(['pcbMoveUnrouted:1']);
    expect((await pointed(null, [], [], { parts: [] })).said).toEqual(['pcbMoveNoParts']);
  });

  it('shows the tracks and the unrouted lines under way', async () => {
    const { session } = await pointed({ handles: ['R2'], at: [11, 4] }, []);
    expect(session.request?.unrouted).toEqual(new Set([1, 2]));
    const drafts = session.request!.preview!([15, 4]);
    expect(drafts.filter(({ kind }) => kind === 'line')).toEqual([{ kind: 'line', from: [12, 12], to: [16, 4] }]);
    expect(drafts.filter(({ kind }) => kind === 'polyline').length).toBeGreaterThan(1);
  });
});

// A time says something on an idle machine alone, and nothing under CI's coverage: MERCATOR_BENCH=1, as S7's and the router's.
describe.runIf(process.env['MERCATOR_BENCH'] === '1')('S6: is it fast enough to follow the pointer?', () => {
  const pads = Array.from({ length: 64 }, (_, i) => pad(100 + i, 'U1', 10 + i, i % 32, i < 32 ? 0 : 20));
  const own = pads.map((item, i) => {
    const down = i < 32 ? -1 : 1;
    return track(1000 + i, item.net, [item.x, item.y, item.x, item.y + 4 * down, item.x + 30, item.y + 34 * down]);
  });
  const others = Array.from({ length: 2000 }, (_, i) => track(5000 + i, 500 + i, [-200 + (i % 50) * 8, 80 + Math.floor(i / 50) * 4, -194 + (i % 50) * 8, 80 + Math.floor(i / 50) * 4]));
  const each = (walls: RouteBoard['tracks'], budget?: number): { ms: number; lost: number } => {
    const tracks = [...own, ...others, ...walls];
    const move = new PartMove({ ...board(), pads, tracks, nets: [...new Set([...pads, ...tracks].map(({ net }) => net))].map((id) => ({ id, ...rules })), parts: [] }, new Set(['U1']));
    let lost = 0;
    const started = performance.now();
    for (let i = 1; i <= 10; i++) lost = move.at(translation(i * 0.5, i * 0.25), budget).lost.length;
    return { ms: (performance.now() - started) / 10, lost };
  };

  it('works out a place of a 64-pad part among 2,000 tracks', () => {
    const free = each([]);
    // Posts between the pads' legs, which the straight ways run into.
    const posts = Array.from({ length: 31 }, (_, i) => track(9000 + i, 9000 + i, [12.5 + i, -3, 12.5 + i, -2.9]));
    const walked = each(posts);
    const framed = each(posts, 12);
    expect(free.ms).toBeLessThan(150);
    expect(framed.ms).toBeLessThan(250);
  });
});
