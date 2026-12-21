import { signal } from '@angular/core';
import { CadDocument, PcbBoard, PcbDesign, PcbImplementation } from '@mintplayer/mercator-cad';
import type { LayoutTab } from '@mintplayer/mercator-render';
import { describe, expect, it } from 'vitest';
import { BOARD_COLORS, boardsIn, DesignBoards } from './design-boards';

// Which board the page is about, and what it calls the boards (docs/mercator_multi_board_PRD.md D2, D42).

const TEXTS: Record<string, string> = { 'app.pcbLayoutTab': 'PCB layout', 'app.pcbBoardNumber': 'Board {n}', 'app.pcbImplementationNumber': 'Implementation {n}' };
const text = (key: string): string => TEXTS[key] ?? key;
const tab = (owner: string, board: LayoutTab['board']): LayoutTab => ({ name: owner, owner, model: board !== null, board });

function page(tabs: LayoutTab[]) {
  const activeOwner = signal<string | null>(null);
  const layouts = signal(tabs);
  const boards = new DesignBoards({ layouts, activeOwner, text });
  const show = (owner: string | null): void => {
    activeOwner.set(owner);
    boards.entered(owner);
  };
  return { boards, layouts, show };
}

const MAIN = { id: 2, implementation: 1, name: '' };
const DISPLAY = { id: 5, implementation: 1, name: 'Display' };
const PRODUCT = { id: 8, implementation: 7, name: '' };

describe('the board the page is about', () => {
  it('is the one in view, and stays it while a sheet is', () => {
    const { boards, layouts, show } = page([tab('M', MAIN), tab('D', DISPLAY), tab('S', null)]);
    expect(boards.active()?.id).toBe(2);
    show('D');
    expect(boards.active()?.id).toBe(5);
    show('S');
    expect(boards.active()?.id).toBe(5);
    // Its board is gone: the first one.
    layouts.set([tab('M', MAIN), tab('S', null)]);
    expect(boards.active()?.id).toBe(2);
    layouts.set([tab('S', null)]);
    expect(boards.active()).toBeNull();
  });

  it('is the one that was shown before, when the one in view is gone', () => {
    const { boards, layouts, show } = page([tab('M', MAIN), tab('D', DISPLAY), tab('P', PRODUCT), tab('S', null)]);
    show('M');
    show('D');
    show('P');
    layouts.set([tab('M', MAIN), tab('D', DISPLAY), tab('S', null)]);
    expect(boards.active()?.id).toBe(5);
    // Back again, by a redo: the page stays where it is.
    show('D');
    layouts.set([tab('M', MAIN), tab('D', DISPLAY), tab('P', PRODUCT), tab('S', null)]);
    expect(boards.active()?.id).toBe(5);
  });

  it('says which boards are beside it: those of its implementation', () => {
    const { boards, show } = page([tab('M', MAIN), tab('D', DISPLAY), tab('P', PRODUCT)]);
    expect(boards.beside().map(({ id }) => id)).toEqual([2, 5]);
    expect(boards.severalImplementations()).toBe(true);
    show('P');
    expect(boards.beside().map(({ id }) => id)).toEqual([8]);
    expect(boards.byId(5)?.owner).toBe('D');
    expect(boards.byId(99)).toBeNull();
  });
});

describe('a board', () => {
  it('has its own name, else its number among its implementation’s, and the only one is the layout', () => {
    const { boards } = page([tab('M', MAIN), tab('D', DISPLAY), tab('P', PRODUCT)]);
    expect(boards.all().map((board) => boards.nameOf(board))).toEqual(['Board 1', 'Display', 'PCB layout']);
    expect([boards.implementationName('', 1), boards.implementationName('Product', 1)]).toEqual(['Implementation 2', 'Product']);
  });

  it('has its own colour, else the one of its place', () => {
    const { boards } = page([tab('M', MAIN), tab('D', DISPLAY), tab('P', PRODUCT)]);
    expect(boards.all().map((board) => boards.colorOf(board, ''))).toEqual([BOARD_COLORS[0], BOARD_COLORS[1], BOARD_COLORS[0]]);
    expect(boards.colorOf(MAIN, '#123456')).toBe('#123456');
  });
});

describe('the boards of a design that is not open', () => {
  const board = (id: number, name: string): PcbBoard => Object.assign(new PcbBoard(), { id, name });

  it('are named as its own page names them, with the implementation before them when there are several', () => {
    const document = new CadDocument();
    expect(boardsIn(document, text)).toEqual([]);
    const design = Object.assign(new PcbDesign(), { kind: 'Design', boards: [board(5, 'Display'), board(2, ''), board(8, '')] });
    design.implementations = [Object.assign(new PcbImplementation(), { id: 1, boards: [5, 2] })];
    document.header.pcb = design;
    expect(boardsIn(document, text).map(({ id, name }) => [id, name])).toEqual([[2, 'Board 1'], [5, 'Display']]);
    design.implementations.push(Object.assign(new PcbImplementation(), { id: 7, name: 'Product', boards: [8] }));
    expect(boardsIn(document, text)).toEqual([
      { id: 2, implementation: 1, name: 'Implementation 1: Board 1' },
      { id: 5, implementation: 1, name: 'Implementation 1: Display' },
      { id: 8, implementation: 7, name: 'Product: PCB layout' },
    ]);
    design.kind = 'Footprint';
    expect(boardsIn(document, text)).toEqual([]);
  });
});
