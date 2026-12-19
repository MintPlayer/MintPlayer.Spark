import {
  addPaperLayout,
  addViewport,
  copyLayout,
  deleteLayout,
  isBoardLayout,
  layoutModelName,
  moveLayout,
  PaperMargin,
  PlotFlags,
  PlotRotation,
  renameLayout,
  sendSheet,
  XY,
  XYZ,
  type CadDocument,
  type Command,
  type Layout,
} from '@mintplayer/mercator-cad';
import { paperUnitOfDocument } from './drawing-units';
import { mmPerUnitOf, setViewCentre } from './view-geometry';
import { editDocument, isRefusal, type PlanRefusal } from './document-edit';
import type { SheetTemplate } from './sheet-template';

// Sheets (annotation PRD D9, D10, D24): a new one, one from a template, renamed, copied, moved, deleted, and its page setup.
//
// Every plan works on a CadDocument and returns one undoable command (`editDocument`). What the caller must have loaded first is in
// `SHEET_NEEDS`: a plan never reads model space, so a sheet is edited with no cell of the drawing in memory.

/**
 * What a sheet plan needs in the document: the head (the root dictionary with its ACAD_LAYOUT dictionary, the block table) and the
 * records of the layouts; for rename, move and page setup nothing more. Copy and delete also need the entities of the sheet's own
 * paper block (they are copied, or go with it). Model space is never needed.
 */
export const SHEET_NEEDS = 'head, the layout objects, and the entities of the paper block when it is copied or deleted';

