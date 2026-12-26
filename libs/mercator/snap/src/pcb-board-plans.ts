import {
  addPaperLayout,
  boardById,
  boardsOf,
  deleteLayout,
  implementationOf,
  PaperMargin,
  PcbBoard,
  PcbImplementation,
  PlotRotation,
  renameLayout,
  sendSheet,
  type CadDocument,
  type Command,
  type PcbDesign,
} from '@mintplayer/mercator-cad';
import { editDocument, type PlanRefusal } from './document-edit';
import { paperLayoutByName, sheetNameRefusal, sheetsOf } from './sheet-plans';

// The boards of a design and the ways it is built (docs/mercator_multi_board_PRD.md D2, D38, D42): added, renamed and taken away, each
// as one undoable command (`editDocument`). A board stands in model space, or in a paper layout of its own. The layout is only its space:
// it has no paper to print on and no title block, and its name is the board's as far as the drawing allows, which wants every name once.

/** What a board is made with: the board it starts as, whose rules, thickness, finish and fab it takes, or none. */
export interface NewBoard {
  readonly name: string;
  readonly copperLayers: number;
  /** One layer only: its copper is on the bottom. */
  readonly copperBottom?: boolean;
  /** PcbBoard.id of the board whose settings it takes. */
  readonly like?: number;
}

const taken = (document: CadDocument, name: string): boolean => sheetNameRefusal(document, name) !== null;

