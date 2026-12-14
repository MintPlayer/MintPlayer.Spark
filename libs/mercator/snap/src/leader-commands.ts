import { buildLeader, buildMultiLeader, defaultLeaderStyle, type LeaderInput, type LeaderStyle, type MultiLeaderInput, type Pt3 } from '@mintplayer/mercator-annotate';
import type { Draft } from '@mintplayer/mercator-cad';
import type { Vec2 } from '@mintplayer/mercator-core';
import { draftsOfEntities } from './annotation-preview';
import { isOption, isPoint, type CommandIo, type CommandOption } from './command-session';
import type { AnnotationHost, LeaderOp } from './dimension-ops';
import type { ModifyCommand } from './modify-commands';
import { paperToDrawing } from './drawing-units';

// The leader commands (annotation PRD D4, D5, milestone M12): a leader with a text, a multileader with several arrows, and what
// changes in one. Sizes are mm on paper at the drawing's scale (D1), as the other texts are.

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const UNDO = option('undo', 'U');
const ADD = option('add', 'A');
const REMOVE = option('remove', 'R');

/** A leader style's sizes in mm on paper: what the leader style dialog edits. */
export interface LeaderPaperSizes {
  readonly arrowMm: number;
  readonly textMm: number;
  readonly textGapMm: number;
  readonly landingMm: number;
}

export const defaultLeaderPaperSizes: LeaderPaperSizes = { arrowMm: 2.5, textMm: 2.5, textGapMm: 1, landingMm: 3 };

/** The style at a scale: the sizes in drawing units, the other settings from `base`. */
export function leaderStyleAtScale(sizes: LeaderPaperSizes, scale: number, base: Partial<LeaderStyle> = {}, unitsPerMetre = 1): LeaderStyle {
  return {
    ...defaultLeaderStyle,
    ...base,
    arrowSize: paperToDrawing(sizes.arrowMm, scale, unitsPerMetre),
    textHeight: paperToDrawing(sizes.textMm, scale, unitsPerMetre),
    textGap: paperToDrawing(sizes.textGapMm, scale, unitsPerMetre),
    landing: paperToDrawing(sizes.landingMm, scale, unitsPerMetre),
  };
}

const p3 = (p: Vec2): Pt3 => [p[0], p[1], 0];

/** What a leader command works with: the host, and the style at the drawing's scale. */
function setup(io: CommandIo): { host: AnnotationHost | null; style: LeaderStyle } {
  const host = io.annotation?.() ?? null;
  const scale = io.drawingScale?.() ?? 1;
  return { host, style: leaderStyleAtScale(defaultLeaderPaperSizes, scale, host?.leaderStyle?.() ?? {}, host?.unitsPerMetre?.() ?? 1) };
}

const run = (io: CommandIo, name: string, op: LeaderOp, entities: Awaited<ReturnType<CommandIo['select']>> = []): void =>
  io.modify(name, entities, { kind: 'annotate', annotate: { kind: 'leader', op } });

function previewLeader(host: AnnotationHost | null, input: LeaderInput): Draft[] {
  const context = host?.context() ?? null;
  if (context === null || input.points.length < 2) return [];
  return draftsOfEntities(buildLeader(input, context).entities);
}

function previewMulti(host: AnnotationHost | null, input: MultiLeaderInput): Draft[] {
  const context = host?.context() ?? null;
  if (context === null) return [];
  return draftsOfEntities(buildMultiLeader(input, context).entities);
}

/** LEADER (LE): the arrow's point, then more points until Enter, then the text (Enter for none). [Undo] takes the last point back. */
async function leader(io: CommandIo): Promise<void> {
  const { host, style } = setup(io);
  const points: Vec2[] = [];
  for (;;) {
    const answer = await io.point({
      prompt: points.length === 0 ? 'leaderFirstPoint' : 'leaderNextPoint',
      enter: points.length >= 2,
      options: points.length > 0 ? [UNDO] : undefined,
      ...(points.length > 0 ? { from: points[points.length - 1] } : {}),
      preview: (cursor) => previewLeader(host, { points: [...points, cursor].map(p3), style }),
    });
    if (answer === null) break;
    if (isOption(answer, 'undo')) {
      points.pop();
      continue;
    }
    if (isPoint(answer)) points.push(answer);
    else return;
  }
  if (points.length < 2) return;
  const text = await io.text({ prompt: 'leaderText' });
  run(io, 'leader', { op: 'create', input: { points: points.map(p3), ...(text === '' ? {} : { text }), style } });
}

