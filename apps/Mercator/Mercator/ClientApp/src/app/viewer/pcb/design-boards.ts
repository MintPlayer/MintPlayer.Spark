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
    const boards = this.all().filter((board) => board.implementation === implementation);
    if (boards.length < 2) return this.host.text('app.pcbLayoutTab');
    return this.host.text('app.pcbBoardNumber').replace('{n}', String(boards.findIndex((board) => board.id === id) + 1));
  }
}
