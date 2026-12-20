import type { PcbBoardState, PcbBoardView, PcbMarker } from '../annotate/annotation.protocol';
import { markerCounts } from './pcb-checks-state';

// What a board still needs, as the list on top of the Board window says it (docs/mercator_command_ui_PRD.md D45): the parts to place, the
// outline, the connections to make and the check, in the order a board is made. Pure, so the spec tests it without a page.

export type BoardTodoId = 'parts' | 'outline' | 'connections' | 'check';

/** A line of the list. */
export interface BoardTodo {
  readonly id: BoardTodoId;
  readonly done: boolean;
  /** What it says, with `{n}` for `count`, and `{m}` for `more`. */
  readonly text: string;
  readonly count: number;
  readonly more: number;
  /** Its buttons, the first the one most boards want; none for a line there is nothing to do about. */
  readonly buttons: readonly BoardTodoButton[];
}

/** What a button does: a command of the board, or one of the page's own ways. */
export type BoardTodoAction = 'pcbPlaceAll' | 'pcbPlaceBoard' | 'pcbOutline' | 'pcbRoute' | 'pcbAutoroute' | 'schematic' | 'openEnd' | 'check';

/** A button: what it does, its text, and that in more words. */
export interface BoardTodoButton {
  readonly action: BoardTodoAction;
  readonly text: string;
  readonly title: string;
}

/** What the list is made of. */
export interface BoardFacts {
  readonly board: PcbBoardState;
  /** Null until the worker has read the board. */
  readonly view: Pick<PcbBoardView, 'outlined' | 'openEnds' | 'parts' | 'ratsnest'> | null;
  /** The last check's markers; null before the first. */
  readonly markers: readonly PcbMarker[] | null;
  /** The design was changed after the last check. */
  readonly changedSince: boolean;
}

const button = (action: BoardTodoAction, text: string): BoardTodoButton => ({ action, text: `app.pcbTodo${text}Button`, title: `app.pcbTodo${text}ButtonTitle` });
const PLACE_ALL = button('pcbPlaceAll', 'PlaceAll');
const PLACE = button('pcbPlaceBoard', 'Place');
const PLACE_EACH = button('pcbPlaceBoard', 'PlaceEach');
const SCHEMATIC = button('schematic', 'Schematic');
const SHOW = button('openEnd', 'Show');
const DRAW = button('pcbOutline', 'Draw');
const ROUTE = button('pcbRoute', 'Route');
const AUTOROUTE = button('pcbAutoroute', 'Autoroute');
const CHECK = button('check', 'Check');

const line = (id: BoardTodoId, done: boolean, text: string, buttons: readonly BoardTodoButton[] = [], count = 0, more = 0): BoardTodo => ({
  id,
  done,
  text: `app.pcbTodo${text}`,
  count,
  more,
  buttons,
});

export function boardTodo({ board, view, markers, changedSince }: BoardFacts): BoardTodo[] {
  if (view === null) return [];
  const lines: BoardTodo[] = [];
  const unplaced = board.unplaced.length;
  // A frozen board has an empty tray: what waits is counted beside Unfreeze.
  if (!board.frozen) {
    if (unplaced > 0) lines.push(line('parts', false, 'Parts', unplaced === 1 ? [PLACE] : [PLACE_ALL, PLACE_EACH], unplaced));
    else if (view.parts.length === 0) lines.push(line('parts', false, 'NoParts', [SCHEMATIC]));
    else lines.push(line('parts', true, 'PartsDone', [], view.parts.length));
  }
  if (view.outlined) lines.push(line('outline', true, 'OutlineDone'));
  else if (view.openEnds.length > 0) lines.push(line('outline', false, 'OutlineOpen', [SHOW], view.openEnds.length));
  else lines.push(line('outline', false, 'Outline', [DRAW]));
  if (view.parts.length > 0) {
    const unrouted = view.ratsnest.length / 4;
    if (unrouted > 0) lines.push(line('connections', false, 'Connections', [ROUTE, AUTOROUTE], unrouted));
    // With parts still to place the board knows only the connections between the others.
    else if (unplaced === 0) lines.push(line('connections', true, 'ConnectionsDone'));
    lines.push(checkLine(markers, changedSince));
  }
  return lines;
}

// The checks run by themselves after a change (multi-board PRD D50, §8.7): there is nothing to press until something is found, and then the button
// shows the list.
function checkLine(markers: readonly PcbMarker[] | null, changedSince: boolean): BoardTodo {
  if (markers === null) return line('check', false, 'Check');
  if (changedSince) return line('check', false, 'CheckOld');
  const { errors, warnings } = markerCounts(markers);
  return errors + warnings === 0 ? line('check', true, 'CheckDone') : line('check', false, 'CheckFound', [CHECK], errors, warnings);
}
