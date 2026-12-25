import type { Draft } from '@mintplayer/mercator-cad';
import { randomOf, type FoundShape } from '@mintplayer/mercator-fit';
import { describe, expect, it } from 'vitest';
import { cell, settle } from './command-drive.testing';
import { CommandSession, type CommandHost } from './command-session';
import { POINT_COMMANDS } from './point-commands';
import { SelectionSet } from './selection';
import { distanceToFound, draftOfFound, STRIP_POINTS_DIALOG, type StripPoints } from './strip-commands';

// FINDLINES and FITLINE (docs/mercator_3d_views_PRD.md D45, D48).

const line = (y: number, doubtful = false): FoundShape => ({ kind: 'line', from: [0, y], to: [4, y], length: 4, points: 500, rms: 0.0021, covered: 1, doubtful });
const arc: FoundShape = { ...line(0), kind: 'arc', from: [12, 0], to: [10, 2], arc: { center: [10, 0], radius: 2, start: 0, sweep: Math.PI / 2 } };
const some: StripPoints = { x: [0, 1], y: [0, 0] };

function start(id: string, found: readonly FoundShape[] = [], more: Partial<CommandHost> = {}) {
  const drawn: [string, readonly Draft[]][] = [];
  const said: string[] = [];
  const host: CommandHost = {
    draw: (name, drafts) => void drawn.push([name, drafts]),
    modify: () => undefined,
    undo: () => undefined,
    changed: () => undefined,
    last: null,
    selection: new SelectionSet(),
    say: (message) => void said.push(message),
    findLines: () => ({ result: Promise.resolve(found), stop: () => undefined, drop: () => undefined }),
    ...more,
  };
  const session = new CommandSession(id, POINT_COMMANDS.find((command) => command.id === id)!.run, host);
  const answer = async (points: StripPoints | null = some): Promise<void> => {
    await settle();
    expect(session.request).toMatchObject({ kind: 'dialog', dialog: STRIP_POINTS_DIALOG });
    session.submit(points);
    await settle();
  };
  const pick = async (x: number, y: number): Promise<void> => {
    session.pick([x, y], cell([]));
    await settle();
  };
  return { session, drawn, said, answer, pick };
}

const typed = (session: CommandSession, text: string): boolean => session.type(text, () => null);

describe('FINDLINES', () => {
  it('shows what is found, with the doubtful ones left out, and draws those that are taken as one step', async () => {
    const { session, drawn, said, answer, pick } = start('findLines', [line(0), line(1), line(2, true)]);
    await answer();
    expect(session.request).toMatchObject({ kind: 'point', prompt: 'findLinesFound', fills: ['2', '3'], review: true });
    expect(session.request!.shown!.map(({ found, drafts }) => [found, drafts.length])).toEqual([
      [{ taken: false, doubtful: true }, 1],
      [{ taken: true, doubtful: false }, 2],
    ]);
    // A click leaves one out, and another takes one in; one beside them all does nothing.
    await pick(2, 1.00001);
    await pick(2, 2);
    await pick(2, 1.5);
    expect(session.request?.fills).toEqual(['2', '3']);
    expect(said).toEqual(['findLinesOne:500:2.1', 'findLinesOne:500:2.1']);
    session.enter();
    await settle();
    expect(drawn).toEqual([['findLines', [draftOfFound(line(0)), draftOfFound(line(2))]]]);
    expect(session.done).toBe(true);
  });

  it('takes all of them, only the sure ones, or none', async () => {
    const { session, drawn, answer } = start('findLines', [line(0), line(2, true)]);
    await answer();
    typed(session, 'A');
    await settle();
    expect(session.request?.fills).toEqual(['2', '2']);
    typed(session, 'S');
    await settle();
    expect(session.request?.fills).toEqual(['1', '2']);
    typed(session, 'D');
    await settle();
    expect(session.done).toBe(true);
    expect(drawn).toEqual([]);
  });

  it('says so when the drawing has no strip, and when nothing is found', async () => {
    const none = start('findLines');
    await none.answer(null);
    expect([none.said, none.session.done]).toEqual([['stripNone'], true]);
    const nothing = start('findLines');
    await nothing.answer();
    expect([nothing.said, nothing.session.done]).toEqual([['findLinesNothing'], true]);
  });

  it('asks about what it has when it is stopped', async () => {
    let end: (found: readonly FoundShape[]) => void = () => undefined;
    const result = new Promise<readonly FoundShape[]>((resolve) => (end = resolve));
    const { session, answer } = start('findLines', [], { findLines: () => ({ result, stop: () => end([line(0)]), drop: () => undefined }) });
    await answer();
    expect(session.request).toMatchObject({ kind: 'choice', prompt: 'findLinesRunning', review: true });
    session.enter();
    await settle();
    expect(session.request).toMatchObject({ kind: 'point', fills: ['1', '1'] });
  });
});

