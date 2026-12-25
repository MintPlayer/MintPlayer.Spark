import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { findInTurns, fitStroke, type FoundShape, type Place, type Points as StripPoints } from '@mintplayer/mercator-fit';
import { isOption, isPoint, type CommandIo, type CommandOption, type ShownDrafts } from './command-session';
import type { ModifyCommand } from './modify-commands';
import { atWork, DISCARD, KEEP } from './pcb-arrange';

// Drawing over the points of a strip of a point cloud (docs/mercator_3d_views_PRD.md D45, D48): FINDLINES proposes all the straight lines and arcs that
// the points show, and FITLINE lays one along a stroke. Nothing changes before the user keeps it.

/** The points of the drawing's strip: the page answers this by itself, with {@link StripPoints}, or null for a drawing that has none. */
export const STRIP_POINTS_DIALOG = 'stripPoints';

export type { StripPoints };

const ALL: CommandOption = { key: 'allFound', alias: 'A' };
const SURE: CommandOption = { key: 'sureFound', alias: 'S' };
const ARC: CommandOption = { key: 'fitArc', alias: 'A' };
const LINE: CommandOption = { key: 'fitLine', alias: 'L' };

const mm = (metres: number): string => (1000 * metres).toFixed(1);

/** How it is drawn. A whole circle is one. */
export function draftOfFound({ from, to, arc }: FoundShape): Draft {
  if (arc === undefined) return { kind: 'line', from, to };
  if (arc.sweep > 2 * Math.PI - 1e-6) return { kind: 'circle', center: arc.center, radius: arc.radius };
  return { kind: 'arc', center: arc.center, radius: arc.radius, start: arc.start, end: arc.start + arc.sweep };
}

