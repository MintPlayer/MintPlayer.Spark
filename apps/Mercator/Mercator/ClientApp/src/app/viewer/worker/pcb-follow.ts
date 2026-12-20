import { ownersOf, type RecordObject } from '@mintplayer/mercator-cad';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import { SCHEMATIC } from '../drawing-parts';
import { emptyCommand, joined, type StylesHost } from '../styles/styles-host';
import { designPlan } from './pcb-board';
import { applyDesignPlan } from './pcb-board-apply';
import { symbolNamesCommand } from './pcb-board-symbols';
import { designInRecords } from './pcb-design-records';

/**
 * The boards this tab holds brought in step after another tab changed the schematic, or after this tab got a board from another one
 * (docs/mercator_multi_board_PRD.md §8.2 item 8): what `boardFollowers` does in the command of the one that changes it. The tab that holds the
 * schematic also lets a net go that no board has any more. It is no undo step: undoing it would only put the board out of step.
 *
 * Returns what it did as text, or null when there was nothing to do, which is the usual answer. `last` is what it did the time before: the same
 * once more means that two tabs undo each other's work, and it stops.
 */
export async function boardsFollowOthers(host: StylesHost, last: string): Promise<string | null> {
  const { view } = host;
  const { document } = view.builder.entities([]);
  const design = document.header.pcb;
  if (design === null || !isPcbDesign(document)) return null;
  const name = 'Follow';
  const plan = await designPlan(host, document, design);
  const names = view.parts.holds(SCHEMATIC) ? await symbolNamesCommand(host, document, name, plan.circuit, plan.index, new Set()) : emptyCommand(name);
  const header = view.contentHead.document['header'] as RecordObject | undefined;
  const command = designInRecords(view, joined(names, await applyDesignPlan(host, document, design, header, plan, name)));
  if (command.operations.length === 0) return null;
  const done = JSON.stringify(command.operations);
  if (done === last) return null;
  view.parts.claim(view, command.operations, command.inverses);
  view.parts.ahead.length = 0;
  view.history.forgetOver(command.operations);
  await host.applyEdit(command.operations, ownersOf(command), performance.now());
  return done;
}
