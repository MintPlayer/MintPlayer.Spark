import type { Draft } from '@mintplayer/mercator-cad';
import { bearingFromAngle, distance, type CommandInfo, type Vec2 } from '@mintplayer/mercator-core';
import {
  bearingDirection,
  bearingFromReference,
  chooseSolution,
  intersectBearingDistance,
  intersectBearings,
  intersectDistances,
  inverseOf,
  perpendicularFoot,
  pointAtStation,
  polarPoint,
} from '@mintplayer/mercator-survey';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';

// The surveyor's constructions as commands (docs/mercator_surveying_PRD.md D20). Each makes a numbered survey point, as the
// Point tool does (D1), and repeats until Enter. A construction with no solution says so and asks the last prompt again.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const REFERENCE = option('surveyReference', 'R');
const OTHER = option('surveyOther', 'O');
const LEFT = option('surveyLeft', 'L');
const RIGHT = option('surveyRight', 'R');

const line = (from: Vec2, to: Vec2): Draft => ({ kind: 'line', from, to });
const through = (point: Vec2, bearing: number): Draft => ({ kind: 'xline', through: point, direction: bearingDirection(bearing) });
const towards = (from: Vec2, bearing: number): Draft => ({ kind: 'ray', from, direction: bearingDirection(bearing) });
const dot = (at: Vec2): Draft => ({ kind: 'point', at });

/** A survey point at `at`: numbered by the drawing, a plain POINT where points have no numbers. */
function place(io: CommandIo, at: Vec2): void {
  io.draw('surveyPoint', [io.surveyPoints?.() === true ? { kind: 'point', at, survey: { number: null, code: '', height: null } } : { kind: 'point', at }]);
}

/** A bearing at a prompt: a direction picked, or typed in the readout's unit (the session reads it, clockwise from north). */
async function askBearing(io: CommandIo, prompt: string, from: Vec2, preview: (bearing: number) => Draft[], options?: readonly CommandOption[]): Promise<number | { readonly option: string } | null> {
  const answer = await io.angle({ prompt, from, options, preview: (to) => (distance(from, to) > 0 ? preview(bearingFromAngle(Math.atan2(to[1] - from[1], to[0] - from[0]))) : []) });
  return typeof answer === 'number' ? bearingFromAngle(answer) : answer;
}

/** A length at a prompt, from `from`: typed, or the distance to a point picked. */
async function askLength(io: CommandIo, prompt: string, from: Vec2, preview: (length: number) => Draft[]): Promise<number | null> {
  const answer = await io.distance({ prompt, from, preview: (to) => preview(distance(from, to)) });
  return typeof answer === 'number' ? answer : null;
}

/**
 * Chooses among the solutions of an intersection: with two, a click takes the one nearest it and Other the one that is not
 * (the choice sticks for the prompt); a lone solution is taken at once. Null when the command is ended or has none.
 */
async function solve(io: CommandIo, solutions: readonly Vec2[], context: readonly Draft[]): Promise<Vec2 | null> {
  if (solutions.length === 1) return solutions[0];
  let other = false;
  for (;;) {
    const answer = await io.point({
      prompt: 'surveySolution',
      enter: true,
      raw: true,
      options: [OTHER],
      preview: (cursor) => {
        const chosen = chooseSolution(solutions, cursor, other);
        return chosen === null ? [] : [...context, dot(chosen)];
      },
    });
    if (isOption(answer, 'surveyOther')) {
      other = !other;
      continue;
    }
    if (answer === null) return chooseSolution(solutions, solutions[0], other);
    return isPoint(answer) ? chooseSolution(solutions, answer, other) : null;
  }
}

/** POLAR: from a point, a bearing (or an angle from the direction to a reference point) and a distance. */
const polar: CommandRun = async (io) => {
  for (;;) {
    const from = await io.point({ prompt: 'surveyFrom', enter: true });
    if (!isPoint(from)) return;
    let bearing = await askBearing(io, 'surveyBearing', from, (b) => [towards(from, b)], [REFERENCE]);
    if (isOption(bearing, 'surveyReference')) {
      const reference = await io.point({ prompt: 'surveyReferencePoint', from, raw: false, preview: (to) => [line(from, to)] });
      if (!isPoint(reference)) return;
      // A direction picked is a bearing already; an angle typed turns clockwise from the reference direction. The session
      // reads what is typed as a bearing in the coordinate system (D37), whose own turn is no part of the angle.
      const answer = await askBearing(io, 'surveyReferenceAngle', from, (b) => [line(from, reference), towards(from, b)]);
      if (typeof answer !== 'number') return;
      bearing = io.picked() !== null ? answer : bearingFromReference(from, reference, answer + (io.ucs?.().angle ?? 0));
      if (bearing === null) {
        io.say('surveyNoReference');
        continue;
      }
    }
    if (typeof bearing !== 'number') return;
    const length = await askLength(io, 'surveyDistance', from, (d) => [line(from, polarPoint(from, bearing as number, d)), dot(polarPoint(from, bearing as number, d))]);
    if (length === null) return;
    place(io, polarPoint(from, bearing, length));
  }
};