/** A name for a board's layout: the board's own, with a number after it when a sheet or another board has it. */
function layoutNameFor(document: CadDocument, name: string): string {
  // The characters a layout's name has no place for.
  const base = name.trim().replace(/[<>/\\":;?*|,=`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240) || 'Board';
  if (!taken(document, base)) return base;
  for (let n = 2; ; n++) if (!taken(document, `${base} (${n})`)) return `${base} (${n})`;
}

/** Copies a board's settings: what is ordered with it, not what stands on it. Nothing is made of the copy yet, so its maker is not pinned (C-D3). */
function takeSettings(board: PcbBoard, from: PcbBoard): void {
  Object.assign(board.rules, from.rules, { viaDrills: [...from.rules.viaDrills] });
  board.makerFrom = from.makerFrom;
  board.fab = from.fab;
  if (from.stackup !== null && from.copperLayers === board.copperLayers) board.stackup = from.stackup;
}

/**
 * Adds a board to an implementation, in place: in model space when no board is there, else in a layout of its own. Null when the drawing can't hold
 * a layout. Beside the first board the sheets that are there choose that one, so that the new one starts empty (D48).
 */
export function addBoard(document: CadDocument, design: PcbDesign, implementation: PcbImplementation, { name, copperLayers, copperBottom = false, like }: NewBoard): PcbBoard | null {
  const board = Object.assign(new PcbBoard(), { id: design.nextId++, name: name.trim(), copperLayers, copperBottom: copperLayers === 1 && copperBottom });
  if (design.boards.some(({ layout }) => layout === '')) {
    const layout = layoutNameFor(document, name);
    // A layout wants a sheet of paper. A board's is never shown and never printed: it is drawn as model space is.
    if (addPaperLayout(document, layout, 'ISO_A4_(210.00_x_297.00_MM)', 210, 297, PlotRotation.NoRotation, new PaperMargin(), 1, 1, '') === null) return null;
    board.layout = layout;
  }
  const source = like === undefined ? null : boardById(design, like);
  if (source !== null) takeSettings(board, source);
  // First in the design: until then its own layout counts as a sheet.
  design.boards = [...design.boards, board];
  if (implementation.boards.length === 1) {
    const chosen = new Set(implementation.sheets.map(({ sheet }) => sheet.toUpperCase()));
    for (const sheet of sheetsOf(document)) if (!chosen.has(sheet.name.toUpperCase())) sendSheet(implementation, sheet.name, implementation.boards[0]);
  }
  implementation.boards = [...implementation.boards, board.id];
  return board;
}

/** Takes a board away, in place, with everything on it; what was chosen for it waits for a board again. */
function removeBoard(document: CadDocument, design: PcbDesign, board: PcbBoard): void {
  if (board.layout === '') {
    const model = document.modelSpace();
    if (model !== null) model.entities = [];
  } else {
    const layout = paperLayoutByName(document, board.layout);
    if (layout !== null) deleteLayout(document, layout);
  }
  design.boards = design.boards.filter((other) => other !== board);
  for (const implementation of design.implementations) {
    if (!implementation.boards.includes(board.id)) continue;
    implementation.boards = implementation.boards.filter((id) => id !== board.id);
    implementation.parts = implementation.parts.filter((choice) => choice.board !== board.id);
    implementation.sheets = implementation.sheets.filter((choice) => choice.board !== board.id);
    const { panel } = implementation;
    if (panel === null) continue;
    panel.boards = panel.boards.filter((place) => place.board !== board.id);
    if (panel.boards.length === 0) implementation.panel = null;
  }
}

const designOf = (document: CadDocument): PcbDesign | null => (document.header.pcb?.kind === 'Design' ? document.header.pcb : null);

/** Why a name can't be a board's among these, or null. */
function nameRefusal(name: string, others: readonly { readonly name: string }[]): string | null {
  const wanted = name.trim();
  if (wanted === '') return 'empty';
  if (wanted.length > 120) return 'invalid';
  return others.some((other) => other.name.toUpperCase() === wanted.toUpperCase()) ? 'taken' : null;
}

/** A new board in an implementation. */
export function newBoardPlan(document: CadDocument, implementation: number, made: NewBoard): Command | PlanRefusal {
  const design = designOf(document);
  const target = design?.implementations.find(({ id }) => id === implementation);
  if (design === null || target === undefined) return { refused: 'unknown' };
  const refusal = nameRefusal(made.name, boardsOf(design, target));
  if (refusal !== null) return { refused: refusal };
  return editDocument('NewBoard', document, () => (addBoard(document, design, target, made) === null ? { refused: 'invalid' } : null));
}

/** Another name for a board, and for its layout. */
export function renameBoardPlan(document: CadDocument, id: number, name: string): Command | PlanRefusal {
  const design = designOf(document);
  const board = design === null ? null : boardById(design, id);
  if (design === null || board === null) return { refused: 'unknown' };
  const implementation = implementationOf(design, board);
  const refusal = nameRefusal(name, implementation === null ? [] : boardsOf(design, implementation).filter((other) => other !== board));
  if (refusal !== null) return { refused: refusal };
  return editDocument('RenameBoard', document, () => {
    board.name = name.trim();
    const layout = board.layout === '' ? null : paperLayoutByName(document, board.layout);
    if (layout === null) return null;
    const next = layout.name.toUpperCase() === board.name.toUpperCase() ? layout.name : layoutNameFor(document, board.name);
    if (next !== layout.name && renameLayout(document, layout, next)) board.layout = next;
    return null;
  });
}

/** A board taken away with what is on it. The last one of an implementation stays: an implementation is its boards. */
export function deleteBoardPlan(document: CadDocument, id: number): Command | PlanRefusal {
  const design = designOf(document);
  const board = design === null ? null : boardById(design, id);
  if (design === null || board === null) return { refused: 'unknown' };
  if ((implementationOf(design, board)?.boards.length ?? 0) <= 1) return { refused: 'last' };
  return editDocument('DeleteBoard', document, () => {
    removeBoard(document, design, board);
    return null;
  });
}

/** A new way to build the design (D42), with empty boards; `name` is the implementation's. */
export function newImplementationPlan(document: CadDocument, name: string, boards: readonly NewBoard[]): Command | PlanRefusal {
  const design = designOf(document);
  if (design === null) return { refused: 'unknown' };
  const refusal = nameRefusal(name, design.implementations);
  if (refusal !== null) return { refused: refusal };
  return editDocument('NewImplementation', document, () => {
    const made = Object.assign(new PcbImplementation(), { id: design.nextId++, name: name.trim() });
    design.implementations = [...design.implementations, made];
    const done = boards.length > 0 && boards.every((board) => addBoard(document, design, made, board) !== null);
    // The choices of its sheets are the caller's: with one board there are none to make.
    made.sheets = [];
    return done ? null : { refused: 'invalid' };
  });
}

/** Another name for an implementation. */
export function renameImplementationPlan(document: CadDocument, id: number, name: string): Command | PlanRefusal {
  const design = designOf(document);
  const implementation = design?.implementations.find((candidate) => candidate.id === id);
  if (design === null || implementation === undefined) return { refused: 'unknown' };
  const refusal = nameRefusal(name, design.implementations.filter((other) => other !== implementation));
  if (refusal !== null) return { refused: refusal };
  return editDocument('RenameImplementation', document, () => {
    implementation.name = name.trim();
    return null;
  });
}

/** An implementation taken away with its boards; the last one stays. */
export function deleteImplementationPlan(document: CadDocument, id: number): Command | PlanRefusal {
  const design = designOf(document);
  const implementation = design?.implementations.find((candidate) => candidate.id === id);
  if (design === null || implementation === undefined) return { refused: 'unknown' };
  if (design.implementations.length <= 1) return { refused: 'last' };
  return editDocument('DeleteImplementation', document, () => {
    for (const board of boardsOf(design, implementation)) removeBoard(document, design, board);
    design.implementations = design.implementations.filter((other) => other !== implementation);
    return null;
  });
}
