import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BlockRecord,
  Layer,
  Layout,
  ON_NO_BOARD,
  PcbBoard,
  PcbDesign,
  PcbImplementation,
  PcbLayer,
  PcbLayerRole,
  addFirstBoard,
  boardAsked,
  boardById,
  boardCopperLayers,
  boardOfOwner,
  boardOfPart,
  boardOfSpace,
  boardSpace,
  boardsBeside,
  boardsOf,
  choosePartFootprint,
  footprintOfPart,
  implementationOf,
  isBoardLayout,
  readDxf,
  sendParts,
  sendSheet,
  type CadDocument,
} from './index';

// The boards of a design (docs/mercator_multi_board_PRD.md D2, D3, D5, D42).

const template = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

/** A design with a board in model space and one in a layout of its own, and a second way to build it with a board of its own. */
function design(copper = 4): { document: CadDocument; pcb: PcbDesign; main: PcbBoard; display: PcbBoard; small: PcbBoard } {
  const document = template();
  let seed = document.header.handleSeed;
  for (let index = 0; index < copper; index++) {
    const layer = new Layer(`Copper ${index}`);
    layer.handle = seed++;
    layer.pcb = Object.assign(new PcbLayer(), { role: PcbLayerRole.Copper, copper: index });
    document.layers.add(layer);
  }
  const pcb = Object.assign(new PcbDesign(), { kind: 'Design' });
  addFirstBoard(pcb, copper);
  const [main] = pcb.boards;
  const display = Object.assign(new PcbBoard(), { id: pcb.nextId++, layout: 'Display', copperLayers: 2 });
  const small = Object.assign(new PcbBoard(), { id: pcb.nextId++, layout: 'Small', copperLayers: 1 });
  pcb.boards.push(display, small);
  pcb.implementations[0].boards.push(display.id);
  pcb.implementations.push(Object.assign(new PcbImplementation(), { id: pcb.nextId++, boards: [small.id] }));
  document.header.pcb = pcb;
  for (const name of ['Display', 'Small']) {
    const block = new BlockRecord(`*Paper_Space_${name}`);
    block.handle = seed++;
    document.blockRecords.add(block);
    const layout = Object.assign(new Layout(), { name, associatedBlock: block });
    layout.handle = seed++;
    const layouts = document.layouts();
    document.layouts = () => [...layouts, layout];
  }
  document.header.handleSeed = seed;
  return { document, pcb, main, display, small };
}

describe('the space a board stands in', () => {
  it('is model space for the one without a layout, and its layout for another', () => {
    const { document, main, display } = design();
    expect(boardSpace(document, main)).toBe(document.modelSpace());
    expect(boardSpace(document, display)!.name).toBe('*Paper_Space_Display');
    expect(boardOfSpace(document, document.modelSpace()!.handle)).toBe(main);
    expect(boardOfSpace(document, boardSpace(document, display)!.handle)).toBe(display);
    expect(boardOfOwner(document, boardSpace(document, display)!.handle.toString(16).toUpperCase())).toBe(display);
  });

  it('is no sheet, and a sheet is no board', () => {
    const { document } = design();
    const named = (name: string): Layout => document.layouts().find((layout) => layout.name === name)!;
    expect(isBoardLayout(document, named('Display'))).toBe(true);
    const sheet = document.layouts().find((layout) => layout.associatedBlock !== null && layout.associatedBlock !== document.modelSpace() && !['Display', 'Small'].includes(layout.name))!;
    expect(isBoardLayout(document, sheet)).toBe(false);
    expect(boardOfSpace(document, sheet.associatedBlock!.handle)).toBeNull();
  });

  it('is gone with its layout, and a drawing that is no design has no boards', () => {
    const { document, display } = design();
    display.layout = 'Elsewhere';
    expect(boardSpace(document, display)).toBeNull();
    document.header.pcb = null;
    expect(boardOfSpace(document, document.modelSpace()!.handle)).toBeNull();
    expect(boardAsked(document, null)).toBeNull();
  });
});

describe('the board a question is about', () => {
  it('is the one named, else the one the command runs on, else the first', () => {
    const { document, main, display, small } = design();
    const owner = boardSpace(document, display)!.handle.toString(16).toUpperCase();
    expect(boardAsked(document, owner, small.id)).toBe(small);
    expect(boardAsked(document, owner)).toBe(display);
    expect(boardAsked(document, owner, 999)).toBe(display);
    expect(boardAsked(document, null)).toBe(main);
  });
});

