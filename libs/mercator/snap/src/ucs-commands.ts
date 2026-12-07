import { distance, GEOMETRY_TOLERANCE, ucsFromLine, ucsFromPoints, type CommandInfo, type Ucs, type Vec2, WORLD_UCS } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun, type PickedObject } from './command-session';

// The coordinate-system commands (styles PRD D37, D8): AutoCAD's UCS prompts. They change nothing themselves: each ends in
// an op (`CommandOp`, `UcsOp`) that the page applies, since the page keeps the table of named systems and the active one.

/** A coordinate-system command in the registry: its id, group and aliases, and what it runs. */
export interface UcsCommand extends CommandInfo {
  readonly run: CommandRun;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const OBJECT = option('object', 'OB');
const NAMED = option('named', 'NA');
const PREVIOUS = option('previous', 'P');
const WORLD = option('world', 'W');
const SAVE = option('save', 'S');
const RESTORE = option('restore', 'R');
const DELETE = option('delete', 'D');

const isPicked = (answer: unknown): answer is PickedObject => typeof answer === 'object' && answer !== null && 'curve' in answer;
const current = (io: CommandIo): Ucs => io.ucs?.() ?? WORLD_UCS;
const activate = (io: CommandIo, ucs: Ucs, temporary: boolean): void => io.apply?.({ kind: 'ucs', ucs, temporary });

/** The origin, and optionally a point on the X axis: one point moves the system, a second also turns it. */
async function byPoints(io: CommandIo, origin: Vec2, temporary: boolean): Promise<void> {
  const x = await io.point({
    prompt: 'ucsXAxis',
    from: origin,
    enter: !temporary,
    preview: (to) => (distance(origin, to) > GEOMETRY_TOLERANCE ? [{ kind: 'line', from: origin, to }] : []),
  });
  if (x === null && !temporary) {
    const moved = ucsFromPoints(null, origin, null, current(io));
    if (moved !== null) activate(io, moved, false);
    return;
  }
  if (!isPoint(x)) return;
  const turned = ucsFromPoints(null, origin, x);
  if (turned === null) io.say('noUcs');
  else activate(io, turned, temporary);
}

/**
 * UCS Object: a line's start (the end nearer the pick) is the origin and its direction the X axis; an arc or a circle puts
 * the origin at its centre and the X axis through the picked point.
 */
async function byObject(io: CommandIo): Promise<void> {
  const picked = await io.object({ prompt: 'ucsObject' });
  if (!isPicked(picked)) return;
  const { curve, point } = picked;
  let ucs: Ucs | null;
  if (curve.kind === 'line') {
    const nearA = distance(point, curve.a) <= distance(point, curve.b);
    ucs = nearA ? ucsFromLine(null, curve.a, curve.b) : ucsFromLine(null, curve.b, curve.a);
  } else {
    ucs = ucsFromPoints(null, curve.center, point);
  }
  if (ucs === null) io.say('noUcs');
  else activate(io, ucs, false);
}

/** UCS Named: Save the active system under a name, Restore one, or Delete one. */
async function byName(io: CommandIo): Promise<void> {
  const what = await io.choice({ prompt: 'ucsNamed', options: [SAVE, RESTORE, DELETE] });
  if (what === null) return;
  const name = await io.text({ prompt: 'ucsName' });
  if (name === '') return;
  io.apply?.({ kind: what === 'save' ? 'ucsSave' : what === 'restore' ? 'ucsRestore' : 'ucsDelete', name });
}

/**
 * UCS: Origin by default (a point moves the system's origin, a second point on its X axis also turns it; Enter after the
 * first keeps the axes), or Object, Named, Previous and World. Enter at the first prompt is World, as AutoCAD's.
 */
const ucsRun: CommandRun = async (io) => {
  const answer = await io.point({ prompt: 'ucsOrigin', options: [OBJECT, NAMED, PREVIOUS, WORLD], enter: true });
  if (answer === null || isOption(answer, 'world')) return void io.apply?.({ kind: 'ucsWorld' });
  if (isOption(answer, 'previous')) return void io.apply?.({ kind: 'ucsPrevious' });
  if (isOption(answer, 'object')) return byObject(io);
  if (isOption(answer, 'named')) return byName(io);
  if (isPoint(answer)) return byPoints(io, answer, false);
};

/** UCSTEMP: Pythagoras' temporary system: an origin and a point on its X axis, never saved. */
const temporary: CommandRun = async (io) => {
  const origin = await io.point({ prompt: 'ucsOrigin' });
  if (isPoint(origin)) await byPoints(io, origin, true);
};

/** The coordinate-system commands, in the order the Coordinate systems menu lists them. */
export const UCS_COMMANDS: readonly UcsCommand[] = [
  { id: 'ucs', group: 'view', aliases: ['UCS'], run: ucsRun },
  { id: 'ucsObject', group: 'view', aliases: [], run: byObject },
  { id: 'ucsTemporary', group: 'view', aliases: ['UCSTEMP'], run: temporary },
  { id: 'ucsWorld', group: 'view', aliases: [], run: async (io) => void io.apply?.({ kind: 'ucsWorld' }) },
  { id: 'ucsPrevious', group: 'view', aliases: [], run: async (io) => void io.apply?.({ kind: 'ucsPrevious' }) },
];
