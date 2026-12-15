import type { DimStyle } from '@mintplayer/mercator-annotate';
import type { CommandIo } from './command-session';
import { paperDimStyle, paperSizesOf } from './dimension-plans';

// In which space something is drawn, and how big n mm on paper is there (annotation PRD D1, D9; sheets round, 2026-12-15).
//
// In model space a size on paper is drawn at the drawing's scale: n mm are `n x scale x unitsPerMetre / 1000` drawing units
// (`paperToDrawing`). On a sheet a unit already is a piece of paper: n mm are `n / mmPerUnit` units, whatever the scale of any view.
// Many real sheets are drawn in metres (`mmPerUnit` 1000), so a unit is never assumed to be a millimetre.
//
// Every builder takes `paperToDrawing(mm, scale, unitsPerMetre)`. On a sheet `paperToDrawing(mm, n, u)` is `mm / mmPerUnit` for every
// n when `u = 1000 / (n x mmPerUnit)`, so one pair (scale, unitsPerMetre) per space lets every builder stay as it is. A scale bar needs
// the view's own n too: its length on paper is its real length / n, which that same pair gives (`sizingOf`).

/** Where something is drawn: model space (the drawing's scale and unit), or a sheet (its millimetres per unit, and the scale of the view it belongs to, if any). */
export type AnnotationSpace =
  | { readonly kind: 'model'; readonly scale: number; readonly unitsPerMetre: number }
  | { readonly kind: 'sheet'; readonly mmPerUnit: number; /** The n of 1:n of the view the thing belongs to; null where it belongs to none. */ readonly viewScale: number | null };

/** The (scale, unitsPerMetre) pair a builder takes in a space: `paperToDrawing(mm, scale, unitsPerMetre)` is the size in units of the space. */
export interface Sizing {
  readonly scale: number;
  readonly unitsPerMetre: number;
}

/** Units per metre of a sheet for a view of 1:n: a metre of the ground is `1000 / n` mm on paper, and `1000 / (n x mmPerUnit)` paper units. */
export const sheetUnitsPerMetre = (n: number, mmPerUnit: number): number => 1000 / (n * mmPerUnit);

/** The pair of a space. A sheet with no view of its own uses n = 1, which gives plain paper sizes. */
export function sizingOf(space: AnnotationSpace): Sizing {
  if (space.kind === 'model') return { scale: space.scale, unitsPerMetre: space.unitsPerMetre };
  const n = space.viewScale !== null && space.viewScale > 0 ? space.viewScale : 1;
  return { scale: n, unitsPerMetre: sheetUnitsPerMetre(n, space.mmPerUnit > 0 ? space.mmPerUnit : 1) };
}

/** A size of `mm` on paper, in the units of the space. */
export function paperSizeIn(space: AnnotationSpace, mm: number): number {
  const { scale, unitsPerMetre } = sizingOf(space);
  return (mm * scale * unitsPerMetre) / 1000;
}

/** The same sheet seen for the view of 1:`n` (null: for none). Model space has no views and stays. */
export const forView = (space: AnnotationSpace, n: number | null): AnnotationSpace => (space.kind === 'sheet' ? { ...space, viewScale: n } : space);

/** One view of a sheet as the commands and the worker need it: its handle, its scale n of 1:n, the turn of north on its paper and its frame (x0, y0, x1, y1). */
export interface SheetViewFacts {
  readonly handle: string;
  readonly scale: number;
  /** Where north points on the paper, counter-clockwise from +y, in radians (the view's twist). */
  readonly north: number;
  readonly box: readonly [number, number, number, number];
}

const area = (view: SheetViewFacts): number => (view.box[2] - view.box[0]) * (view.box[3] - view.box[1]);

/** The smallest view whose frame holds the point; null where none does. */
export function viewAt(views: readonly SheetViewFacts[], point: readonly [number, number]): SheetViewFacts | null {
  let best: SheetViewFacts | null = null;
  for (const view of views) {
    const [x0, y0, x1, y1] = view.box;
    if (point[0] < Math.min(x0, x1) || point[0] > Math.max(x0, x1) || point[1] < Math.min(y0, y1) || point[1] > Math.max(y0, y1)) continue;
    if (best === null || area(view) < area(best)) best = view;
  }
  return best;
}

