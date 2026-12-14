import type { CoordinateRow } from '@mintplayer/mercator-annotate';
import type { Command, Entity } from '@mintplayer/mercator-cad';
import { rowsOfBoundary, tableOptionsFromXData, TABLE_OPTIONS_KEY, type AnnotateChange, type TableSources } from '@mintplayer/mercator-snap';
import { parcelsOfShapes } from '../../parcels/parcels-worker';
import { joined, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { workerFonts } from '../../fonts/drawing-fonts';
import { annotateContextOf, annotateModify, annotateSnapshot, answerAnnotate, followDimensions, LooksDifferentOnce } from './index';
import type { AnnotateRequest } from './annotate.protocol';
import { boundaryOf } from './annotate-answers';
import { carrying, locate, TABLE_ID } from './apply-annotate';
import type { DimensionContext } from './apply-dimensions';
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

/** What the drawing holds now, which the tables made from it are compared with (D8). A view is not known here: those tables are left as they are. */
async function tableSourcesOf(host: StylesHost): Promise<TableSources> {
  const rows = await coordinateSources(host);
  return { rows: (id) => rows.get(id), legend: await legendItemsOf(host), view: () => null };
}

/** The context the ops get: the worker's own text engine and the drawing's styles, and the sources of the tables for a refresh. */
export async function annotateContext(host: StylesHost, withSources = true): Promise<DimensionContext> {
  const sources = withSources ? await tableSourcesOf(host) : null;
  return { ...annotateContextOf(host, workerFonts().engine, sources), onLooksDifferent: () => sayLooksDifferent(host) };
}

/** An `annotate` modification as one command, and the snapshot the page's commands read after it. */
export async function annotateChange(host: StylesHost, request: ModifyRequest, change: AnnotateChange): Promise<void> {
  const context = await annotateContext(host);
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
    const followed = await followDimensions(host, request, handles, await annotateContext(host, false), changed);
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