/** How far a place is from it. */
export function distanceToFound([x, y]: Place, { from, to, arc }: FoundShape): number {
  const ends = Math.min(Math.hypot(x - from[0], y - from[1]), Math.hypot(x - to[0], y - to[1]));
  if (arc !== undefined) {
    const turn = (((Math.atan2(y - arc.center[1], x - arc.center[0]) - arc.start) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return turn <= arc.sweep ? Math.abs(Math.hypot(x - arc.center[0], y - arc.center[1]) - arc.radius) : ends;
  }
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const part = ((x - from[0]) * dx + (y - from[1]) * dy) / (dx * dx + dy * dy);
  return part > 0 && part < 1 ? Math.hypot(x - from[0] - part * dx, y - from[1] - part * dy) : ends;
}

async function pointsOf(io: CommandIo): Promise<StripPoints | null> {
  const points = await io.dialog<StripPoints>({ prompt: 'stripPoints', dialog: STRIP_POINTS_DIALOG });
  if (points === null || points.x.length === 0) {
    io.say('stripNone');
    return null;
  }
  return points;
}

/** What is found, or was before it was stopped; null when the command was cancelled. */
async function lookedFor(io: CommandIo, points: StripPoints): Promise<readonly FoundShape[] | null> {
  const work = atWork(io, 'findLinesRunning');
  const run = (io.findLines ?? findInTurns)(points, (part) => {
    if (work.ended === undefined) io.update?.({ prompt: 'findLinesPart', fills: [String(Math.round(100 * part))] });
  });
  const answered = work.answer.then((answer) => {
    if (answer === 'cancelled') {
      run.drop();
      return null;
    }
    run.stop();
    return run.result;
  });
  return Promise.race([run.result, answered]);
}

/** Those that are taken, those that are not, and of each the ones that may be wrong. */
function shownFound(found: readonly FoundShape[], taken: ReadonlySet<FoundShape>): ShownDrafts[] {
  const of = (take: boolean, doubtful: boolean): ShownDrafts => ({
    found: { taken: take, doubtful },
    drafts: found.filter((shape) => taken.has(shape) === take && shape.doubtful === doubtful).map(draftOfFound),
  });
  return [of(false, true), of(false, false), of(true, true), of(true, false)].filter(({ drafts }) => drafts.length > 0);
}

/**
 * FINDLINES: all that is found is shown. The doubtful ones are left out until they are clicked; a click takes one in or leaves it out, and says how well it
 * fits. Enter draws those that are taken, as one step.
 */
const findLines: ModifyCommand['run'] = async (io) => {
  const points = await pointsOf(io);
  if (points === null) return;
  const found = await lookedFor(io, points);
  if (found === null) return;
  if (found.length === 0) {
    io.say('findLinesNothing');
    return;
  }
  const doubt = found.some(({ doubtful }) => doubtful);
  let taken = new Set(found.filter(({ doubtful }) => !doubtful));
  for (;;) {
    const answer = await io.point({
      prompt: 'findLinesFound',
      fills: [String(taken.size), String(found.length)],
      options: [KEEP, ...(taken.size < found.length ? [ALL] : doubt ? [SURE] : []), DISCARD],
      entered: 'keep',
      raw: true,
      indicates: true,
      review: true,
      shown: shownFound(found, taken),
    });
    if (isPoint(answer)) {
      const [nearest] = found.map((shape) => ({ shape, far: distanceToFound(answer, shape) })).sort((a, b) => a.far - b.far);
      if (nearest.far > (io.picked()?.aperture ?? 0.1)) continue;
      const { shape } = nearest;
      taken = new Set(taken);
      if (!taken.delete(shape)) taken.add(shape);
      io.say(`findLinesOne:${shape.points}:${mm(shape.rms)}`);
    } else if (isOption(answer, 'allFound')) taken = new Set(found);
    else if (isOption(answer, 'sureFound')) taken = new Set(found.filter(({ doubtful }) => !doubtful));
    else if (isOption(answer, 'keep')) {
      if (taken.size === 0) return;
      io.draw('findLines', found.filter((shape) => taken.has(shape)).map(draftOfFound));
      io.say(`findLinesDone:${taken.size}`);
      return;
    } else return;
  }
};

/** The points this far beside a stroke count: what the user sees as near, but never the other face of a wall by much. */
const reachOf = (aperture: number | undefined): number => Math.min(0.15, Math.max(0.03, aperture ?? 0.05));

/** FITLINE: a stroke along the points, straight or through a third place, again and again until Enter. */
const fitLine: ModifyCommand['run'] = async (io) => {
  const points = await pointsOf(io);
  if (points === null) return;
  let arc = false;
  for (;;) {
    const from = await io.point({ prompt: arc ? 'fitArcFrom' : 'fitLineFrom', enter: true, raw: true, indicates: true, options: [arc ? LINE : ARC] });
    if (isOption(from, 'fitArc') || isOption(from, 'fitLine')) {
      arc = !arc;
      continue;
    }
    if (!isPoint(from)) return;
    const to = await io.point({ prompt: 'fitLineTo', from, raw: true, indicates: true, preview: (cursor) => [{ kind: 'line', from, to: cursor }] });
    if (!isPoint(to)) return;
    const reach = reachOf(io.picked()?.aperture);
    const fit = (through?: Vec2): FoundShape | null => fitStroke(points, { from, to, through }, reach);
    let fitted: FoundShape | null;
    if (arc) {
      const through = await io.point({ prompt: 'fitArcThrough', raw: true, indicates: true, preview: (cursor) => [{ kind: 'line', from, to: cursor }, { kind: 'line', from: cursor, to }] });
      if (!isPoint(through)) return;
      fitted = fit(through);
    } else fitted = fit();
    if (fitted === null) {
      io.say('fitLineNothing');
      continue;
    }
    io.draw('fitLine', [draftOfFound(fitted)]);
    io.say(`${fitted.doubtful ? 'fitLineDoubtful' : 'fitLineDone'}:${fitted.points}:${mm(fitted.rms)}`);
  }
};

/** STRIPCOPY: what is drawn on a section goes on the clipboard at its place in the project, for the plan. */
const stripCopy: ModifyCommand['run'] = async (io) => {
  const shapes = await io.select({ prompt: 'stripCopyShapes' });
  if (shapes.length > 0) io.modify('stripCopy', shapes, { kind: 'stripCopy' });
};

/** SIDEVIEW: shapes of the plan as they look from the side, as loose lines on the clipboard. It looks across a line, to its left. */
const sideView: ModifyCommand['run'] = async (io) => {
  const shapes = await io.select({ prompt: 'sideViewShapes' });
  if (shapes.length === 0) return;
  const from = await io.point({ prompt: 'sideViewFrom' });
  if (!isPoint(from)) return;
  const to = await io.point({ prompt: 'sideViewTo', from, preview: (cursor) => [{ kind: 'line', from, to: cursor }] });
  if (!isPoint(to) || (to[0] === from[0] && to[1] === from[1])) return;
  const depth = await io.length({ prompt: 'sideViewDepth' });
  if (typeof depth !== 'number' || !(depth > 0)) return;
  io.modify('sideView', shapes, { kind: 'sideView', from: [from[0], from[1]], to: [to[0], to[1]], depth });
};

/** The commands on the points of a strip, as the registry takes them. */
export const STRIP_COMMANDS: readonly ModifyCommand[] = [
  { id: 'findLines', group: 'survey', aliases: ['FINDLINES'], run: findLines },
  { id: 'fitLine', group: 'survey', aliases: ['FITLINE'], run: fitLine },
  { id: 'stripCopy', group: 'survey', aliases: ['STRIPCOPY'], run: stripCopy },
  { id: 'stripRemove', group: 'survey', aliases: ['STRIPREMOVE'], run: async (io) => io.modify('stripRemove', [], { kind: 'stripRemove' }) },
  { id: 'sideView', group: 'survey', aliases: ['SIDEVIEW'], run: sideView },
];