/**
 * MLEADER (MLD): the arrow's point, the place of the text, then the text. [Add] puts more arrows on the same text before the text
 * is asked: each arrow is one more point.
 */
async function multileader(io: CommandIo): Promise<void> {
  const { host, style } = setup(io);
  const tips: Vec2[] = [];
  let content: Vec2 | null = null;
  while (content === null) {
    const answer = await io.point({
      prompt: tips.length === 0 ? 'multileaderArrow' : 'multileaderContent',
      options: tips.length > 0 ? [ADD] : undefined,
      ...(tips.length > 0 ? { from: tips[0] } : {}),
      preview: tips.length === 0 ? undefined : (cursor) => previewMulti(host, { lines: tips.map((t) => ({ points: [p3(t), p3(cursor)] })), contentAt: p3(cursor), style }),
    });
    if (isOption(answer, 'add')) {
      const more = await io.point({ prompt: 'multileaderArrow', from: tips[0] });
      if (isPoint(more)) tips.push(more);
    } else if (isPoint(answer)) {
      if (tips.length === 0) tips.push(answer);
      else content = answer;
    } else return;
  }
  const text = await io.text({ prompt: 'leaderText' });
  run(io, 'multileader', { op: 'createMulti', input: { lines: tips.map((t) => ({ points: [p3(t), p3(content as Vec2)] })), contentAt: p3(content), ...(text === '' ? {} : { text }), style } });
}

/** The text of the selected leaders changed. */
async function leaderText(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectLeaders' });
  if (entities.length === 0) return;
  const text = await io.text({ prompt: 'leaderText' });
  run(io, 'leaderText', { op: 'text', text }, entities);
}

/** MLEADEREDIT (MLE): [Add] an arrow to a multileader, or [Remove] the one nearest to a point. */
async function multileaderEdit(io: CommandIo): Promise<void> {
  const [picked] = await io.select({ prompt: 'selectMultileader', single: true });
  if (picked === undefined) return;
  const what = await io.choice({ prompt: 'multileaderEditWhat', options: [ADD, REMOVE], default: 'add' });
  if (what === null) return;
  const at = await io.point({ prompt: what === 'add' ? 'multileaderArrow' : 'multileaderRemoveNear' });
  if (!isPoint(at)) return;
  run(io, 'multileaderEdit', what === 'add' ? { op: 'addArrow', to: at } : { op: 'removeArrow', near: at }, [picked]);
}

/** The sizes of a leader style in mm on paper, from its form: the selected leaders take the style, and the drawing's default follows. */
export interface LeaderStyleAnswer {
  readonly sizes: LeaderPaperSizes;
  readonly arrow: string;
  readonly spline: boolean;
}

async function leaderStyle(io: CommandIo): Promise<void> {
  const entities = await io.select({ prompt: 'selectLeaders' });
  const answer = await io.dialog<LeaderStyleAnswer>({
    prompt: 'leaderStyle',
    dialog: 'leaderStyle',
    data: { sizes: defaultLeaderPaperSizes, scale: io.drawingScale?.() ?? null, unitsPerMetre: io.annotation?.()?.unitsPerMetre?.() ?? 1 },
  });
  if (answer === null) return;
  const style = leaderStyleAtScale(answer.sizes, io.drawingScale?.() ?? 1, { arrow: answer.arrow, spline: answer.spline }, io.annotation?.()?.unitsPerMetre?.() ?? 1);
  run(io, 'leaderStyle', { op: 'style', style }, entities);
}

export const LEADER_COMMANDS: readonly ModifyCommand[] = [
  { id: 'leader', group: 'annotate', aliases: ['LE', 'LEADER', 'QLEADER'], run: leader },
  { id: 'multileader', group: 'annotate', aliases: ['MLD', 'MLEADER'], run: multileader },
  { id: 'leaderText', group: 'annotate', aliases: ['LEADERTEXT'], run: leaderText },
  { id: 'multileaderEdit', group: 'annotate', aliases: ['MLE', 'MLEADEREDIT'], run: multileaderEdit },
  { id: 'leaderStyle', group: 'annotate', aliases: ['MLS', 'MLEADERSTYLE'], run: leaderStyle },
];
