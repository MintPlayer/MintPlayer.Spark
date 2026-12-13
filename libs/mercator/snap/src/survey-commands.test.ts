import type { Draft } from '@mintplayer/mercator-cad';
import { WORLD_UCS, type Ucs } from '@mintplayer/mercator-core';
import { describe, expect, it } from 'vitest';
import { CommandSession, type CommandHost, type CommandRun } from './command-session';
import { cell, degrees, drive, near, settle, typed } from './command-drive.testing';
import { SelectionSet } from './selection';
import { SURVEY_COMMANDS } from './survey-commands';

// The surveyor's constructions (surveying PRD D20), driven as the page drives them: typed points, bearings and distances.
// Invented coordinates, at Lambert magnitudes.

const X = 150_000;
const Y = 170_000;
const run = (id: string): CommandRun => (SURVEY_COMMANDS.find((c) => c.id === id) as { run: CommandRun }).run;
const at = (x: number, y: number) => `${X + x},${Y + y}`;
const points = (drawn: readonly (readonly Draft[])[]) => drawn.map((d) => (d[0] as unknown as { at: [number, number] }).at);
const enter = typed('');

describe('the surveying constructions (D20)', () => {
  it('lists them in the survey group, under names no other command has', () => {
    expect(SURVEY_COMMANDS.map((c) => c.id)).toHaveLength(7);
    expect(new Set(SURVEY_COMMANDS.map((c) => c.group))).toEqual(new Set(['survey']));
  });

  it('makes a polar point from a bearing and a distance, until Enter', async () => {
    const { drawn } = await drive(run('surveyPolar'), [typed(at(0, 0)), typed('90'), typed('10'), typed(at(0, 0)), typed('0'), typed('2.5'), enter]);
    const [a, b] = points(drawn);
    near(a, [X + 10, Y]);
    near(b, [X, Y + 2.5]);
  });

  it('turns an angle clockwise from the direction to a reference point', async () => {
    // The reference is east; 90° clockwise from it is south.
    const { drawn } = await drive(run('surveyPolar'), [typed(at(0, 0)), typed('r'), typed(at(5, 0)), typed('90'), typed('4'), enter]);
    near(points(drawn)[0], [X, Y - 4]);
  });

  it('keeps the turn of a coordinate system out of an angle from a reference', async () => {
    const turned: Ucs = { ...WORLD_UCS, origin: [X, Y], angle: Math.PI / 6 };
    // The station is the system's origin and the reference lies on its X axis: 90° clockwise from that is its Y axis, backwards.
    const { drawn } = await drive(run('surveyPolar'), [typed('0,0'), typed('r'), typed('5,0'), typed('90'), typed('4'), enter], turned);
    near(points(drawn)[0], [X + 4 * Math.sin(Math.PI / 6), Y - 4 * Math.cos(Math.PI / 6)]);
  });

  it('crosses two bearings, and asks the second again when they are parallel', async () => {
    const { drawn, said } = await drive(run('surveyIntersectBearings'), [typed(at(0, 0)), typed('45'), typed(at(10, 0)), typed('45'), typed('315'), enter]);
    expect(said).toEqual(['surveyParallel']);
    near(points(drawn)[0], [X + 5, Y + 5]);
  });

  it('crosses two distances: the nearest to the click, or the other by the option', async () => {
    const context = cell([]);
    const steps = (finish: (s: CommandSession) => unknown) => [typed(at(0, 0)), typed('5'), typed(at(6, 0)), typed('5'), finish];
    const nearest = await drive(run('surveyIntersectDistances'), [...steps((s) => s.pick([X + 3, Y + 10], context)), enter]);
    near(points(nearest.drawn)[0], [X + 3, Y + 4]);
    const other = await drive(run('surveyIntersectDistances'), [...steps((s) => expect(s.type('o', degrees)).toBe(true)), (s) => s.pick([X + 3, Y + 10], context), enter]);
    near(points(other.drawn)[0], [X + 3, Y - 4]);
  });

  it('says so when two distances do not meet, and goes on', async () => {
    const { drawn, said } = await drive(run('surveyIntersectDistances'), [typed(at(0, 0)), typed('1'), typed(at(6, 0)), typed('1'), typed('6'), enter, enter]);
    expect(said).toEqual(['surveyNoMeeting']);
    expect(points(drawn)[0][0]).toBeCloseTo(X + 1 / 12, 6);
  });

  it('takes a lone solution at once when the circles touch', async () => {
    const { drawn } = await drive(run('surveyIntersectDistances'), [typed(at(0, 0)), typed('3'), typed(at(6, 0)), typed('3'), enter]);
    near(points(drawn)[0], [X + 3, Y]);
  });

  it('crosses a bearing and a distance', async () => {
    const context = cell([]);
    const { drawn } = await drive(run('surveyIntersectBearingDistance'), [typed(at(0, 0)), typed('0'), typed(at(5, 100)), typed('13'), (s) => s.pick([X, Y + 120], context), enter]);
    near(points(drawn)[0], [X, Y + 112]);
  });

  it('drops feet on one line, several in a row', async () => {
    const { drawn } = await drive(run('surveyPerpendicularFoot'), [typed(at(0, 0)), typed(at(10, 10)), typed(at(10, 0)), typed(at(0, 4)), enter]);
    const [a, b] = points(drawn);
    near(a, [X + 5, Y + 5]);
    near(b, [X + 2, Y + 2]);
  });

  it('measures stations and offsets on one line, the offset to the right until Left', async () => {
    // The line runs north from the origin.
    const { drawn } = await drive(run('surveyStation'), [typed(at(0, 0)), typed(at(0, 100)), typed('30'), typed('2'), typed('40'), typed('l'), typed('2'), typed('50'), enter, enter]);
    const [a, b, c] = points(drawn);
    near(a, [X + 2, Y + 30]);
    near(b, [X - 2, Y + 40]);
    // Enter at the offset is 0, and the side holds.
    near(c, [X, Y + 50]);
  });

  it('makes no point for the inverse, and hands the page its numbers', async () => {
    const { drawn, ops } = await drive(run('surveyInverse'), [typed(at(0, 0)), typed(at(3, 4)), enter]);
    expect(drawn).toEqual([]);
    expect(ops).toEqual([{ kind: 'inverse', from: [X, Y], to: [X + 3, Y + 4], distance: expect.closeTo(5, 9), bearing: expect.closeTo(Math.atan2(3, 4), 9), dx: 3, dy: 4 }]);
  });

  it('makes a numbered survey point where points have numbers', async () => {
    const drawn: Draft[][] = [];
    const host: CommandHost = { draw: (_, d) => drawn.push([...d]), modify: () => undefined, undo: () => undefined, changed: () => undefined, last: null, selection: new SelectionSet(), surveyPoints: () => true };
    const session = new CommandSession('test', run('surveyPolar'), host);
    for (const step of [typed(at(0, 0)), typed('0'), typed('1'), enter]) {
      await settle();
      step(session);
    }
    await session.ended;
    expect(drawn[0][0]).toMatchObject({ kind: 'point', survey: { number: null, code: '', height: null } });
  });

  it('ends quietly on Enter at the first prompt', async () => {
    for (const c of SURVEY_COMMANDS) {
      const { drawn, said } = await drive(c.run, [enter]);
      expect(drawn).toEqual([]);
      expect(said).toEqual([]);
    }
  });
});
