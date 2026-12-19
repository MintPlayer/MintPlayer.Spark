import type { BlockRecord } from './generated/blocks/blockrecord';
import type { CadDocument } from './generated/document';
import type { Layout } from './generated/objects/layout';
import { PcbBoard, PcbImplementation, PcbLayerRole, PcbPartBoard, PcbPartFootprint, PcbSheetBoard, type PcbDesign } from './generated/pcb/pcb';
import type { Layer } from './generated/tables/layer';

// The boards of a design (docs/mercator_multi_board_PRD.md D2, D3, D5, D42). A board stands in model space or in a layout of its own,
// and belongs to one implementation, which says which part is on which of its boards. No code asks which board is the first: it asks
// which space a board is in (`boardSpace`), or which board a space is of (`boardOfSpace`).

/** On no board: the part stays in the parts list and has no place to wait for (D3). */
export const ON_NO_BOARD = -1;

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** A new design's one implementation with its one board, in model space; nothing when the design has boards. */
export function addFirstBoard(design: PcbDesign, copperLayers = 2): void {
  if (design.boards.length > 0) return;
  const board = Object.assign(new PcbBoard(), { id: design.nextId++, copperLayers });
  design.boards = [board];
  design.implementations = [Object.assign(new PcbImplementation(), { id: design.nextId++, boards: [board.id] })];
}

export const boardById = (design: PcbDesign, id: number): PcbBoard | null => design.boards.find((board) => board.id === id) ?? null;

/**
 * The board a question or a change is about: the one `asked` for, else the one whose space `owner` is, else the design's first. Null for a
 * drawing that is no design.
 */
export function boardAsked(document: CadDocument, owner: string | null, asked?: number | null): PcbBoard | null {
  const design = document.header.pcb;
  if (design === null || design.kind !== 'Design') return null;
  const named = asked === undefined || asked === null ? null : boardById(design, asked);
  return named ?? (owner === null ? null : boardOfOwner(document, owner)) ?? design.boards[0] ?? null;
}

/** The board a link to a design names by its id (D21); the design's first for a link that names none. Null when the design has it no longer. */
export const linkedBoard = (design: PcbDesign, id: number): PcbBoard | null => (id === 0 ? (design.boards[0] ?? null) : boardById(design, id));

/** The block record a board's shapes are in; null when its layout is gone. */
export function boardSpace(document: CadDocument, board: PcbBoard): BlockRecord | null {
  if (board.layout === '') return document.modelSpace();
  return document.layouts().find((layout) => sameName(layout.name, board.layout))?.associatedBlock ?? null;
}

/** The board a space is of, by the handle of its block record; null for a sheet, and for a drawing that is no design. */
export function boardOfSpace(document: CadDocument, space: number | null | undefined): PcbBoard | null {
  const design = document.header.pcb;
  if (design === null || design.kind !== 'Design' || space === null || space === undefined) return null;
  const inModel = document.modelSpace()?.handle === space;
  const name = inModel ? '' : document.layouts().find((layout) => layout.associatedBlock?.handle === space)?.name;
  return name === undefined ? null : (design.boards.find((board) => sameName(board.layout, name)) ?? null);
}

/** The same by the handle as the records write it. */
export const boardOfOwner = (document: CadDocument, owner: string): PcbBoard | null => boardOfSpace(document, Number.parseInt(owner, 16));

/** Whether a layout is a board's space, and so no sheet. */
export const isBoardLayout = (document: CadDocument, layout: Layout): boolean => {
  const design = document.header.pcb;
  return design !== null && design.kind === 'Design' && design.boards.some((board) => board.layout !== '' && sameName(board.layout, layout.name));
};

/** The implementation a board belongs to. */
export const implementationOf = (design: PcbDesign, board: PcbBoard): PcbImplementation | null =>
  design.implementations.find((implementation) => implementation.boards.includes(board.id)) ?? null;

/** An implementation's boards, in the order the page shows them. */
export const boardsOf = (design: PcbDesign, implementation: PcbImplementation): PcbBoard[] =>
  implementation.boards.map((id) => boardById(design, id)).filter((board): board is PcbBoard => board !== null);

/** The boards that are of the same implementation, `board` among them. */
export function boardsBeside(design: PcbDesign, board: PcbBoard): PcbBoard[] {
  const implementation = implementationOf(design, board);
  return implementation === null ? [board] : boardsOf(design, implementation);
}

/**
 * Where a part is in an implementation: a board's id, `ON_NO_BOARD`, or null when nobody chose yet (D3). Its own choice comes first, then
 * its sheets': they count when they agree. With one board every part is on it.
 */
export function boardOfPart(implementation: PcbImplementation, part: number, sheets: readonly string[]): number | null {
  const own = implementation.parts.find((choice) => choice.part === part);
  const known = (id: number): boolean => id === ON_NO_BOARD || implementation.boards.includes(id);
  if (own !== undefined && known(own.board)) return own.board;
  if (implementation.boards.length === 1) return implementation.boards[0];
  const chosen = new Set(sheets.map((sheet) => implementation.sheets.find((choice) => sameName(choice.sheet, sheet))?.board ?? null));
  const [only] = chosen;
  return chosen.size === 1 && only !== null && known(only) ? only : null;
}

/** The footprint a part has in an implementation: the one chosen there, else the schematic's (D42). */
export const footprintOfPart = (implementation: PcbImplementation, part: number, own: string): string =>
  implementation.footprints.find((choice) => choice.part === part)?.footprint ?? own;

/** Puts parts on a board of the implementation (or on none), in place. */
export function sendParts(implementation: PcbImplementation, parts: readonly number[], board: number): void {
  const sent = new Set(parts);
  implementation.parts = [
    ...implementation.parts.filter((choice) => !sent.has(choice.part)),
    ...[...sent].map((part) => Object.assign(new PcbPartBoard(), { part, board })),
  ].sort((a, b) => a.part - b.part);
}

/** Gives everything on a sheet a board, in place; null takes the sheet's choice away. */
export function sendSheet(implementation: PcbImplementation, sheet: string, board: number | null): void {
  implementation.sheets = implementation.sheets.filter((choice) => !sameName(choice.sheet, sheet));
  if (board !== null) implementation.sheets.push(Object.assign(new PcbSheetBoard(), { sheet, board }));
}

/** Gives a part another footprint in the implementation than the schematic's, in place; the schematic's own takes the choice away. */
export function choosePartFootprint(implementation: PcbImplementation, part: number, footprint: string, own: string): void {
  implementation.footprints = implementation.footprints.filter((choice) => choice.part !== part);
  if (footprint !== own) implementation.footprints.push(Object.assign(new PcbPartFootprint(), { part, footprint }));
}

/** The drawing's copper layers from the top: the thickest board's. */
export const copperLayersOf = (document: CadDocument): Layer[] =>
  document.layers
    .entries()
    .filter((layer) => layer.pcb?.role === PcbLayerRole.Copper)
    .sort((a, b) => a.pcb!.copper - b.pcb!.copper);

/**
 * The copper layers a board uses, from its top (D5): the drawing's first and last, and the inner ones from the top. A board that says
 * nothing, or asks for more than there are, uses them all.
 */
export function boardCopperLayers(document: CadDocument, board: Pick<PcbBoard, 'copperLayers'> | null): Layer[] {
  const all = copperLayersOf(document);
  const count = board === null || board.copperLayers === 0 ? all.length : board.copperLayers;
  return count >= all.length || count < 1 ? all : count === 1 ? [all[0]] : [...all.slice(0, count - 1), all[all.length - 1]];
}
