import { CaseSide } from '@mintplayer/mercator-cad';
import { boardKey, type BoardName, type CaseProblem, type CaseProblemKind } from '@mintplayer/mercator-enclosure';

// What the enclosure's window says about a case (docs/mercator_multi_board_PRD.md D22, D24): the names of its sides, and its problems in words.

type Text = (key: string) => string;

export const SIDES: readonly { readonly side: CaseSide; readonly key: string }[] = [
  { side: CaseSide.Auto, key: 'app.caseSideAuto' },
  { side: CaseSide.None, key: 'app.caseSideNone' },
  { side: CaseSide.Front, key: 'app.caseSideFront' },
  { side: CaseSide.Right, key: 'app.caseSideRight' },
  { side: CaseSide.Back, key: 'app.caseSideBack' },
  { side: CaseSide.Left, key: 'app.caseSideLeft' },
  { side: CaseSide.Lid, key: 'app.caseSideLid' },
  { side: CaseSide.Floor, key: 'app.caseSideFloor' },
];

export const sideKey = (side: CaseSide): string => SIDES.find((one) => one.side === side)!.key;

const PROBLEMS: Readonly<Record<CaseProblemKind, string>> = {
  shape: 'app.caseProblemShape',
  'lid-screw': 'app.caseProblemLidScrew',
  'post-room': 'app.caseProblemPostRoom',
  'post-low': 'app.caseProblemPostLow',
  reach: 'app.caseProblemReach',
  'touches-case': 'app.caseProblemCase',
  'touches-lid': 'app.caseProblemLid',
  'touches-board': 'app.caseProblemBoard',
  'touches-post': 'app.caseProblemPost',
};

/** A length in mm as it is said: a tenth is as fine as anyone needs it. */
export const tenths = (value: number, language: string): string => (Math.round(value * 10) / 10).toLocaleString(language, { maximumFractionDigits: 1 });

/** A problem in words: what it is of, what it is with, and how much. `boardOf` names a board. */
export function problemText(text: Text, language: string, { kind, board, part, other, amount, count }: CaseProblem, boardOf: (board: BoardName) => string): string {
  const named = (name: BoardName | undefined, designator: string | undefined): string =>
    name === undefined ? '' : designator === undefined || designator === '' ? boardOf(name) : `${designator} (${boardOf(name)})`;
  return text(PROBLEMS[kind])
    .replace('{part}', named(board, part))
    .replace('{other}', named(other, other?.part))
    .replace('{amount}', amount === undefined ? '' : tenths(amount, language))
    .replace('{count}', String(count ?? 1));
}

/** Where a list of boards keeps the names the window gave them. */
export const boardNames = (boards: readonly (BoardName & { readonly label: string })[]): ((board: BoardName) => string) => {
  const names = new Map(boards.map((board) => [boardKey(board), board.label]));
  return (board) => names.get(boardKey(board)) ?? '';
};