/** An ISO A paper size, portrait, in millimetres. */
export interface PaperSize {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export const PAPER_SIZES: readonly PaperSize[] = [
  { name: 'A0', width: 841, height: 1189 },
  { name: 'A1', width: 594, height: 841 },
  { name: 'A2', width: 420, height: 594 },
  { name: 'A3', width: 297, height: 420 },
  { name: 'A4', width: 210, height: 297 },
  { name: 'A5', width: 148, height: 210 },
];

/** The margins of a sheet in millimetres as it is seen (landscape: the long side is the width). */
export interface SheetMargins {
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly top: number;
}

/**
 * The paper of a sheet (D10): an A size (`size`), or an A size's short side with any `length` (the long side), or a free
 * `width` by `height`. Sizes are millimetres, as seen: landscape is the wider one.
 */
export interface PaperSpec {
  /** 'A0' to 'A5', or null for a free size. */
  readonly size: string | null;
  /** The long side when `size` is an A size whose length differs (D10): the plans of more than a third of the surveys. */
  readonly length: number | null;
  /** A free size's two sides; used when `size` is null. */
  readonly width: number;
  readonly height: number;
  readonly landscape: boolean;
}

export const paperSpec = (over: Partial<PaperSpec> = {}): PaperSpec => ({ size: 'A3', length: null, width: 420, height: 297, landscape: true, ...over });

/** The sides of the paper as seen, in millimetres, or null for a size that is no paper (a side that is no positive number). */
export function paperSides(paper: PaperSpec): [number, number] | null {
  let [short, long] = [paper.width, paper.height].sort((a, b) => a - b);
  if (paper.size !== null) {
    const known = PAPER_SIZES.find((s) => s.name.toUpperCase() === paper.size!.toUpperCase());
    if (known === undefined) return null;
    [short, long] = [known.width, paper.length ?? known.height];
  }
  if (!(short > 0) || !(long > 0) || !Number.isFinite(short + long)) return null;
  return paper.landscape ? [Math.max(short, long), short] : [short, Math.max(short, long)];
}

/** The page setup of a sheet: what a new sheet is made with and what the setup dialog changes. */
export interface PageSetup {
  readonly paper: PaperSpec;
  readonly margins: SheetMargins;
  /** The plot style table (a CTB or STB file name); empty for none. */
  readonly plotStyleTable: string;
  /** Where the plot starts on the paper, in millimetres. */
  readonly plotOriginX: number;
  readonly plotOriginY: number;
  /** Whether line weights follow the plot scale. */
  readonly scaleLineWeights: boolean;
}

export const pageSetup = (over: Partial<PageSetup> = {}): PageSetup => ({ paper: paperSpec(), margins: { left: 5, bottom: 5, right: 5, top: 5 }, plotStyleTable: '', plotOriginX: 0, plotOriginY: 0, scaleLineWeights: false, ...over });

/** The paper's name as AutoCAD writes it, by its stored (portrait) sides. */
function paperName(paper: PaperSpec, short: number, long: number): string {
  const sides = `(${short.toFixed(2)}_x_${long.toFixed(2)}_MM)`;
  return paper.size !== null && paper.length === null ? `ISO_${paper.size.toUpperCase()}_${sides}` : `User_${sides}`;
}

/** The margins as the layout stores them, for the plot rotation: the layout's paper is stored upright and turned by the rotation. */
export function storedMargins(seen: SheetMargins, rotation: number): PaperMargin {
  const m = new PaperMargin();
  if (rotation === 1) [m.left, m.bottom, m.right, m.top] = [seen.top, seen.left, seen.bottom, seen.right];
  else if (rotation === 2) [m.left, m.bottom, m.right, m.top] = [seen.right, seen.top, seen.left, seen.bottom];
  else if (rotation === 3) [m.left, m.bottom, m.right, m.top] = [seen.bottom, seen.right, seen.top, seen.left];
  else [m.left, m.bottom, m.right, m.top] = [seen.left, seen.bottom, seen.right, seen.top];
  return m;
}

/** What a layout is made with, for a page setup: the stored upright sides, the rotation and the margins. */
function layoutParts(setup: PageSetup): { name: string; width: number; height: number; rotation: PlotRotation; margin: PaperMargin } | PlanRefusal {
  const sides = paperSides(setup.paper);
  if (sides === null) return { refused: 'size' };
  const [width, height] = sides;
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  const rotation = setup.paper.landscape ? PlotRotation.Degrees90 : PlotRotation.NoRotation;
  const { left, bottom, right, top } = setup.margins;
  if (![left, bottom, right, top].every((n) => n >= 0 && Number.isFinite(n))) return { refused: 'margin' };
  if (left + right >= width || bottom + top >= height) return { refused: 'margin' };
  return { name: paperName(setup.paper, short, long), width: short, height: long, rotation, margin: storedMargins(setup.margins, rotation) };
}

/** The layouts of the document that are not the model tab, in tab order: its sheets, and a PCB design's boards that have one. */
const paperLayouts = (document: CadDocument): Layout[] =>
  document
    .layouts()
    .filter((layout) => layout.isPaperSpace())
    .sort((a, b) => a.tabOrder - b.tabOrder);

/** The sheets of the document in tab order: the model tab is not one, nor is the layout a board of a design stands in (multi-board PRD D2). */
export const sheetsOf = (document: CadDocument): Layout[] => paperLayouts(document).filter((layout) => !isBoardLayout(document, layout));

const named = (layouts: readonly Layout[], name: string): Layout | null => layouts.find((layout) => layout.name.toUpperCase() === name.toUpperCase()) ?? null;

/** The sheet, or the board's layout, of a name: two layouts can't share one. */
export const paperLayoutByName = (document: CadDocument, name: string): Layout | null => named(paperLayouts(document), name);

/** The sheet of a name. A board's layout is none: the board plans name, copy and delete that one (`pcb-board-plans.ts`). */
export const sheetByName = (document: CadDocument, name: string): Layout | null => named(sheetsOf(document), name);

/** Why a name cannot be a sheet's, or null: 'empty', 'model' (the model tab's), 'taken' (another sheet has it), 'invalid' (the characters a layout name has no place for). */
export function sheetNameRefusal(document: CadDocument, name: string, except: Layout | null = null): string | null {
  const wanted = name.trim();
  if (wanted === '') return 'empty';
  if (/[<>/\\":;?*|,=`]/.test(wanted) || wanted.length > 255) return 'invalid';
  if (wanted.toUpperCase() === layoutModelName.toUpperCase()) return 'model';
  const known = paperLayoutByName(document, wanted);
  return known !== null && known !== except ? 'taken' : null;
}

function applySetup(layout: Layout, setup: PageSetup): void {
  const parts = layoutParts(setup) as Exclude<ReturnType<typeof layoutParts>, PlanRefusal>;
  layout.paperSize = parts.name;
  layout.paperWidth = parts.width;
  layout.paperHeight = parts.height;
  layout.paperRotation = parts.rotation;
  layout.unprintableMargin = parts.margin;
  layout.styleSheet = setup.plotStyleTable;
  layout.plotOriginX = setup.plotOriginX;
  layout.plotOriginY = setup.plotOriginY;
  layout.flags = setup.scaleLineWeights ? layout.flags | PlotFlags.ScaleLineweights : layout.flags & ~PlotFlags.ScaleLineweights;
  // The sheet's own viewport and the layout's limits follow the paper (as seen, rotation applied).
  const sides = paperSides(setup.paper)!;
  layout.minLimits = new XY(0, 0);
  layout.maxLimits = new XY(sides[0], sides[1]);
  layout.maxExtents = new XYZ(sides[0], sides[1], 0);
}

/** The page setup a layout has now. */
export function pageSetupOf(layout: Layout): PageSetup {
  const rotated = layout.paperRotation === 1 || layout.paperRotation === 3;
  const size = PAPER_SIZES.find((s) => layout.paperSize.toUpperCase().startsWith(`ISO_${s.name}_`));
  const landscape = rotated ? true : layout.paperWidth > layout.paperHeight;
  const m = layout.unprintableMargin;
  const seen: SheetMargins =
    layout.paperRotation === 1 ? { left: m.bottom, bottom: m.right, right: m.top, top: m.left }
    : layout.paperRotation === 2 ? { left: m.right, bottom: m.top, right: m.left, top: m.bottom }
    : layout.paperRotation === 3 ? { left: m.top, bottom: m.left, right: m.bottom, top: m.right }
    : { left: m.left, bottom: m.bottom, right: m.right, top: m.top };
  const [short, long] = [Math.min(layout.paperWidth, layout.paperHeight), Math.max(layout.paperWidth, layout.paperHeight)];
  return {
    paper: { size: size?.name ?? null, length: size !== undefined && size.height !== long ? long : null, width: short, height: long, landscape },
    margins: seen,
    plotStyleTable: layout.styleSheet,
    plotOriginX: layout.plotOriginX,
    plotOriginY: layout.plotOriginY,
    scaleLineWeights: (layout.flags & PlotFlags.ScaleLineweights) !== 0,
  };
}

/** A new sheet with its own viewport (the paper's) and no view of the model: add views with `addView`. */
export function newSheetPlan(document: CadDocument, name: string, setup: PageSetup): Command | PlanRefusal {
  const refusal = sheetNameRefusal(document, name);
  if (refusal !== null) return { refused: refusal };
  const parts = layoutParts(setup);
  if ('refused' in parts) return parts;
  return editDocument('NewSheet', document, () => {
    const made = addPaperLayout(document, name.trim(), parts.name, parts.width, parts.height, parts.rotation, parts.margin, 1, 1, setup.plotStyleTable);
    if (made === null) return { refused: 'taken' };
    applySetup(made, setup);
    return null;
  });
}

export function renameSheetPlan(document: CadDocument, name: string, to: string): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  const refusal = sheetNameRefusal(document, to, layout);
  if (refusal !== null) return { refused: refusal };
  return editDocument('RenameSheet', document, () => {
    const was = layout.name;
    if (!renameLayout(document, layout, to.trim())) return { refused: 'taken' };
    // A design's implementations name a sheet whose parts share a board (multi-board PRD D3).
    for (const implementation of document.header.pcb?.implementations ?? []) {
      for (const choice of implementation.sheets) if (choice.sheet.toUpperCase() === was.toUpperCase()) choice.sheet = layout.name;
    }
    return null;
  });
}

/**
 * A copy of a sheet beside it: its page setup and its views. The other things on the paper (the title block, the texts) are not
 * in it: they are the template payload of `sheetTemplateOf` pasted into the copy's paper block, which is how the clipboard copies
 * between drawings (the copy's block is `layout.associatedBlock`, named in the command's records).
 */
export function copySheetPlan(document: CadDocument, name: string, to: string): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  const refusal = sheetNameRefusal(document, to);
  if (refusal !== null) return { refused: refusal };
  return editDocument('CopySheet', document, () => (copyLayout(document, layout, to.trim()) === null ? { refused: 'taken' } : null));
}

/** Moves a sheet to a place among the sheets (0 is the first sheet; the model tab stays before them). */
export function moveSheetPlan(document: CadDocument, name: string, index: number): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  // `moveLayout` counts the model tab as place 0, and the layouts of a design's boards too: the sheet goes before the one whose place it takes.
  const others = paperLayouts(document).filter((other) => other !== layout);
  const next = sheetsOf(document).filter((other) => other !== layout)[Math.max(0, index)];
  const place = next === undefined ? others.length : others.indexOf(next);
  return editDocument('MoveSheet', document, () => (moveLayout(document, layout, place + 1) ? null : { refused: 'unknown' }));
}

