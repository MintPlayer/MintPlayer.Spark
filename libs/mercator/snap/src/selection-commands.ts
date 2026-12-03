import type { QuickSelectMode, QuickSelectRequest } from './command-session';
import type { ModifyCommand } from './modify-commands';

// QSELECT and MATCHPROP (docs/mercator_PRD.md §5.38, M6).

/** What the quick select form answers: a query, and how its result joins the selection. */
export type QuickSelectAnswer = QuickSelectRequest;

/** The form's name, which the page shows for a `dialog` request. */
export const QUICK_SELECT_DIALOG = 'quickSelect';

/**
 * QSELECT: the page's form asks for the entity type, a property, an operator, a value and how the result joins the
 * selection; the page evaluates it (the worker holds the entities) and says how many it found.
 */
const qselect: ModifyCommand['run'] = async (io) => {
  const answer = await io.dialog<QuickSelectAnswer>({ prompt: 'quickSelect', dialog: QUICK_SELECT_DIALOG });
  if (answer === null) return;
  const found = await io.quickSelect({ query: answer.query, mode: answer.mode satisfies QuickSelectMode });
  if (found === 0) io.say('quickSelectNone');
};

/**
 * MATCHPROP (`MA`): the source is picked, then destinations (picks and windows, Enter) take its general properties: layer,
 * colour, linetype, linetype scale, lineweight, transparency and thickness. Enter on nothing ends it, as AutoCAD's does;
 * more destinations can follow after each Enter.
 */
const matchProperties: ModifyCommand['run'] = async (io) => {
  const source = await io.select({ prompt: 'selectSource', single: true });
  if (source.length === 0) return;
  for (;;) {
    const destinations = await io.select({ prompt: 'selectDestination', fresh: true });
    if (destinations.length === 0) return;
    io.modify('matchProperties', destinations, { kind: 'match', source: source[0] });
  }
};

/** QSELECT sits with the edit commands (it selects, it changes nothing); MATCHPROP with the Modify menu. */
export const SELECTION_COMMANDS: readonly ModifyCommand[] = [
  { id: 'quickSelect', group: 'edit', aliases: ['QSELECT'], run: qselect },
  { id: 'matchProperties', group: 'modify', aliases: ['MA', 'MATCHPROP'], run: matchProperties },
];
