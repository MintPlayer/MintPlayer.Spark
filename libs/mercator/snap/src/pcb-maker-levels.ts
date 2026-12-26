import { boardsOf, implementationOf, PcbRules, type PcbBoard, type PcbDesign } from '@mintplayer/mercator-cad';
import { makerDiffers, makerOf, sizesOf, startSizes, takeMaker, type PcbMakerCopy, type PcbMakerFacts, type PcbSizes } from './pcb-rules';

// Whose choice a board's maker is (docs/mercator_pcb_capabilities_PRD.md C-D1 to C-D5): the board's own, else its implementation's, else the
// account's, else nobody's. A board stores the maker and the numbers it is checked with, which the editor keeps up to date until its files for the
// fab are made: then they stay as they are.

/** Where a board's maker comes from. */
export type MakerSource = 'pinned' | 'board' | 'implementation' | 'account' | 'none';

/** What says who makes a board, as the page has it. */
export interface MakerPlace {
  /** The maker it has now; empty for none. */
  readonly now: string;
  /** `PcbBoard.makerFrom` and `PcbBoard.pinned`. */
  readonly from: string;
  readonly pinned: string;
  /** Its implementation's maker; empty when that follows the account. */
  readonly implementation: string;
}

/** The maker a board has to have, and why; `account` is empty when the account has none. */
export function makerFor({ now, from, pinned, implementation }: MakerPlace, account: string): { readonly source: MakerSource; readonly id: string } {
  if (pinned !== '') return { source: 'pinned', id: now };
  // A board from before the three levels has no word on it: one with a maker chose it.
  if (from === 'board' || (from === '' && now !== '')) return { source: 'board', id: now };
  if (implementation !== '') return { source: 'implementation', id: implementation };
  return account === '' ? { source: 'none', id: '' } : { source: 'account', id: account };
}

/** The numbers of a board that nobody makes yet. */
export const noMaker = (): PcbMakerCopy => makerOf(new PcbRules());

/** Whether a board has a maker's numbers as they are now, their name and the day of their check too. */
export const hasMaker = (mine: PcbMakerCopy, maker: PcbMakerCopy): boolean => mine.id === maker.id && mine.name === maker.name && mine.checked === maker.checked && !makerDiffers(mine, maker);

/** A board gets another maker, or the numbers of its own as they are now. `sizes` is what its copper is drawn with from now on; it keeps its own without. */
export interface BoardMaker {
  readonly board: number;
  readonly maker: PcbMakerCopy;
  readonly sizes?: PcbSizes;
}

/** What the user chose, and for what: a maker, or (null) to follow what is above it. */
export type MakerChoice =
  | { readonly level: 'board'; readonly board: number; readonly own: boolean }
  | { readonly level: 'implementation'; readonly implementation: number; readonly maker: { readonly id: string; readonly name: string } | null };

/** What a new board is drawn with before anybody makes it. */
const UNCHOSEN = JSON.stringify(sizesOf(new PcbRules()));

/**
 * What a board takes over from a maker; null when it has it. Another one brings the sizes it starts with, or those the user drew with last for them. A
 * board that nobody made yet keeps the ones it came with, an import's, as wishes (C-D11).
 */
export function boardMaker(board: number, mine: PcbMakerCopy, drawn: PcbSizes, maker: PcbMakerFacts | null, last: PcbSizes | null): BoardMaker | null {
  if (maker === null) return mine.id === '' ? null : { board, maker: noMaker() };
  if (hasMaker(mine, maker)) return null;
  const { start, ...copy } = maker;
  const keeps = mine.id === maker.id || (mine.id === '' && JSON.stringify(sizesOf(drawn)) !== UNCHOSEN);
  return { board, maker: copy, ...(keeps ? {} : { sizes: startSizes({ ...copy, start }, last) }) };
}

/**
 * Puts a choice and the makers that come of it in the design. Gives the boards whose holes are plated now and were not, or the other way round. No
 * net class and nothing that is drawn changes (C-D12).
 */
export function applyMakers(design: PcbDesign, choice: MakerChoice | null, boards: readonly BoardMaker[]): PcbBoard[] {
  if (choice?.level === 'implementation') {
    const implementation = design.implementations.find(({ id }) => id === choice.implementation);
    if (implementation !== undefined) Object.assign(implementation, { maker: choice.maker?.id ?? '', makerName: choice.maker?.name ?? '' });
  }
  if (choice?.level === 'board') {
    const board = design.boards.find(({ id }) => id === choice.board);
    if (board !== undefined) Object.assign(board, { makerFrom: choice.own ? 'board' : 'above', pinned: '' });
  }
  const changed: PcbBoard[] = [];
  for (const { board: id, maker, sizes } of boards) {
    const board = design.boards.find((candidate) => candidate.id === id);
    if (board === undefined || board.pinned !== '') continue;
    const plated = board.rules.platesHoles;
    // A board from before, which followed nothing yet, says so from here on.
    if (board.makerFrom === '') board.makerFrom = board.rules.maker === '' ? 'above' : 'board';
    if (board.rules.maker !== maker.id) Object.assign(board, { fab: '', bottomParts: '' });
    takeMaker(board.rules, maker, sizes);
    if (board.rules.platesHoles !== plated) changed.push(board);
  }
  return changed;
}

/** The files for the fab are made: the boards keep their maker and its numbers from here on (C-D3). Whether one was not pinned yet. */
export function pinBoards(boards: readonly PcbBoard[], day: string): boolean {
  let pinned = false;
  for (const board of boards) {
    if (board.pinned !== '' || board.rules.maker === '') continue;
    if (board.makerFrom === '') board.makerFrom = 'board';
    board.pinned = day;
    pinned = true;
  }
  return pinned;
}

/** The boards of a panel that another maker makes than its first (C-D6): a panel is ordered as one. Empty when they agree. */
export function panelMakers(design: PcbDesign, board: PcbBoard): string[] {
  const implementation = implementationOf(design, board);
  if (implementation === null || implementation.panel === null) return [];
  const on = new Set(implementation.panel.boards.map(({ board: id }) => id));
  if (!on.has(board.id)) return [];
  const makers = new Map(boardsOf(design, implementation).filter(({ id }) => on.has(id)).map(({ rules }) => [rules.maker, rules.makerName]));
  return makers.size < 2 ? [] : [...makers.values()].map((name) => name || '?');
}