/** INTERSECTBEARINGS: where the bearing from one point meets the bearing from another. */
const intersectTwoBearings: CommandRun = async (io) => {
  for (;;) {
    const p1 = await io.point({ prompt: 'surveyFirstPoint', enter: true });
    if (!isPoint(p1)) return;
    const b1 = await askBearing(io, 'surveyFirstBearing', p1, (b) => [through(p1, b)]);
    if (typeof b1 !== 'number') return;
    const p2 = await io.point({ prompt: 'surveySecondPoint', preview: () => [through(p1, b1)] });
    if (!isPoint(p2)) return;
    for (;;) {
      const b2 = await askBearing(io, 'surveySecondBearing', p2, (b) => [through(p1, b1), through(p2, b), ...asDots([intersectBearings(p1, b1, p2, b)])]);
      if (typeof b2 !== 'number') return;
      const at = intersectBearings(p1, b1, p2, b2);
      if (at !== null) {
        place(io, at);
        break;
      }
      io.say('surveyParallel');
    }
  }
};

const asDots = (points: readonly (Vec2 | null)[]): Draft[] => points.flatMap((p) => (p === null ? [] : [dot(p)]));
const circleAt = (center: Vec2, radius: number): Draft[] => (radius > 0 ? [{ kind: 'circle', center, radius }] : []);

/** INTERSECTDISTANCES: the points at a distance from each of two points; of the two, the one nearest the pointer or the other. */
const intersectTwoDistances: CommandRun = async (io) => {
  for (;;) {
    const p1 = await io.point({ prompt: 'surveyFirstPoint', enter: true });
    if (!isPoint(p1)) return;
    const d1 = await askLength(io, 'surveyFirstDistance', p1, (d) => circleAt(p1, d));
    if (d1 === null) return;
    const p2 = await io.point({ prompt: 'surveySecondPoint', preview: () => circleAt(p1, d1) });
    if (!isPoint(p2)) return;
    for (;;) {
      const d2 = await askLength(io, 'surveySecondDistance', p2, (d) => [...circleAt(p1, d1), ...circleAt(p2, d), ...asDots(intersectDistances(p1, d1, p2, d))]);
      if (d2 === null) return;
      const solutions = intersectDistances(p1, d1, p2, d2);
      if (solutions.length === 0) {
        io.say('surveyNoMeeting');
        continue;
      }
      const at = await solve(io, solutions, [...circleAt(p1, d1), ...circleAt(p2, d2)]);
      if (at === null) return;
      place(io, at);
      break;
    }
  }
};

/** INTERSECTBEARINGDISTANCE: where the bearing from one point is a distance from another; two solutions as above. */
const intersectBearingAndDistance: CommandRun = async (io) => {
  for (;;) {
    const p1 = await io.point({ prompt: 'surveyFirstPoint', enter: true });
    if (!isPoint(p1)) return;
    const bearing = await askBearing(io, 'surveyFirstBearing', p1, (b) => [through(p1, b)]);
    if (typeof bearing !== 'number') return;
    const p2 = await io.point({ prompt: 'surveyCentre', preview: () => [through(p1, bearing)] });
    if (!isPoint(p2)) return;
    for (;;) {
      const d = await askLength(io, 'surveyDistance', p2, (r) => [through(p1, bearing), ...circleAt(p2, r), ...asDots(intersectBearingDistance(p1, bearing, p2, r))]);
      if (d === null) return;
      const solutions = intersectBearingDistance(p1, bearing, p2, d);
      if (solutions.length === 0) {
        io.say('surveyNoMeeting');
        continue;
      }
      const at = await solve(io, solutions, [through(p1, bearing), ...circleAt(p2, d)]);
      if (at === null) return;
      place(io, at);
      break;
    }
  }
};