describe('FITLINE', () => {
  const random = randomOf(6);
  const wall: StripPoints = { x: Array.from({ length: 500 }, () => random() * 4), y: Array.from({ length: 500 }, () => 1 + (random() - 0.5) * 0.004) };

  it('lays a line through the points along a stroke, and asks for the next', async () => {
    const { session, drawn, said, answer, pick } = start('fitLine');
    await answer(wall);
    await pick(0.5, 1.02);
    await pick(3.5, 0.98);
    const [[name, [draft]]] = drawn;
    expect(name).toBe('fitLine');
    if (draft.kind !== 'line') throw new Error(draft.kind);
    for (const end of [draft.from, draft.to]) expect(Math.abs(end[1] - 1)).toBeLessThan(0.002);
    expect(said[0]).toMatch(/^fitLineDone:\d+:1\.\d$/);
    expect(session.request?.prompt).toBe('fitLineFrom');
    session.enter();
    await settle();
    expect(session.done).toBe(true);
  });

  it('lays an arc after its option, and says when there are no points', async () => {
    const bay: StripPoints = { x: Array.from({ length: 300 }, (_, i) => 2 * Math.cos(i / 100)), y: Array.from({ length: 300 }, (_, i) => 2 * Math.sin(i / 100)) };
    const { session, drawn, said, answer, pick } = start('fitLine');
    await answer(bay);
    typed(session, 'A');
    await settle();
    await pick(2, 0.01);
    await pick(0, 2);
    await pick(1.42, 1.42);
    expect(drawn[0][1][0]).toMatchObject({ kind: 'arc', center: [expect.closeTo(0, 3), expect.closeTo(0, 3)], radius: expect.closeTo(2, 3) });
    typed(session, 'L');
    await settle();
    await pick(5, 5);
    await pick(6, 5);
    expect(said[said.length - 1]).toBe('fitLineNothing');
  });
});

describe('STRIPCOPY and STRIPREMOVE', () => {
  it('copy what was selected, and take the points away without asking for shapes', async () => {
    const changes: unknown[] = [];
    const selection = new SelectionSet();
    selection.apply([{ handle: '2A', cell: null } as unknown as Parameters<SelectionSet['apply']>[0][number]], 'replace');
    const more = { selection, modify: (name: string, shapes: readonly unknown[], change: unknown) => void changes.push([name, shapes.length, change]) };
    start('stripCopy', [], more);
    await settle();
    start('stripRemove', [], more);
    await settle();
    expect(changes).toEqual([['stripCopy', 1, { kind: 'stripCopy' }], ['stripRemove', 0, { kind: 'stripRemove' }]]);
  });
});

describe('SIDEVIEW', () => {
  it('asks for a line and a depth, and copies what was selected', async () => {
    const changes: unknown[] = [];
    const selection = new SelectionSet();
    const shape = { handle: '2A', cell: null } as unknown as Parameters<SelectionSet['apply']>[0][number];
    selection.apply([shape], 'replace');
    const { session, pick } = start('sideView', [], { selection, modify: (name, shapes, change) => void changes.push([name, shapes.length, change]) });
    await settle();
    await pick(1, 2);
    await pick(5, 2);
    typed(session, '3');
    await settle();
    expect(changes).toEqual([['sideView', 1, { kind: 'sideView', from: [1, 2], to: [5, 2], depth: 3 }]]);
  });
});

describe('what is found', () => {
  it('is drawn as a line, an arc or a circle, and knows how far a place is from it', () => {
    expect(draftOfFound(arc)).toEqual({ kind: 'arc', center: [10, 0], radius: 2, start: 0, end: Math.PI / 2 });
    expect(draftOfFound({ ...arc, arc: { ...arc.arc!, sweep: 2 * Math.PI } })).toEqual({ kind: 'circle', center: [10, 0], radius: 2 });
    expect([distanceToFound([2, 0.5], line(0)), distanceToFound([7, 4], line(0)), distanceToFound([11, 0], line(0))]).toEqual([0.5, 5, 7]);
    expect(distanceToFound([10 + Math.SQRT2, Math.SQRT2], arc)).toBeCloseTo(0, 9);
    expect(distanceToFound([10, -2], arc)).toBeCloseTo(Math.hypot(2, 2), 9);
  });
});
