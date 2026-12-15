import type { CadDocument, Viewport } from '@mintplayer/mercator-cad';
import { sheetOf, viewportViewOf } from '@mintplayer/mercator-render';
import { sheetsOf, unitsPerMetreOfDocument, viewportScaleOf, type SheetViewFacts } from '@mintplayer/mercator-snap';
import { mmPerUnitOf } from '../../sheets/sheet-info';
import type { StylesHost } from '../../styles/styles-host';
import { layoutOfOwner, viewportsOf } from '../sheet-scene';

// What the worker knows of a sheet when it makes something on it (annotation PRD D1, D8, D9; sheets round, 2026-12-15): the sheet's
// millimetres per paper unit, and each of its views with the scale and the turn that are really in the file. A north arrow and a scale bar
// take their scale and turn from here, never from what the page sent, so a view changed by hand or by a form can't leave them behind.

/** One view of a sheet as the worker reads it from its viewport. */
export interface SheetView extends SheetViewFacts {
  /** The sheet it is on (the handle of its paper block). */
  readonly owner: string;
  /** Model units that one paper unit shows: `viewHeight / height`, which a length in the view is multiplied by. */
  readonly modelPerPaperUnit: number;
}

export interface SheetContext {
  readonly owner: string;
  /** Millimetres of one paper unit of this sheet: 1 for a sheet drawn in mm, 1000 for one drawn in metres. */
  readonly mmPerUnit: number;
  readonly views: readonly SheetView[];
}

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** The sheet whose paper block is `owner`, with its views; null for model space, a block or a layout that is no sheet. */
export function sheetContextIn(document: CadDocument, owner: string): SheetContext | null {
  const layout = layoutOfOwner(document, owner);
  const sheet = layout === null ? null : sheetOf(layout);
  if (layout === null || sheet === null) return null;
  const mmPerUnit = mmPerUnitOf(sheet);
  const unitsPerMetre = unitsPerMetreOfDocument(document);
  const views = viewportsOf(document, owner).flatMap((viewport) => sheetViewOf(viewport, owner, mmPerUnit, unitsPerMetre) ?? []);
  return { owner, mmPerUnit, views };
}

/** A viewport as the worker reads it: null for one that is off or shows nothing. */
export function sheetViewOf(viewport: Viewport, owner: string, mmPerUnit: number, unitsPerMetre: number): SheetView | null {
  const view = viewportViewOf(viewport);
  const scale = viewportScaleOf(viewport, 0.001 * unitsPerMetre, mmPerUnit);
  if (view === null || scale === null) return null;
  return { handle: hex(viewport.handle), scale, north: view.twist, box: view.box, owner, modelPerPaperUnit: view.scale };
}

const isModelSpace = (document: CadDocument, owner: string): boolean => {
  const model = document.modelSpace();
  return model !== null && model !== undefined && hex(model.handle) === owner;
};

/** The sheets of the drawing by their owner: all of them (a refresh reaches every sheet), or only `owner` (a command on one layout; none for model space). */
export async function sheetContextsOf(host: StylesHost, owner: string | null, all: boolean): Promise<Map<string, SheetContext>> {
  const found = new Map<string, SheetContext>();
  const head = host.view.builder.entities([]).document;
  const owners: string[] = [];
  if (all) {
    const document = ((await host.freshDocument?.(null, [])) as CadDocument | undefined) ?? head;
    for (const layout of sheetsOf(document)) if (layout.associatedBlock !== null) owners.push(hex(layout.associatedBlock.handle));
  }
  if (owner !== null && !owners.includes(owner) && !isModelSpace(head, owner)) owners.push(owner);
  for (const each of owners) {
    const document = ((await host.freshDocument?.(each, [])) as CadDocument | undefined) ?? head;
    const context = sheetContextIn(document, each);
    if (context !== null) found.set(each, context);
  }
  return found;
}

/** Every view of every sheet by its handle: what a north arrow or a scale bar that follows a view looks up. */
export function viewsByHandle(sheets: ReadonlyMap<string, SheetContext>): Map<string, SheetView> {
  const views = new Map<string, SheetView>();
  for (const sheet of sheets.values()) for (const view of sheet.views) views.set(view.handle, view);
  return views;
}
