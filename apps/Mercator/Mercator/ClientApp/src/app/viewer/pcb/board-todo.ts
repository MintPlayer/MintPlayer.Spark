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
  /** Its button's text and what that does, in words; null for a line there is nothing to do about. */
  readonly button: { readonly text: string; readonly title: string } | null;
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

const line = (id: BoardTodoId, done: boolean, text: string, button: string | null, count = 0, more = 0): BoardTodo => ({
  id,
  done,
  text: `app.pcbTodo${text}`,
  count,
  more,
  button: button === null ? null : { text: `app.pcbTodo${button}Button`, title: `app.pcbTodo${button}ButtonTitle` },
});

export function boardTodo({ board, view, markers, changedSince }: BoardFacts): BoardTodo[] {
  if (view === null) return [];
  const lines: BoardTodo[] = [];
  const unplaced = board.unplaced.length;
  // A frozen board has an empty tray: what waits is counted beside Unfreeze.
  if (!board.frozen) {
    if (unplaced > 0) lines.push(line('parts', false, 'Parts', 'Place', unplaced));
    else if (view.parts.length === 0) lines.push(line('parts', false, 'NoParts', 'Schematic'));
    else lines.push(line('parts', true, 'PartsDone', null, view.parts.length));
  }
  if (view.outlined) lines.push(line('outline', true, 'OutlineDone', null));
  else if (view.openEnds.length > 0) lines.push(line('outline', false, 'OutlineOpen', 'Show', view.openEnds.length));
  else lines.push(line('outline', false, 'Outline', 'Draw'));
  if (view.parts.length > 0) {
    const unrouted = view.ratsnest.length / 4;
    if (unrouted > 0) lines.push(line('connections', false, 'Connections', 'Route', unrouted));
    // With parts still to place the board knows only the connections between the others.
    else if (unplaced === 0) lines.push(line('connections', true, 'ConnectionsDone', null));
    lines.push(checkLine(markers, changedSince));
  }
  return lines;
}

function checkLine(markers: readonly PcbMarker[] | null, changedSince: boolean): BoardTodo {
  if (markers === null) return line('check', false, 'Check', 'Check');
  if (changedSince) return line('check', false, 'CheckOld', 'Check');
  const { errors, warnings } = markerCounts(markers);
  return errors + warnings === 0 ? line('check', true, 'CheckDone', null) : line('check', false, 'CheckFound', 'Check', errors, warnings);
}
