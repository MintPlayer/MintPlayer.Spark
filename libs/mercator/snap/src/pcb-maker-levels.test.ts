import { PcbBoard, PcbDesign, PcbImplementation, PcbPanel, PcbPanelBoard, PcbRules } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { applyMakers, boardMaker, makerFor, noMaker, panelMakers, pinBoards, type MakerPlace } from './pcb-maker-levels';
import { makerOf, sizesOf, type PcbMakerFacts, type PcbSizes } from './pcb-rules';

// Whose choice a board's maker is (docs/mercator_pcb_capabilities_PRD.md C-D1 to C-D6).

const sizes = (clearance: number, trackWidth: number, viaDiameter: number, viaDrill: number): PcbSizes => ({ clearance, trackWidth, viaDiameter, viaDrill });
const maker = (id: string, over: Partial<PcbMakerFacts> = {}): PcbMakerFacts => ({ ...makerOf(new PcbRules()), id, name: id.toUpperCase(), checked: '2026-12-01', start: sizes(0.4, 0.6, 3, 1), ...over });
const HAND = maker('hand');
const FAB = maker('fab', { platesHoles: true, start: sizes(0.2, 0.25, 0.6, 0.3) });
const DRAWN = sizesOf(new PcbRules());

/** A design with boards 1 and 2 in implementation 10, and board 3 in 11. */
function designOf(): PcbDesign {
  const design = new PcbDesign();
  design.boards.push(...[1, 2, 3].map((id) => Object.assign(new PcbBoard(), { id, name: `B${id}` })));
  design.implementations.push(Object.assign(new PcbImplementation(), { id: 10, boards: [1, 2] }), Object.assign(new PcbImplementation(), { id: 11, boards: [3] }));
  return design;
}

describe('the maker of a board', () => {
  it.each<[string, Partial<MakerPlace>, string, ReturnType<typeof makerFor>]>([
    ['its own', { now: 'fab', from: 'board', implementation: 'hand' }, 'other', { source: 'board', id: 'fab' }],
    ["its implementation's", { now: 'fab', from: 'above', implementation: 'hand' }, 'other', { source: 'implementation', id: 'hand' }],
    ["the account's", { from: 'above' }, 'other', { source: 'account', id: 'other' }],
    ['nobody', { now: 'fab', from: 'above' }, '', { source: 'none', id: '' }],
    ['the one it was ordered from', { now: 'fab', from: 'above', pinned: '2026-12-01', implementation: 'hand' }, 'other', { source: 'pinned', id: 'fab' }],
    ['the one a board from before the levels has', { now: 'fab', implementation: 'hand' }, 'other', { source: 'board', id: 'fab' }],
    ["the implementation's, for a board from before that had none", { implementation: 'hand' }, '', { source: 'implementation', id: 'hand' }],
  ])('is %s', (_, place, account, expected) => {
    expect(makerFor({ now: '', from: '', pinned: '', implementation: '', ...place }, account)).toEqual(expected);
  });

  it('is only taken when the board does not have it, with its numbers as they are now', () => {
    const { start: _, ...copy } = HAND;
    expect(boardMaker(1, copy, DRAWN, HAND, null)).toBeNull();
    expect(boardMaker(1, copy, DRAWN, { ...HAND, viasUnderParts: false }, null)).toEqual({ board: 1, maker: { ...copy, viasUnderParts: false } });
    expect(boardMaker(1, noMaker(), DRAWN, null, null)).toBeNull();
    expect(boardMaker(1, copy, DRAWN, null, null)).toEqual({ board: 1, maker: noMaker() });
  });

  it('brings its sizes, but not to a board that came with its own and that nobody made yet', () => {
    const imported = sizes(0.15, 0.2, 0.5, 0.25);
    expect(boardMaker(1, noMaker(), DRAWN, HAND, null)?.sizes).toEqual(HAND.start);
    expect(boardMaker(1, noMaker(), DRAWN, HAND, sizes(0.5, 0.8, 2.4, 1))?.sizes).toEqual(sizes(0.5, 0.8, 2.4, 1));
    expect(boardMaker(1, noMaker(), imported, HAND, null)?.sizes).toBeUndefined();
    const { start: _, ...copy } = HAND;
    expect(boardMaker(1, copy, imported, FAB, null)?.sizes).toEqual(FAB.start);
  });
});

describe('makers put in a design', () => {
  it('come with the choice, for the boards that are named; those whose holes are plated by it are given', () => {
    const design = designOf();
    const { start: _, ...copy } = FAB;
    const replated = applyMakers(design, { level: 'implementation', implementation: 10, maker: FAB }, [1, 2].map((board) => ({ board, maker: copy })));
    expect(replated.map(({ id }) => id)).toEqual([1, 2]);
    expect(design.implementations.map((one) => [one.maker, one.makerName])).toEqual([['fab', 'FAB'], ['', '']]);
    expect(design.boards.map(({ rules, makerFrom }) => [rules.maker, makerFrom])).toEqual([['fab', 'above'], ['fab', 'above'], ['', '']]);
    expect(applyMakers(design, null, [{ board: 1, maker: copy }])).toEqual([]);
  });

  it('are one board\'s own, until it follows again', () => {
    const design = designOf();
    applyMakers(design, { level: 'board', board: 2, own: true }, [{ board: 2, maker: FAB }]);
    expect([design.boards[1].makerFrom, design.boards[1].rules.maker]).toEqual(['board', 'fab']);
    applyMakers(design, { level: 'board', board: 2, own: false }, [{ board: 2, maker: HAND }]);
    expect([design.boards[1].makerFrom, design.boards[1].rules.maker]).toEqual(['above', 'hand']);
  });

  it('leave a board alone whose files are made, until it is chosen for that board', () => {
    const design = designOf();
    applyMakers(design, null, [{ board: 1, maker: FAB }]);
    expect(pinBoards(design.boards, '2026-12-25')).toBe(true);
    // Nobody makes the others, so there is nothing to hold on to.
    expect(design.boards.map(({ pinned }) => pinned)).toEqual(['2026-12-25', '', '']);
    expect(pinBoards(design.boards, '2026-12-26')).toBe(false);
    applyMakers(design, null, [{ board: 1, maker: HAND }]);
    expect(design.boards[0].rules.maker).toBe('fab');
    applyMakers(design, { level: 'board', board: 1, own: false }, [{ board: 1, maker: HAND }]);
    expect([design.boards[0].rules.maker, design.boards[0].pinned]).toEqual(['hand', '']);
  });

  it('are named when the boards of one panel have different ones', () => {
    const design = designOf();
    applyMakers(design, null, [{ board: 1, maker: FAB }]);
    expect(panelMakers(design, design.boards[0])).toEqual([]);
    design.implementations[0].panel = Object.assign(new PcbPanel(), { boards: [1, 2].map((board) => Object.assign(new PcbPanelBoard(), { board })) });
    expect(panelMakers(design, design.boards[0])).toEqual(['FAB', '?']);
    applyMakers(design, null, [{ board: 2, maker: FAB }]);
    expect(panelMakers(design, design.boards[0])).toEqual([]);
    expect(panelMakers(design, design.boards[2])).toEqual([]);
  });
});