/** Deletes a sheet and what is on it; the last sheet is never deleted. */
export function deleteSheetPlan(document: CadDocument, name: string): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  if (sheetsOf(document).length <= 1) return { refused: 'last' };
  return editDocument('DeleteSheet', document, () => {
    if (!deleteLayout(document, layout)) return { refused: 'unknown' };
    for (const implementation of document.header.pcb?.implementations ?? []) sendSheet(implementation, name, null);
    return null;
  });
}

/** Changes the page setup of a sheet; only what is given changes. */
export function pageSetupPlan(document: CadDocument, name: string, changes: Partial<PageSetup>): Command | PlanRefusal {
  const layout = sheetByName(document, name);
  if (layout === null) return { refused: 'unknown' };
  const setup = { ...pageSetupOf(layout), ...changes };
  const parts = layoutParts(setup);
  if ('refused' in parts) return parts;
  return editDocument('PageSetup', document, () => {
    applySetup(layout, setup);
    return null;
  });
}

// ---- A sheet from a template (D24) ----

/**
 * A new sheet from a template: the layout with its page setup and its views. A view is a frame with its scale (the template's, or
 * `scale` when given), turned as it was, showing `look` in its middle: the place the template looked at is not the drawing's, so a
 * view showed the model's origin, nothing of a drawing in a national grid (annotation PRD D34). Without `look` it still does. The
 * template's `payload` (its other shapes) is pasted into the new paper block by the worker, with the clipboard's own paste.
 * `unit` is the drawing units in 1 mm of paper at 1:1, by default the document's own (`paperUnitOfDocument`). `look` is a point of the
 * model, the middle of what the drawing holds as the worker passes it.
 */
