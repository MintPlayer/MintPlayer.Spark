import { computed, signal, type Signal } from '@angular/core';
import { boardsOf, type CadDocument } from '@mintplayer/mercator-cad';
import type { BoardTab, LayoutTab } from '@mintplayer/mercator-render';

// Which board of a design the page is about (docs/mercator_multi_board_PRD.md D2, D42): the one in view, or the one shown last while a
// sheet is. Its tab says which that is, so nothing here waits for the worker.

/** What the page gives: its layouts and the one in view, and the texts. */
export interface DesignBoardsHost {
  readonly layouts: Signal<readonly LayoutTab[]>;
  readonly activeOwner: Signal<string | null>;
  text(key: string): string;
}

/** A board with the space it stands in, by its block record's handle. */
export interface BoardPlace extends BoardTab {
  readonly owner: string;
}

/** What the boards are marked with on the sheets (D7) until the user chooses, in their order. */
export const BOARD_COLORS: readonly string[] = ['#1f77b4', '#e07b00', '#2a9d4a', '#c2185b', '#7b4fb5', '#00a5a5', '#a67c00', '#6b7280'];

/** The board of a part that was sent to none (D3), as the model has it. */
export const ON_NO_BOARD = -1;

const numbered = (text: (key: string) => string, key: string, at: number): string => text(key).replace('{n}', String(at + 1));

/** A board's name among its implementation's: its own, else "PCB layout" for the only one and "Board 2" for one among others. */
function boardName(text: (key: string) => string, { id, name }: { readonly id: number; readonly name: string }, boards: readonly { readonly id: number }[]): string {
  if (name !== '') return name;
  return boards.length < 2 ? text('app.pcbLayoutTab') : numbered(text, 'app.pcbBoardNumber', boards.findIndex((board) => board.id === id));
}

/** An implementation's name: its own, else its number. */
const implementationName = (text: (key: string) => string, name: string, at: number): string => (name !== '' ? name : numbered(text, 'app.pcbImplementationNumber', at));

/** The boards of a design that isn't the open one, by the names the page gives them; with several implementations, the implementation's comes first. */
export function boardsIn(document: CadDocument, text: (key: string) => string): { readonly id: number; readonly name: string; readonly implementation: number }[] {
  const design = document.header.pcb;
  if (design === null || design.kind !== 'Design') return [];
  return design.implementations.flatMap((implementation, at) => {
    const boards = boardsOf(design, implementation).sort((a, b) => a.id - b.id);
    return boards.map((board) => {
      const name = boardName(text, board, boards);
      return { id: board.id, implementation: implementation.id, name: design.implementations.length < 2 ? name : `${implementationName(text, implementation.name, at)}: ${name}` };
    });
  });
}

export class DesignBoards {
  /** The design's boards, of every implementation. */
  readonly all = computed<readonly BoardPlace[]>(() => this.host.layouts().flatMap(({ owner, board }) => (board === null ? [] : [{ ...board, owner }])));
  private readonly shownLast = signal<string | null>(null);

  /** The board the page is about: the one in view, else the one that was last, else the first. Null for a drawing that is no design. */
  readonly active = computed<BoardPlace | null>(() => {
    const all = this.all();
    return all.find(({ owner }) => owner === this.host.activeOwner()) ?? all.find(({ owner }) => owner === this.shownLast()) ?? all[0] ?? null;
  });

  /** The boards of the implementation that board is of: the ones the tabs show. */
  readonly beside = computed<readonly BoardPlace[]>(() => this.all().filter(({ implementation }) => implementation === this.active()?.implementation));

  /** Whether the design is built in more than one way: only then the page says which one a board is of. */
  readonly severalImplementations = computed(() => new Set(this.all().map(({ implementation }) => implementation)).size > 1);

  constructor(private readonly host: DesignBoardsHost) {}

  /** A layout came in view. */
  entered(owner: string | null): void {
    if (this.all().some((board) => board.owner === owner)) this.shownLast.set(owner);
  }

  byId(id: number | null): BoardPlace | null {
    return this.all().find((board) => board.id === id) ?? null;
  }

  /** A board's name: its own, else "PCB layout" for the only one of its implementation and "Board 2" for one among others. */
  nameOf(board: BoardTab): string {
    return boardName((key) => this.host.text(key), board, this.boardsOf(board.implementation));
  }

  /** An implementation's name: its own, else its number. */
  implementationName(name: string, at: number): string {
    return implementationName((key) => this.host.text(key), name, at);
  }

  /** What a board is marked with: its own colour, else the one of its place among its implementation's boards. */
  colorOf({ id, implementation }: BoardTab, own: string): string {
    return own !== '' ? own : BOARD_COLORS[Math.max(0, this.boardsOf(implementation).findIndex((board) => board.id === id)) % BOARD_COLORS.length];
  }

  private boardsOf(implementation: number): BoardPlace[] {
    return this.all().filter((board) => board.implementation === implementation);
  }
}