/**
 * A dimension style as a dimension on a sheet is drawn with it: its sizes are paper sizes (DIMSCALE 1, the sizes in sheet units from the mm the
 * style holds at the drawing's scale), and its number comes from `dimlfac` (`dimensionFactorOnSheet`). The same set is what the dimension keeps
 * as its own overrides in the file, so AutoCAD shows the same number and the same sizes. `drawingScale`: the n of 1:n the mm are read at
 * (`paperSizesOf`), so a style of another program, whose DIMSCALE is not n, keeps the look it has in the drawing.
 */
export function sheetDimStyle(style: DimStyle, drawingUnitsPerMetre: number, mmPerUnit: number, dimlfac: number, drawingScale: number | null = null): DimStyle {
  return { ...paperDimStyle(style, paperSizesOf(style, drawingUnitsPerMetre, drawingScale), 1, sheetUnitsPerMetre(1, mmPerUnit)), dimlfac };
}

type SpaceIo =Pick<CommandIo, 'annotationSpace' | 'drawingScale' | 'unitsPerMetre' | 'annotation'>;

/** The space a command draws in: what the page says, else model space from the drawing's scale and unit; null without a scale (no page). */
export function annotationSpaceOf(io: SpaceIo): AnnotationSpace | null {
  const given = io.annotationSpace?.() ?? null;
  if (given !== null) return given;
  const scale = io.drawingScale?.() ?? null;
  if (scale === null) return null;
  // The page's own unit, or the annotation host's where the page gives none (1 is "not given" in both).
  const own = io.unitsPerMetre?.() ?? 1;
  return { kind: 'model', scale, unitsPerMetre: own !== 1 ? own : (io.annotation?.()?.unitsPerMetre?.() ?? 1) };
}

/** The pair a command's builders take (`paperToDrawing`): null without a page. */
export function sizingOfIo(io: SpaceIo): Sizing | null {
  const space = annotationSpaceOf(io);
  return space === null ? null : sizingOf(space);
}

/** The smallest view whose frame holds every one of the points; null where no view holds them all (they are on the bare paper, or in two views). */
export function viewHolding<T extends SheetViewFacts>(views: readonly T[], points: readonly (readonly [number, number])[]): T | null {
  let best: T | null = null;
  for (const view of views) {
    if (points.some((point) => viewAt([view], point) === null)) continue;
    if (best === null || area(view) < area(best)) best = view;
  }
  return best;
}

/** The style variables of a dimension that change on a sheet: what the dimension keeps as its own overrides. */
export const SHEET_DIM_KEYS = ['dimscale', 'dimtxt', 'dimasz', 'dimgap', 'dimexo', 'dimexe', 'dimdli', 'dimlfac'] as const;

/** The variables of `sheet` that differ from `style`: the overrides a dimension on a sheet has. */
export function sheetDimOverrides(style: DimStyle, sheet: DimStyle): Partial<DimStyle> {
  // DIMSCALE always, even where the style has the same: the style's follows the drawing's scale (D1), and a dimension on a sheet keeps
  // its size on paper whatever the scale is (found 2026-12-15: with the style's DIMSCALE doubled, a sheet's dimension would double).
  const own: Partial<Record<(typeof SHEET_DIM_KEYS)[number], number>> = { dimscale: sheet.dimscale };
  for (const key of SHEET_DIM_KEYS) if (style[key] !== sheet[key]) own[key] = sheet[key];
  return own;
}

/** The factor that turns a length on paper (in sheet units) into the number a dimension shows: the real length, in the units of its style's own factor. */
export function dimensionFactorOnSheet(styleFactor: number, mmPerUnit: number, view: { readonly modelPerPaperUnit: number } | null): number {
  // Inside a view: the length in the drawing is the paper length times the view's model units per paper unit. On bare paper: millimetres.
  return view === null ? mmPerUnit : view.modelPerPaperUnit * (styleFactor || 1);
}