export function sheetFromTemplatePlan(
  document: CadDocument,
  template: SheetTemplate,
  name: string,
  scale: number | null,
  options: { readonly unit?: number; readonly look?: readonly [number, number] | null } = {},
): Command | PlanRefusal {
  const refusal = sheetNameRefusal(document, name);
  if (refusal !== null) return { refused: refusal };
  const parts = layoutParts(template.setup);
  if ('refused' in parts) return parts;
  if (scale !== null && !(scale > 0)) return { refused: 'scale' };
  const perMm = options.unit ?? paperUnitOfDocument(document);
  return editDocument('NewSheetFromTemplate', document, () => {
    const made = addPaperLayout(document, name.trim(), parts.name, parts.width, parts.height, parts.rotation, parts.margin, 1, 1, template.setup.plotStyleTable);
    if (made === null) return { refused: 'taken' };
    applySetup(made, template.setup);
    for (const view of template.views) {
      const n = scale ?? view.scale;
      const added = addViewport(document, made, new XY(view.center[0], view.center[1]), view.width, view.height, new XY(0, 0), view.height * mmPerUnitOf(made) * n * perMm);
      if (added === null) continue;
      added.twistAngle = view.twist;
      if (options.look !== undefined && options.look !== null) setViewCentre(added, options.look);
    }
    return null;
  });
}

export { isRefusal };