/** The line two points give, which PERPENDICULAR and STATION measure against. */
async function askLine(io: CommandIo): Promise<{ a: Vec2; b: Vec2 } | null> {
  for (;;) {
    const a = await io.point({ prompt: 'surveyLineStart', enter: true });
    if (!isPoint(a)) return null;
    const b = await io.point({ prompt: 'surveyLineEnd', from: a, preview: (to) => [line(a, to)] });
    if (!isPoint(b)) return null;
    if (distance(a, b) > 0) return { a, b };
    io.say('surveyLineEmpty');
  }
}

/** PERPENDICULARFOOT: the foot of the perpendicular from points to a line, one after the other on the same line. */
const perpendicularFootRun: CommandRun = async (io) => {
  const l = await askLine(io);
  if (l === null) return;
  for (;;) {
    const p = await io.point({
      prompt: 'surveyFootFrom',
      enter: true,
      preview: (cursor) => {
        const foot = perpendicularFoot(cursor, l.a, l.b);
        return foot === null ? [] : [line(l.a, l.b), line(cursor, foot), dot(foot)];
      },
    });
    if (!isPoint(p)) return;
    const foot = perpendicularFoot(p, l.a, l.b);
    if (foot !== null) place(io, foot);
  }
};

/**
 * STATION: points along a line and beside it, several in a row on the same line. The offset is to the right looking from the
 * first end to the second, or to the left after Left; the side holds until it is changed.
 */
const stationRun: CommandRun = async (io) => {
  const l = await askLine(io);
  if (l === null) return;
  let side = 1;
  const lineDrafts = [line(l.a, l.b)];
  for (;;) {
    const station = await io.distance({ prompt: 'surveyStation', from: l.a, enter: true, preview: (to) => [...lineDrafts, ...stationDrafts(l, distance(l.a, to), 0)] });
    if (typeof station !== 'number') return;
    for (;;) {
      const anchor = pointAtStation(l.a, l.b, station, 0) as Vec2;
      const offset = await io.distance({
        prompt: side === 1 ? 'surveyOffset' : 'surveyOffsetLeft',
        from: anchor,
        default: 0,
        options: [side === 1 ? LEFT : RIGHT],
        preview: (to) => [...lineDrafts, ...stationDrafts(l, station, side * distance(anchor, to))],
      });
      if (isOption(offset, 'surveyLeft') || isOption(offset, 'surveyRight')) {
        side = -side;
        continue;
      }
      if (typeof offset !== 'number') return;
      const at = pointAtStation(l.a, l.b, station, side * offset);
      if (at !== null) place(io, at);
      break;
    }
  }
};

function stationDrafts(l: { a: Vec2; b: Vec2 }, station: number, offset: number): Draft[] {
  const at = pointAtStation(l.a, l.b, station, offset);
  const on = pointAtStation(l.a, l.b, station, 0);
  return at === null || on === null ? [] : [line(on, at), dot(at)];
}

/** INVERSE: the bearing and distance between two points, shown and copied by the page. It makes no point. */
const inverseRun: CommandRun = async (io) => {
  for (;;) {
    const from = await io.point({ prompt: 'surveyFrom', enter: true });
    if (!isPoint(from)) return;
    const to = await io.point({ prompt: 'surveyTo', from, preview: (cursor) => [line(from, cursor)] });
    if (!isPoint(to)) return;
    io.apply?.({ kind: 'inverse', from, to, ...inverseOf(from, to) });
  }
};

/** A survey command in the registry. */
export interface SurveyCommand extends CommandInfo {
  readonly run: CommandRun;
}

/** The constructions, in the Survey menu. */
export const SURVEY_COMMANDS: readonly SurveyCommand[] = [
  { id: 'surveyPolar', group: 'survey', aliases: [], run: polar },
  { id: 'surveyIntersectBearings', group: 'survey', aliases: [], run: intersectTwoBearings },
  { id: 'surveyIntersectDistances', group: 'survey', aliases: [], run: intersectTwoDistances },
  { id: 'surveyIntersectBearingDistance', group: 'survey', aliases: [], run: intersectBearingAndDistance },
  { id: 'surveyPerpendicularFoot', group: 'survey', aliases: [], run: perpendicularFootRun },
  { id: 'surveyStation', group: 'survey', aliases: [], run: stationRun },
  { id: 'surveyInverse', group: 'survey', aliases: [], run: inverseRun },
];
