import type { CoordinateRow } from '@mintplayer/mercator-annotate';
import type { Command, Entity } from '@mintplayer/mercator-cad';
import { rowsOfBoundary, tableOptionsFromXData, TABLE_OPTIONS_KEY, unitsPerMetreOf, type AnnotateChange, type TableSources } from '@mintplayer/mercator-snap';
import { Viewport } from '@mintplayer/mercator-cad';
import { viewportViewOf } from '@mintplayer/mercator-render';
import { placedCopies } from '../../styles/placed-copies';
import { parcelsOfShapes } from '../../parcels/parcels-worker';
import { joined, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { workerFonts } from '../../fonts/drawing-fonts';
import { annotateContextOf, annotateModify, annotateSnapshot, answerAnnotate, followDimensions, LooksDifferentOnce } from './index';
import type { AnnotateRequest } from './annotate.protocol';
import { boundaryOf } from './annotate-answers';
import { carrying, locate, TABLE_ID } from './apply-annotate';
import { releaseShapes, type DimensionContext } from './apply-dimensions';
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

/**
 * The view each sheet shows (D8): its scale n of 1:n and the turn of north, by the sheet's block handle, which is what a north arrow or a scale bar
 * that follows a view keeps as its view (`followView`). A sheet with no view of model space has none, and its tables are left as they are.
 */
async function viewsOfSheets(host: StylesHost): Promise<Map<string, { scale: number; north: number }>> {
  const views = new Map<string, { scale: number; north: number }>();
  const unitsPerMetre = unitsPerMetreOf(host.view.styles.insUnits);
  const copies = await placedCopies(host, ['"Viewport"'], (record) => record.$t === 'Viewport');
  for (const { records, entity } of copies) {
    if (!(entity instanceof Viewport)) continue;
    const cell = host.view.saves.cellOf(records[0][0]);
    const owner = typeof cell === 'string' ? cell.split(':')[0] : undefined;
    const shown = viewportViewOf(entity);
    if (owner !== undefined && shown !== null && !views.has(owner)) views.set(owner, { scale: (shown.scale * 1000) / unitsPerMetre, north: shown.twist });
  }
  return views;
}

/** What the drawing holds now, which the tables made from it are compared with (D8). */
async function tableSourcesOf(host: StylesHost): Promise<TableSources> {
  const rows = await coordinateSources(host);
  const views = await viewsOfSheets(host);
  return { rows: (id) => rows.get(id), legend: await legendItemsOf(host), view: (id) => (id === null ? null : (views.get(id) ?? null)) };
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
  const made = await dimensionPictures(host, request, await annotateContext(host, false), items, moved);
  return made.operations.length === 0 ? null : made;
}

/** The context the ops get: the worker's own text engine and the drawing's styles, and the sources of the tables for a refresh. */
export async function annotateContext(host: StylesHost, withSources = true): Promise<DimensionContext> {
  const sources = withSources ? await tableSourcesOf(host) : null;
  return { ...annotateContextOf(host, workerFonts().engine, sources), followIndex: followIndexOf(host.view), onLooksDifferent: () => sayLooksDifferent(host) };
}

/** A north arrow or a scale bar that follows "the view" follows the view of the sheet it is made on: its view is that sheet's block (D8). */
function followingThisSheet(request: ModifyRequest, change: AnnotateChange): AnnotateChange {
  const op = change.annotate as unknown as { op?: string; followView?: string | null };
  if ((op.op !== 'north' && op.op !== 'scaleBar') || op.followView !== 'yes') return change;
  return { ...change, annotate: { ...change.annotate, followView: request.owner } } as unknown as AnnotateChange;
}

/** An `annotate` modification as one command, and the snapshot the page's commands read after it. */
export async function annotateChange(host: StylesHost, request: ModifyRequest, change: AnnotateChange): Promise<void> {
  const context = await annotateContext(host);
  await annotateModify(host, request, followingThisSheet(request, change), context);
  await postAnnotateSnapshot(host);
}

/**
 * A grip or a properties row of dimensions only: it is the dimension's own change, which builds its block again (D28). True when it
 * was done here; false leaves the request to the generic path.
 */
export async function dimensionEditModify(host: StylesHost, request: ModifyRequest): Promise<boolean> {
  const edits = await dimensionEditsOf(host, request, request.change);
  if (edits === null) return false;
  const context = await annotateContext(host, false);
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
    const followed = await followDimensions(host, request, handles, await annotateContext(host, false), changed, undefined, new Set(), own);
    if (followed.looksDifferent) sayLooksDifferent(host);
    return followed.command.operations.length === 0 ? command : joined(command, followed.command);
  } catch {
    return command;
  }
}

/** Tells the page what its commands ask without a selection. */
export async function postAnnotateSnapshot(host: StylesHost): Promise<void> {
  host.post({ type: 'annotateSnapshot', snapshot: await annotateSnapshot(host) });
}

/** The page's question: the check before plotting reads the parcels the page named; the others are answered as they are asked. */
export async function answerAnnotateQuery(host: StylesHost, data: AnnotateRequest): Promise<void> {
  const { query } = data;
  const parcels = query.kind === 'plan' ? (await parcelsOfShapes(host, (await Promise.all(query.parcels.map((handle) => locate(host, handle)))).flat())).parcels : [];
  host.post({ type: 'annotateAnswer', seq: data.seq, answer: await answerAnnotate(host, data, parcels) });
}
