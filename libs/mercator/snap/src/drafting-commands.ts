import type { CommandInfo, Vec2 } from '@mintplayer/mercator-core';
import { GEOMETRY_TOLERANCE } from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandOption, type CommandRun } from './command-session';

// The drafting commands (D30, PRD §5.34): each awaits its points through the session and draws drafts, one undoable
// step at a time. M2 has LINE and POINT; M3 adds the other drawing tools.

/** A drafting command in the registry: its id, group and aliases, and what it runs. */
export interface DraftingCommand extends CommandInfo {
  readonly run: CommandRun;
}

const UNDO: CommandOption = { key: 'undo', alias: 'U' };
const CLOSE: CommandOption = { key: 'close', alias: 'C' };

const same = (a: Vec2, b: Vec2): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= GEOMETRY_TOLERANCE;

/**
 * LINE (L): segments from point to point, each a line and one undoable step, as AutoCAD draws them. Undo takes the last
 * back; Close draws back to the first point and ends; Enter ends.
 */
const line: CommandRun = async (io) => {
  const first = await io.point({ prompt: 'firstPoint' });
  if (!isPoint(first)) return;
  const points: Vec2[] = [first];
  for (;;) {
    const from = points[points.length - 1];
    const options = [...(points.length > 1 ? [UNDO] : []), ...(points.length > 2 ? [CLOSE] : [])];
    const answer = await io.point({ prompt: 'nextPoint', from, options, enter: true, preview: (to) => [{ kind: 'line', from, to }] });
    if (answer === null) return;
    if (isOption(answer, 'undo')) {
      io.undo();
      points.pop();
      continue;
    }
    if (isOption(answer, 'close')) {
      io.draw('line', [{ kind: 'line', from, to: points[0] }]);
      return;
    }
    // A point on the last one draws nothing.
    if (!isPoint(answer) || same(answer, from)) continue;
    io.draw('line', [{ kind: 'line', from, to: answer }]);
    points.push(answer);
  }
};

/** POINT (PO): a survey point at each point given, one undoable step each, until Enter. */
const point: CommandRun = async (io) => {
  for (;;) {
    const answer = await io.point({ prompt: 'point', enter: true, preview: (at) => [{ kind: 'point', at }] });
    if (!isPoint(answer)) return;
    io.draw('point', [{ kind: 'point', at: answer }]);
  }
};

/** The drafting commands, in the toolbar's order. */
export const DRAFTING_COMMANDS: readonly DraftingCommand[] = [
  { id: 'line', group: 'draw', aliases: ['L'], run: line },
  { id: 'point', group: 'draw', aliases: ['PO'], run: point },
];
