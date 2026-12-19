import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addFirstBoard, isBoardLayout, PcbDesign, readDxf, sendParts, sendSheet, type CadDocument } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { deleteBoardPlan, deleteImplementationPlan, newBoardPlan, newImplementationPlan, renameBoardPlan, renameImplementationPlan } from './pcb-board-plans';
import { isRefusal } from './document-edit';
import { sheetsOf } from './sheet-plans';

// The boards of a design and the ways it is built (docs/mercator_multi_board_PRD.md D2, D38, D42), on a document made from the template.

function open(): { document: CadDocument; design: PcbDesign } {
  const { document } = readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf'))));
  const design = Object.assign(new PcbDesign(), { kind: 'Design' });
  addFirstBoard(design, 2);
  document.header.pcb = design;
  return { document, design };
}
const layouts = (document: CadDocument): string[] => document.layouts().filter((layout) => isBoardLayout(document, layout)).map(({ name }) => name);
const refused = (plan: ReturnType<typeof newBoardPlan>): string | null => (isRefusal(plan) ? plan.refused : null);

describe('a new board', () => {
  it('gets a layout of its own, and the settings of the one it is like', () => {
    const { document, design } = open();
    const [main] = design.boards;
    main.rules.minTrackWidth = 0.123;
    main.fab = 'aisler';
    const plan = newBoardPlan(document, design.implementations[0].id, { name: ' Display ', copperLayers: 2, like: main.id });
    expect(refused(plan)).toBeNull();
    const board = design.boards[1];
    expect(board).toMatchObject({ name: 'Display', layout: 'Display', copperLayers: 2, fab: 'aisler' });
    expect(board.rules.minTrackWidth).toBe(0.123);
    expect(design.implementations[0].boards).toEqual([main.id, board.id]);
    expect(layouts(document)).toEqual(['Display']);
    // What stands on the sheets stays on the first board, so the new one starts empty.
    expect(design.implementations[0].sheets.map(({ sheet, board: of }) => [sheet, of])).toEqual(sheetsOf(document).map(({ name }) => [name, main.id]));
  });

  it('gets a layout by another name when a sheet has its own, or when a layout can’t have it', () => {
    const { document, design } = open();
    const [{ id }] = design.implementations;
    const [sheet] = sheetsOf(document);
    newBoardPlan(document, id, { name: sheet.name, copperLayers: 2 });
    newBoardPlan(document, id, { name: 'Front/back: 2', copperLayers: 2 });
    expect(design.boards.map(({ name }) => name)).toEqual(['', sheet.name, 'Front/back: 2']);
    expect(layouts(document)).toEqual([`${sheet.name} (2)`, 'Front back 2']);
  });

  it('is refused without a name, with one that another has, and in an implementation that is gone', () => {
    const { document, design } = open();
    const [{ id }] = design.implementations;
    newBoardPlan(document, id, { name: 'Display', copperLayers: 2 });
    expect(refused(newBoardPlan(document, id, { name: ' ', copperLayers: 2 }))).toBe('empty');
    expect(refused(newBoardPlan(document, id, { name: 'DISPLAY', copperLayers: 2 }))).toBe('taken');
    expect(refused(newBoardPlan(document, id, { name: 'x'.repeat(121), copperLayers: 2 }))).toBe('invalid');
    expect(refused(newBoardPlan(document, 999, { name: 'Other', copperLayers: 2 }))).toBe('unknown');
    document.header.pcb = null;
    expect(refused(newBoardPlan(document, id, { name: 'Other', copperLayers: 2 }))).toBe('unknown');
    expect(design.boards).toHaveLength(2);
  });
});

describe('a board that is there', () => {
  const two = () => {
    const opened = open();
    newBoardPlan(opened.document, opened.design.implementations[0].id, { name: 'Display', copperLayers: 2 });
    const [main, display] = opened.design.boards;
    return { ...opened, main, display };
  };

  it('gets another name, and its layout with it', () => {
    const { document, design, main, display } = two();
    expect(refused(renameBoardPlan(document, display.id, 'Front'))).toBeNull();
    expect([display.name, display.layout, layouts(document)]).toEqual(['Front', 'Front', ['Front']]);
    // Only the letters: the layout keeps its name.
    renameBoardPlan(document, display.id, 'FRONT');
    expect([display.name, display.layout]).toEqual(['FRONT', 'Front']);
    renameBoardPlan(document, main.id, 'Main');
    expect([main.name, main.layout]).toEqual(['Main', '']);
    expect(refused(renameBoardPlan(document, main.id, 'front'))).toBe('taken');
    expect(refused(renameBoardPlan(document, 999, 'Other'))).toBe('unknown');
    expect(design.boards).toHaveLength(2);
  });

  it('goes with its layout and what was chosen for it, but not the last one', () => {
    const { document, design, main, display } = two();
    const [implementation] = design.implementations;
    sendParts(implementation, [7], display.id);
    sendParts(implementation, [8], main.id);
    sendSheet(implementation, 'Screen', display.id);
    expect(refused(deleteBoardPlan(document, display.id))).toBeNull();
    expect(design.boards).toEqual([main]);
    expect(layouts(document)).toEqual([]);
    expect(implementation.parts.map(({ part }) => part)).toEqual([8]);
    expect(implementation.sheets.some(({ sheet }) => sheet === 'Screen')).toBe(false);
    expect(refused(deleteBoardPlan(document, main.id))).toBe('last');
    expect(refused(deleteBoardPlan(document, display.id))).toBe('unknown');
  });

  it('may be the one in model space: that is empty then, and the next board takes it', () => {
    const { document, design, main, display } = two();
    deleteBoardPlan(document, main.id);
    expect(design.boards).toEqual([display]);
    newBoardPlan(document, design.implementations[0].id, { name: 'Main', copperLayers: 2 });
    expect(design.boards[1]).toMatchObject({ name: 'Main', layout: '' });
  });
});

describe('another way to build the design', () => {
  it('has boards of its own, a name of its own, and goes with its boards', () => {
    const { document, design } = open();
    expect(refused(newImplementationPlan(document, 'Product', [{ name: '', copperLayers: 2 }, { name: 'Display', copperLayers: 2 }]))).toBeNull();
    const [first, product] = design.implementations;
    expect([product.name, product.boards.length, product.sheets]).toEqual(['Product', 2, []]);
    expect(layouts(document)).toEqual(['Board', 'Display']);
    expect(refused(newImplementationPlan(document, 'product', [{ name: '', copperLayers: 2 }]))).toBe('taken');

    expect(refused(renameImplementationPlan(document, first.id, 'PRODUCT'))).toBe('taken');
    expect(refused(renameImplementationPlan(document, first.id, 'Prototype'))).toBeNull();
    expect(first.name).toBe('Prototype');
    expect(refused(renameImplementationPlan(document, 999, 'Other'))).toBe('unknown');

    expect(refused(deleteImplementationPlan(document, product.id))).toBeNull();
    expect([design.implementations, design.boards.length, layouts(document)]).toEqual([[first], 1, []]);
    expect(refused(deleteImplementationPlan(document, first.id))).toBe('last');
    expect(refused(deleteImplementationPlan(document, product.id))).toBe('unknown');
  });

  it('is refused without a board, and in a drawing that is no design', () => {
    const { document } = open();
    expect(refused(newImplementationPlan(document, 'Empty', []))).toBe('invalid');
    document.header.pcb = null;
    expect(refused(newImplementationPlan(document, 'Product', [{ name: '', copperLayers: 2 }]))).toBe('unknown');
  });
});
