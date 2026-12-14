import type { Sheet, ViewportView } from '@mintplayer/mercator-render';
import type { Box } from './sheet-geometry';

// What the page and the worker say to each other about a sheet (annotation PRD D9, D10, D22; M5): the paper and its views as the
// worker read them from the sheet's cells, and the one edit the user makes by hand on a view.

/**
 * The millimetres one paper unit is, from the render library's sheet. The field is the library's own (`sheetOf`); read here, so a library
 * without it gives 1 and the code is right either way (annotation PRD D9).
 */
export function mmPerUnitOf(sheet: Sheet): number {
  const { mmPerUnit } = sheet as Sheet & { mmPerUnit?: number };
  return mmPerUnit !== undefined && mmPerUnit > 0 ? mmPerUnit : 1;
}

/** One view of a sheet. */
export interface SheetViewInfo {
  /** The viewport entity's handle. */
  handle: string;
  /** What it shows, as the renderer draws it; null for a view that is off. */
  view: ViewportView | null;
  /** Its frame on the paper, also when it is off. */
  box: Box;
  /** Display lock: it neither zooms nor pans. */
  locked: boolean;
  on: boolean;
  /** Its layer is plotted, so the frame is drawn with the sheet's own shapes; otherwise the screen shows a thin grey one. */
  plotted: boolean;
  /** 1:n, null for none. */
  scale: number | null;
}

export interface SheetInfo {
  sheet: Sheet | null;
  views: SheetViewInfo[];
  /** The drawing's units to a metre, for a scale given as 1:n. */
  unitsPerMetre: number;
}

/**
 * The edit of a view by hand, as the final state of the gesture (so a drag is one undo step, whatever it passed through): its frame, the
 * model point at the frame's middle and the model units per paper unit. `show` says that what the view shows changed (a pan or a zoom),
 * which a locked view refuses; moving and resizing it are allowed.
 */
export interface ViewEdit {
  box: Box;
  centre: [number, number];
  scale: number;
  show: boolean;
  /** The view's turn in radians, when the edit turns it: the model point at the frame's middle stays where it is. */
  twist?: number;
}
