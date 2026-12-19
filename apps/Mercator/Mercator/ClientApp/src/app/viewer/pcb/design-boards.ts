import { computed, signal, type Signal } from '@angular/core';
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
  nameOf({ id, implementation, name }: BoardTab): string {
    if (name !== '') return name;
    const boards = this.boardsOf(implementation);
    if (boards.length < 2) return this.host.text('app.pcbLayoutTab');
    return this.numbered('app.pcbBoardNumber', boards.findIndex((board) => board.id === id));
  }

  /** An implementation's name: its own, else its number. */
  implementationName(name: string, at: number): string {
    return name !== '' ? name : this.numbered('app.pcbImplementationNumber', at);
  }

  /** What a board is marked with: its own colour, else the one of its place among its implementation's boards. */
  colorOf({ id, implementation }: BoardTab, own: string): string {
    return own !== '' ? own : BOARD_COLORS[Math.max(0, this.boardsOf(implementation).findIndex((board) => board.id === id)) % BOARD_COLORS.length];
  }

  private boardsOf(implementation: number): BoardPlace[] {
    return this.all().filter((board) => board.implementation === implementation);
  }

  private numbered(key: string, at: number): string {
    return this.host.text(key).replace('{n}', String(at + 1));
  }
}
