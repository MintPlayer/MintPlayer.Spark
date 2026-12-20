import { CaseBoard, CaseModel, CaseOpening, EnclosureCase } from '@mintplayer/mercator-cad';
import type { BoardName } from './poses';

// Changing the numbers of a case (docs/mercator_multi_board_PRD.md D20-D22, D47). They are never changed in place: each change is one step of the drawing's undo.

/** The case as the stored classes. Its numbers travel between the page and its workers, where a class is lost. */
export function caseOf(settings: EnclosureCase): EnclosureCase {
  return Object.assign(new EnclosureCase(), settings, {
    boards: settings.boards.map((board) => Object.assign(new CaseBoard(), board)),
    openings: settings.openings.map((opening) => Object.assign(new CaseOpening(), opening)),
    model: settings.model === null ? null : Object.assign(new CaseModel(), settings.model),
  });
}

const sameName = (one: BoardName, other: BoardName): boolean => one.design === other.design && one.board === other.board;

/** One of the copies of a board that the enclosure's drawing shows: `copy` is its insert's handle. */
export interface BoardCopy extends BoardName {
  readonly copy: string | null;
}

const sameCopy = (one: BoardCopy, other: BoardCopy): boolean => sameName(one, other) && (one.copy ?? '') === (other.copy ?? '');

/** What is set of one board; the defaults for one that the case says nothing of. */
export const settingOfBoard = (settings: EnclosureCase, name: BoardCopy): CaseBoard =>
  settings.boards.find((board) => sameCopy(board, name)) ?? Object.assign(new CaseBoard(), { design: name.design, board: name.board, copy: name.copy ?? '' });

const isDefault = (value: CaseBoard | CaseOpening, names: readonly string[]): boolean => {
  const plain = (value instanceof CaseBoard ? new CaseBoard() : new CaseOpening()) as unknown as Record<string, unknown>;
  return Object.entries(value).every(([key, now]) => names.includes(key) || plain[key] === now);
};

/** The case with something else set of a board. A board that is as it would be anyway is not kept. */
export function withBoard(settings: EnclosureCase, name: BoardCopy, change: Partial<Pick<CaseBoard, 'height' | 'stand' | 'apart'>>): EnclosureCase {
  const next = caseOf(settings);
  const board = Object.assign(new CaseBoard(), settingOfBoard(settings, name), change);
  next.boards = [...next.boards.filter((other) => !sameCopy(other, name)), ...(isDefault(board, ['design', 'board', 'copy']) ? [] : [board])];
  return next;
}

export interface OpeningName extends BoardName {
  readonly connector: string;
}

const sameOpening = (one: OpeningName, other: OpeningName): boolean => sameName(one, other) && one.connector === other.connector;

/** What is set of one connector's opening. */
export const settingOfOpening = (settings: EnclosureCase, name: OpeningName): CaseOpening =>
  settings.openings.find((opening) => sameOpening(opening, name)) ?? Object.assign(new CaseOpening(), { design: name.design, board: name.board, connector: name.connector });

/** The case with something else set of an opening; one that is worked out again is not kept. */
export function withOpening(settings: EnclosureCase, name: OpeningName, change: Partial<Pick<CaseOpening, 'side' | 'width' | 'height' | 'along' | 'up'>>): EnclosureCase {
  const next = caseOf(settings);
  const opening = Object.assign(new CaseOpening(), settingOfOpening(settings, name), change);
  next.openings = [...next.openings.filter((other) => !sameOpening(other, name)), ...(isDefault(opening, ['design', 'board', 'connector']) ? [] : [opening])];
  return next;
}