describe('an implementation', () => {
  it('has its boards in its own order, and a board has one implementation', () => {
    const { pcb, main, display, small } = design();
    pcb.implementations[0].boards = [display.id, main.id, 999];
    expect(boardsOf(pcb, pcb.implementations[0])).toEqual([display, main]);
    expect(implementationOf(pcb, small)).toBe(pcb.implementations[1]);
    expect(boardsBeside(pcb, main)).toEqual([display, main]);
    expect(boardById(pcb, small.id)).toBe(small);
    expect(boardById(pcb, 999)).toBeNull();
  });

  it('has one board in a new design, and a design with boards keeps them', () => {
    const { pcb } = design();
    const before = pcb.nextId;
    addFirstBoard(pcb);
    expect([pcb.boards.length, pcb.nextId]).toEqual([3, before]);
  });
});

describe('the board of a part', () => {
  it('is its own choice, else its sheets’ when they agree, else none yet', () => {
    const { pcb, main, display } = design();
    const [implementation] = pcb.implementations;
    expect(boardOfPart(implementation, 7, ['Power'])).toBeNull();
    sendSheet(implementation, 'Power', main.id);
    sendSheet(implementation, 'Screen', display.id);
    expect(boardOfPart(implementation, 7, ['POWER'])).toBe(main.id);
    expect(boardOfPart(implementation, 7, ['Power', 'Screen'])).toBeNull();
    expect(boardOfPart(implementation, 7, ['Power', 'Other'])).toBeNull();
    expect(boardOfPart(implementation, 7, [])).toBeNull();
    sendParts(implementation, [7, 5], display.id);
    expect(boardOfPart(implementation, 7, ['Power'])).toBe(display.id);
    sendParts(implementation, [7], ON_NO_BOARD);
    expect(boardOfPart(implementation, 7, ['Power'])).toBe(ON_NO_BOARD);
    expect(implementation.parts.map(({ part }) => part)).toEqual([5, 7]);
    sendSheet(implementation, 'power', null);
    expect(implementation.sheets.map(({ sheet }) => sheet)).toEqual(['Screen']);
  });

  it('is the only board there is, unless the part was taken off it', () => {
    const { pcb, small } = design();
    const [, implementation] = pcb.implementations;
    expect(boardOfPart(implementation, 7, ['Power'])).toBe(small.id);
    sendParts(implementation, [7], ON_NO_BOARD);
    expect(boardOfPart(implementation, 7, ['Power'])).toBe(ON_NO_BOARD);
  });

  it('is not a board that is gone', () => {
    const { pcb, display } = design();
    const [implementation] = pcb.implementations;
    sendParts(implementation, [7], display.id);
    implementation.boards = implementation.boards.filter((id) => id !== display.id);
    implementation.boards.push(999);
    expect(boardOfPart(implementation, 7, [])).toBeNull();
  });
});

describe('the footprint of a part', () => {
  it('is the implementation’s own choice, else the schematic’s', () => {
    const { pcb } = design();
    const [implementation] = pcb.implementations;
    expect(footprintOfPart(implementation, 7, 'R0603')).toBe('R0603');
    choosePartFootprint(implementation, 7, 'R_Axial', 'R0603');
    expect(footprintOfPart(implementation, 7, 'R0603')).toBe('R_Axial');
    choosePartFootprint(implementation, 7, 'R0603', 'R0603');
    expect(implementation.footprints).toEqual([]);
  });
});

describe('the copper layers of a board', () => {
  it('are the top, the bottom, and the inner ones from the top', () => {
    const { document, main, display, small } = design(4);
    const names = (board: PcbBoard | null): string[] => boardCopperLayers(document, board).map((layer) => layer.name);
    expect(names(main)).toEqual(['Copper 0', 'Copper 1', 'Copper 2', 'Copper 3']);
    expect(names(display)).toEqual(['Copper 0', 'Copper 3']);
    expect(names(small)).toEqual(['Copper 0']);
    expect(names(null)).toHaveLength(4);
    display.copperLayers = 3;
    expect(names(display)).toEqual(['Copper 0', 'Copper 1', 'Copper 3']);
    display.copperLayers = 0;
    expect(names(display)).toHaveLength(4);
    display.copperLayers = 8;
    expect(names(display)).toHaveLength(4);
  });
});
