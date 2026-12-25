import type { RenumberRule } from '@mintplayer/mercator-cad';
import { FIT_COMMANDS } from './fit-commands';
import type { ModifyCommand } from './modify-commands';
import { STRIP_COMMANDS } from './strip-commands';

// The commands on survey points (docs/mercator_surveying_PRD.md).

/** ARRANGELABELS: the labels of the chosen points go where they cover each other the least (D7). */
const arrangeLabels: ModifyCommand['run'] = async (io) => {
  const entities = await io.select({ prompt: 'selectPoints' });
  if (entities.length > 0) io.modify('arrangeLabels', entities, { kind: 'labels' });
};

/** The form RENUMBER asks, by the name the page knows it by. */
export const RENUMBER_DIALOG = 'renumber';

/** RENUMBER's form: the rule, and the order the points are numbered in, around a shape that is picked next or by themselves. */
export interface RenumberChoice {
  readonly rule: RenumberRule;
  readonly order: 'number' | 'drawn' | 'clockwise' | 'counterclockwise';
}

/** RENUMBER: the chosen points, or those on a shape's corners, get other numbers (D5). */
const renumber: ModifyCommand['run'] = async (io) => {
  const choice = await io.dialog<RenumberChoice>({ prompt: 'renumber', dialog: RENUMBER_DIALOG });
  if (choice === null) return;
  const { rule, order } = choice;
  if (order === 'number' || order === 'drawn') {
    const points = await io.select({ prompt: 'selectPoints' });
    if (points.length > 0) io.modify('renumber', points, { kind: 'renumber', rule, order });
    return;
  }
  const shape = await io.object({ prompt: 'renumberShape' });
  if (shape === null || !('id' in shape)) return;
  io.modify('renumber', [{ handle: shape.id, cell: shape.cell }], { kind: 'renumber', rule, order: { along: shape.point, clockwise: order === 'clockwise' } });
};

/** The commands on survey points, as the registry takes them. */
export const POINT_COMMANDS: readonly ModifyCommand[] = [
  { id: 'renumber', group: 'survey', aliases: [], run: renumber },
  { id: 'arrangeLabels', group: 'survey', aliases: [], run: arrangeLabels },
  ...FIT_COMMANDS,
  ...STRIP_COMMANDS,
];
