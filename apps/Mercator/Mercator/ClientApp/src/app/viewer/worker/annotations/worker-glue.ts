import type { BoundaryLine, CoordinateRow } from '@mintplayer/mercator-annotate';
import type { Command, Entity } from '@mintplayer/mercator-cad';
import { Viewport } from '@mintplayer/mercator-cad';
import {
  dimscaleOf,
  LABEL_OPTIONS_KEY,
  labelOptionsFromXData,
  rowsOfBoundary,
  sheetUnitsPerMetre,
  tableOptionsFromXData,
  TABLE_OPTIONS_KEY,
  unitsPerMetreOf,
  type AnnotateChange,
  type DimStyleOp,
  type LabelPlanOptions,
  type TableSources,
} from '@mintplayer/mercator-snap';
import { inModelSpace } from '../annotation-modify';
import { sheetScaleCommand } from '../sheet-fields';
import { sheetContextsOf, sheetViewOf, viewsByHandle, type SheetContext, type SheetView } from './sheet-context';
import { parcelsOfShapes } from '../../parcels/parcels-worker';
import { joined, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { workerFonts } from '../../fonts/drawing-fonts';
import { annotateContextOf, annotateModify, annotateSnapshot, answerAnnotate, applyAnnotate, followDimensions, LooksDifferentOnce } from './index';
import type { AnnotateRequest } from './annotate.protocol';
import { boundaryOf } from './annotate-answers';
import { carrying, locate, refreshTables, remakeAtScale, TABLE_ID } from './apply-annotate';
import { dimStyleOfDocument, refreshDimensionsOnSheet, releaseShapes, type DimensionContext } from './apply-dimensions';
import { applyDimStyles } from './dim-style-ops';
import { dimensionOfRecord, associationOfRecord } from './association-link';
import { FollowIndex } from './dimension-scan';
import { dimensionPictures, type TransformedDimension } from './transform-pictures';
import { relinkCopies as relinkDimensionCopies } from './dimension-links';
import type { CellRecords } from '@mintplayer/mercator-render';
import type { Operation } from '@mintplayer/mercator-cad';
import { dimensionEditsOf } from './dimension-edits';
import { legendItemsOf } from './legend-items';

// What `view.worker.ts` needs of dimensions, leaders, labels and tables, in one place (annotation PRD D4 to D8, D12, D23, D28):
// the context the ops get, the modify handler, the step where dimensions follow their shapes, the snapshot the page's commands read,
// and the answers to the page's questions. The worker only calls these functions.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** "This dimension will look different" is said once per drawing (D28). */
const looksDifferentOnce = new LooksDifferentOnce();

/** The drawing was closed or another opened: its notice may be said again. */
export const forgetAnnotateNotice = (key: string): void => looksDifferentOnce.forget(key);

const sayLooksDifferent = (host: StylesHost): void => {
  if (looksDifferentOnce.take(host.view.key)) host.post({ type: 'annotateNotice', key: 'messageDimLooksDifferent' });
};

/** The rows of every coordinates table's own source, by the table's id: the points it was made from, or the corners of its boundary. */
async function coordinateSources(host: StylesHost): Promise<Map<string, readonly CoordinateRow[]>> {
  const rows = new Map<string, readonly CoordinateRow[]>();
  const tables = await carrying(host, TABLE_ID);
  for (const { values } of tables) {
    const text = values.get(TABLE_OPTIONS_KEY);
    const kept = tableOptionsFromXData(typeof text === 'string' ? text : undefined);
    if (kept?.kind !== 'coordinates') continue;
    const id = String(values.get(TABLE_ID));
    if (kept.source.kind === 'boundary') {
      const line = await boundaryOf(host, kept.source.handle);
      if (line !== null) rows.set(id, rowsOfBoundary(line));
      continue;
    }
    await host.view.points.read();
    const found = kept.source.handles.flatMap((handle) => {
      const point = host.view.points.index.get(handle);
      return point === undefined ? [] : [{ name: point.number, x: point.x, y: point.y, ...(point.height === null ? {} : { z: point.height }), ...(point.code === '' ? {} : { code: point.code }) }];
    });
    rows.set(id, found);
  }
  return rows;
}

/** What a view says of itself to its arrow and bar: its scale, its turn, and the units per metre of its sheet's paper units; null for a view that is gone. */
function viewSourcesOf(sheets: ReadonlyMap<string, SheetContext>, id: string | null): { scale: number; north: number; unitsPerMetre: number } | null {
  const view = id === null ? undefined : viewsByHandle(sheets).get(id);
  const sheet = view === undefined ? undefined : sheets.get(view.owner);
  return view === undefined || sheet === undefined ? null : { scale: view.scale, north: view.north, unitsPerMetre: sheetUnitsPerMetre(view.scale, sheet.mmPerUnit) };
}

/** What the drawing holds now, which the tables made from it are compared with (D8): by the view's own handle, from every sheet. */
async function tableSourcesOf(host: StylesHost, sheets: ReadonlyMap<string, SheetContext>): Promise<TableSources> {
  const rows = await coordinateSources(host);
  return { rows: (id) => rows.get(id), legend: await legendItemsOf(host), view: (id) => viewSourcesOf(sheets, id) };
}

// ---- What each cell follows (annotation PRD D6): one index per open drawing, filled as cells load and as commands apply ----

const followIndexes = new WeakMap<object, FollowIndex>();

/** The follow index of a drawing: the edit narrows its scan to the cells whose dimensions follow what changed. */
export const followIndexOf = (view: object): FollowIndex => {
  let index = followIndexes.get(view);
  if (index === undefined) followIndexes.set(view, (index = new FollowIndex()));
  return index;
};

/** A cell that was read: the DIMASSOC records in it say which dimensions follow which shapes. */
export function noteCellRecords(view: object, cell: number, records: CellRecords): void {
  const found: { handle: string; association: ReturnType<typeof associationOfRecord> }[] = [];
  for (const [, record] of records) {
    if (record.$t !== 'DimAssoc') continue;
    const dimension = dimensionOfRecord(record);
    if (dimension !== null) found.push({ handle: dimension, association: associationOfRecord(record) });
  }
  followIndexOf(view).noteCell(cell, found);
}

/** The operations a command, an undo or a redo applied. `cellOf` is the cell number a handle is saved in, null for the edit layer. */
export function noteFollowOperations(view: object, operations: readonly Operation[], cellOf: (handle: string) => number | null): void {
  followIndexOf(view).noteOperations(operations, cellOf);
}

/** An erase of dimensions: the shapes they followed no longer tell them (D6). Joined to the erase, so one undo brings both back. */
export async function releaseInCommand(host: StylesHost, owner: string, command: Command): Promise<Command> {
  if (!command.inverses.some((operation) => operation.op === 'put' && operation.record.$t === 'DimAssoc')) return command;
  try {
    const request = { type: 'modify', name: command.name, owner, entities: [] } as unknown as ModifyRequest;
    const released = await releaseShapes(host, request, command);
    return released.operations.length === 0 ? command : joined(command, released);
  } catch {
    return command;
  }
}

/**
 * Dimensions that a transform, a copy or a paste made: the copies follow the copies of their shapes (D6), and each gets its picture again
 * from its new points, a copy in a block of its own (D28, D29). Returns the command of the pictures, to join before the dimensions' own.
 */
export async function transformPictures(host: StylesHost, owner: string, name: string, items: readonly TransformedDimension[], copies: readonly { readonly old: string; readonly entity: Entity }[] | null, moved: ReadonlySet<string> = new Set()): Promise<Command | null> {
  if (copies !== null) relinkDimensionCopies(copies);
  if (items.length === 0) return null;
  const request = { type: 'modify', name, owner, entities: [] } as unknown as ModifyRequest;
  const made = await dimensionPictures(host, request, await annotateContext(host, false, owner), items, moved);
  return made.operations.length === 0 ? null : made;
}

/** The context the ops get: the worker's own text engine and the drawing's styles, and the sources of the tables for a refresh. */
export async function annotateContext(host: StylesHost, withSources = true, owner: string | null = null): Promise<DimensionContext> {
  // Where the layout is a sheet, its paper units and its views come with the context (sheets round); a refresh reaches every sheet.
  const sheets = await sheetContextsOf(host, owner, withSources);
  const sources = withSources ? await tableSourcesOf(host, sheets) : null;
  return { ...annotateContextOf(host, workerFonts().engine, sources, owner ?? '', sheets), followIndex: followIndexOf(host.view), onLooksDifferent: () => sayLooksDifferent(host) };
}

/** An `annotate` modification as one command, and the snapshot the page's commands read after it. */
export async function annotateChange(host: StylesHost, request: ModifyRequest, change: AnnotateChange): Promise<void> {
  const context = await annotateContext(host, true, request.owner);
  await annotateModify(host, request, change, context);
  await postAnnotateSnapshot(host);
}

/**
 * A grip or a properties row of dimensions only: it is the dimension's own change, which builds its block again (D28). True when it
 * was done here; false leaves the request to the generic path.
 */
export async function dimensionEditModify(host: StylesHost, request: ModifyRequest): Promise<boolean> {
  const edits = await dimensionEditsOf(host, request, request.change);
  if (edits === null) return false;
  const context = await annotateContext(host, false, request.owner);
  for (const { handle, changes } of edits) {
    const entity = request.entities.find((e) => e.handle === handle);
    if (entity === undefined) continue;
    for (const change of changes) {
      const own = { ...request, entities: [entity], change: { kind: 'annotate', annotate: { kind: 'dimension', op: { op: 'change', change } } } } as ModifyRequest;
      await annotateModify(host, own, own.change as AnnotateChange, context);
    }
  }
  return true;
}

/**
 * The step where hatches follow their boundary (`withAssociates`): the dimensions that follow the changed shapes go into the
 * same command, so one undo takes back the move and everything that followed (D6, D28). A failure here never loses the edit itself.
 */
export async function followInCommand(host: StylesHost, owner: string, command: Command, changed: ReadonlyMap<string, Entity>, removed: ReadonlySet<string>): Promise<Command> {
  const handles = new Set([...changed.keys(), ...removed]);
  if (handles.size === 0) return command;
  try {
    // Only the name and the layout of the request are read by the step.
    const request = { type: 'modify', name: command.name, owner, entities: [] } as unknown as ModifyRequest;
    // A dimension this command changes itself (moved with its shapes) is planned by the command, not from its old records.
    const own = new Set(command.operations.flatMap((operation) => (operation.op === 'put' && String(operation.record.$t).startsWith('Dimension') ? [operation.handle] : [])));
    const followed = await followDimensions(host, request, handles, await annotateContext(host, false, owner), changed, undefined, new Set(), own);
    if (followed.looksDifferent) sayLooksDifferent(host);
    return followed.command.operations.length === 0 ? command : joined(command, followed.command);
  } catch {
    return command;
  }
}

/** The scale a sheet's title block shows for its first view, rounded as `sheetScaleOf` rounds it; null without a view. */
const sheetScaleOfView = (view: SheetView | undefined): number | null => (view === undefined ? null : Math.round(view.scale * 1000) / 1000);

/**
 * A view's scale or turn changed in this command (a form, a gesture on the sheet, the properties, a conversion): the north arrow and the scale bar
 * that belong to it are made again in the same command, so one undo takes back both (sheets round), and so are the scale fields of the sheet's
 * title blocks when its first view changed scale (annotation PRD D42). A failure here never loses the edit itself; the check before plotting is
 * the safety net (`northStale`, `scaleBarStale`).
 */
export async function viewFollowersInCommand(host: StylesHost, owner: string, command: Command): Promise<Command> {
  const changed = command.operations.flatMap((operation) => (operation.op === 'put' && operation.record.$t === 'Viewport' ? [operation] : []));
  if (changed.length === 0) return command;
  try {
    const sheets = await sheetContextsOf(host, owner, false);
    const sheet = sheets.get(owner);
    if (sheet === undefined) return command;
    // The views as they will be: the sheet's own, with the ones this command puts.
    const views = new Map(sheet.views.map((view) => [view.handle, view]));
    const unitsPerMetre = unitsPerMetreOf(host.view.styles.insUnits);
    for (const { handle, record } of changed) {
      const entity = host.view.builder.detached([[handle, record]])[0];
      const made = entity instanceof Viewport ? sheetViewOf(entity, owner, sheet.mmPerUnit, unitsPerMetre) : null;
      if (made === null) views.delete(handle);
      else views.set(handle, made);
    }
    const after: SheetContext = { ...sheet, views: [...views.values()] };
    const ids = (await followersOf(host, new Set(changed.map(({ handle }) => handle)))).map(({ id }) => id);
    const world = new Map(sheets).set(owner, after);
    const context: DimensionContext = { ...(await annotateContext(host, false, owner)), sheets: world, sources: { rows: () => undefined, legend: [], view: (id) => viewSourcesOf(world, id) } };
    const request = { type: 'modify', name: command.name, owner, entities: [], current: [] } as unknown as ModifyRequest;
    let result = command;
    if (ids.length > 0) {
      const made = await refreshTables(host, request, context, ids);
      if (made.operations.length > 0) result = joined(result, made);
    }
    // Annotation PRD D42: the sheet's scale is its first view's, so the title block's scale field follows that view, as the arrow and the bar do.
    const scale = sheetScaleOfView(after.views[0]);
    if (scale !== null && scale !== sheetScaleOfView(sheet.views[0])) {
      const fields = await sheetScaleCommand(host, command.name, owner, scale);
      if (fields.operations.length > 0) result = joined(result, fields);
    }
    // The dimensions whose number comes from a view show the real length again (round 2), in the same command.
    const numbers = await refreshDimensionsOnSheet(host, request, context);
    return numbers.operations.length === 0 ? result : joined(result, numbers);
  } catch {
    return command;
  }
}

/**
 * The north arrows and scale bars with these ids, on the sheet `owner`, made again for the views they belong to now, as a command of its own:
 * a sheet made from a template, whose arrow and bar were made for the template's view, at its scale and turn (annotation PRD D36). The caller
 * folds it into its undo step. Only these ids: the rows and the legend are not read, so the tables of coordinates and the legends stay.
 */
export async function remakeFollowers(host: StylesHost, request: ModifyRequest, owner: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const sheets = await sheetContextsOf(host, owner, false);
  const context: DimensionContext = { ...(await annotateContext(host, false, owner)), sheets, sources: { rows: () => undefined, legend: [], view: (id) => viewSourcesOf(sheets, id) } };
  await applyAnnotate(host, { ...request, owner }, { kind: 'table', op: { op: 'refresh', ids } }, context);
}

/**
 * After the drawing's scale changed to 1:`scale`, `ratio` times what it was (`scaleChange`, already applied), what the model holds at a size
 * on paper is made again at it (annotation PRD D1): the labels of the model's lines and its tables (`remakeAtScale`), and every dimension style's DIMSCALE
 * times `ratio`, which builds the style's dimensions again (D28). Their sizes on paper are then what they were: the style dialog reads the
 * same millimetres. A dimension on a sheet keeps its own DIMSCALE (`sheetDimOverrides`), so it stays. Each is a command of its own; the
 * scale change joins them with its own into one undo step.
 */
export async function annotationsAtScale(host: StylesHost, name: string, scale: number, ratio: number): Promise<void> {
  const model = host.view.layoutOwners[0];
  const context = { ...(await annotateContext(host, true, model)), scale };
  const request = { type: 'modify', name, owner: model, entities: [], current: [] } as unknown as ModifyRequest;
  const onModel = inModelSpace(host);
  const lines: { line: BoundaryLine; options: LabelPlanOptions }[] = [];
  for (const { copy, values } of await carrying(host, LABEL_OPTIONS_KEY)) {
    const text = values.get(LABEL_OPTIONS_KEY);
    const kept = labelOptionsFromXData(typeof text === 'string' ? text : undefined);
    if (kept === null || !onModel(copy)) continue;
    const line = await boundaryOf(host, copy.records[0][0]);
    if (line !== null) lines.push({ line, options: { ...kept, scale: context.scale } });
  }
  await remakeAtScale(host, request, context, lines, ratio);
  const { document } = host.view.builder.entities([]);
  const ops: DimStyleOp[] = document.dimensionStyles.entries().map((style) => ({ op: 'change', name: style.name, changes: { dimscale: dimscaleOf(dimStyleOfDocument(document, style.name)) * ratio } }));
  if (ops.length > 0) await applyDimStyles(host, request, ops, context);
  // The page's dimension commands and the style dialog read the styles from the snapshot. A scale change is no edit request, which would send
  // it after the edits (found by hand 2026-12-15: the dialog read 2.5 mm at 1:1000 for a style the worker had made 5 mm).
  await postAnnotateSnapshot(host);
}

/** A PCB design's display unit as a dimension style's linear factor (the drawing is in mm) and its suffix. */
export function dimensionUnit(unit: string): { dimlfac: number; dimpost: string } {
  if (unit === 'mil') return { dimlfac: 1 / 0.0254, dimpost: '<> mil' };
  if (unit === 'in') return { dimlfac: 1 / 25.4, dimpost: '<> in' };
  return { dimlfac: 1, dimpost: '' };
}

/**
 * PCB PRD §5.9 A8 (D10): the board's dimensions measure in the design's display unit. Every dimension style takes the unit's factor and
 * suffix, and their dimensions are made again; after the units' own command, so the caller joins them into one undo step (`oneStep`).
 */
export async function dimensionsInUnit(host: StylesHost, name: string, unit: string): Promise<void> {
  const model = host.view.layoutOwners[0];
  const context = await annotateContext(host, true, model);
  const request = { type: 'modify', name, owner: model, entities: [], current: [] } as unknown as ModifyRequest;
  const { document } = host.view.builder.entities([]);
  const changes = dimensionUnit(unit);
  const ops: DimStyleOp[] = document.dimensionStyles.entries().map((style) => ({ op: 'change', name: style.name, changes }));
  if (ops.length > 0) await applyDimStyles(host, request, ops, context);
  await postAnnotateSnapshot(host);
}

/** The arrows and bars (their table ids) that belong to one of these views. */
async function followersOf(host: StylesHost, views: ReadonlySet<string>): Promise<{ id: string }[]> {
  const found = await carrying(host, TABLE_ID);
  return found.flatMap(({ values }) => {
    const text = values.get(TABLE_OPTIONS_KEY);
    const kept = tableOptionsFromXData(typeof text === 'string' ? text : undefined);
    return (kept?.kind === 'north' || kept?.kind === 'scaleBar') && kept.followView !== null && views.has(kept.followView) ? [{ id: String(values.get(TABLE_ID)) }] : [];
  });
}

/** Tells the page what its commands ask without a selection. */
export async function postAnnotateSnapshot(host: StylesHost): Promise<void> {
  host.post({ type: 'annotateSnapshot', snapshot: await annotateSnapshot(host) });
}

/** The page's question: the check before plotting reads the parcels the page named; the others are answered as they are asked. */
export async function answerAnnotateQuery(host: StylesHost, data: AnnotateRequest): Promise<void> {
  const { query } = data;
  const parcels = query.kind === 'plan' ? (await parcelsOfShapes(host, (await Promise.all(query.parcels.map((handle) => locate(host, handle)))).flat())).parcels : [];
  // The check compares the tables, arrows and bars with what the drawing holds now, so it needs the sources a refresh has.
  const sources = query.kind === 'plan' ? (await annotateContext(host, true)).sources : null;
  host.post({ type: 'annotateAnswer', seq: data.seq, answer: await answerAnnotate(host, data, parcels, sources) });
}
