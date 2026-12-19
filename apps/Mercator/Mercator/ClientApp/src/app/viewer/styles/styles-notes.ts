import { drawingScaleOf, headerWith, Insert, type CadDocument, type CadRecords, type Entity, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import { DrawContext, isPrintSymbol } from '@mintplayer/mercator-render';
import { styleCopies } from '@mintplayer/mercator-snap';
import type { Opened } from '../view.worker';
import type { ViewResponse } from '../view.protocol';
import { hexOf, type StylesState } from './styles-host';
import { SCALE_RECORD_TYPES } from './scale-change';
import { textOptions } from '../fonts/drawing-fonts';
import { insUnitsOfHeader } from './drawing-unit-change';
import { noteDesign } from '../worker/pcb-design-records';
import { keptPatterns } from './styles-apply';
import { blockInfoOf, blockSignature, instanceOf } from './symbol-instances';
import type { SymbolBlockInfo, SymbolInstanceData } from './styles-protocol';

// What the worker keeps of the styles work as commands, undos, redos and other tabs' saves go by: the scale's records,
// the tables the style commands add to, the application ids, the stored head's header (a `header` operation), and the
// print-size symbols' instances for the GPU (D29, D31).

/** The state of a drawing just opened. */
export function initStyles(head: CadRecords, document: CadDocument, rootHandle: string): StylesState {
  const scaleRecords = new Map([...head.records].filter(([, record]) => SCALE_RECORD_TYPES.includes(record.$t)));
  const blockTable = hexOf(document.blockRecords.handle);
  const tables = new Map<string, RecordObject>();
  const table = head.records.get(blockTable);
  if (table !== undefined) tables.set(blockTable, table);
  const appIds = new Map<string, string>();
  for (const [handle, record] of head.records) if (record.$t === 'AppId' && typeof record['name'] === 'string') appIds.set(handle, record['name']);
  return { insUnits: document.header.insUnits, scale: drawingScaleOf(scaleRecords, rootHandle), scaleRecords, tables, appIds, blockTable, instances: new Map(), blocksSent: new Map(), copiesSent: '[]' };
}

/**
 * The tables after records that were put in the document ahead of their command (`StylesHost.prepare`): what the same command
 * adds next goes into the tables as these records left them. The page hears of it when the command is applied.
 */
export function notePrepared(view: Opened, operations: readonly Operation[]): void {
  const { styles } = view;
  for (const operation of operations) {
    if (operation.op === 'header') continue;
    const { handle } = operation;
    if (operation.op === 'remove') {
      view.layerRecords.delete(handle);
      view.styleRecords.delete(handle);
      styles.appIds.delete(handle);
      continue;
    }
    const { record } = operation;
    if (handle === view.layersHandle || record.$t === 'Layer') view.layerRecords.set(handle, record);
    if (handle === view.lineTypesHandle || handle === view.textStylesHandle || record.$t === 'LineType' || record.$t === 'TextStyle') view.styleRecords.set(handle, record);
    if (styles.tables.has(handle)) styles.tables.set(handle, record);
    if (record.$t === 'AppId' && typeof record['name'] === 'string') styles.appIds.set(handle, record['name']);
  }
}

type Post = (message: ViewResponse) => void;

/** Tells the page which of the libraries' items the drawing has, when that is not what it was told last (library update PRD D17). */
export function postCopies(view: Opened, post: Post): void {
  const copies = styleCopies(view.builder.entities([]).document, keptPatterns(view));
  const signature = JSON.stringify(copies);
  if (signature === view.styles.copiesSent) return;
  view.styles.copiesSent = signature;
  post({ type: 'styleCopies', copies });
}

/**
 * Whether operations can have changed a copy: a block's or a linetype's record, or their tables, which every one that comes or goes
 * changes, or what the root dictionary holds.
 */
function touchCopies(view: Opened, operations: readonly Operation[]): boolean {
  const tables = new Set([view.styles.blockTable, view.lineTypesHandle, view.rootHandle]);
  return operations.some((operation) => operation.op === 'put' && (tables.has(operation.handle) || COPY_RECORDS.has(operation.record.$t)));
}

const COPY_RECORDS: ReadonlySet<string> = new Set(['BlockRecord', 'LineType', 'XRecord']);

/**
 * The operations a command, an undo, a redo or another tab's save applied, noted after the builder took them. A header
 * operation keeps the stored head current (the next save sends it, D37); a changed scale and the symbol instances go to
 * the page.
 */
export function noteStyles(view: Opened, operations: readonly Operation[], post: Post): void {
  noteDesign(view, operations);
  const state = view.styles;
  const touched: string[] = [];
  const gone: string[] = [];
  for (const operation of operations) {
    if (operation.op === 'header') {
      view.contentHead = { ...view.contentHead, document: headerWith(view.contentHead.document, operation) };
      const insUnits = insUnitsOfHeader(view.contentHead.document['header'] as RecordObject | undefined);
      if (insUnits !== state.insUnits) {
        state.insUnits = insUnits;
        post({ type: 'drawingUnit', insUnits });
      }
    } else if (operation.op === 'put') {
      const record = operation.record;
      if (SCALE_RECORD_TYPES.includes(record.$t)) state.scaleRecords.set(operation.handle, record);
      if (state.tables.has(operation.handle)) state.tables.set(operation.handle, record);
      if (record.$t === 'AppId' && typeof record['name'] === 'string') state.appIds.set(operation.handle, record['name']);
      if (typeof record['$k'] === 'number') {
        if (record.$t === 'Insert') touched.push(operation.handle);
        else if (state.instances.has(operation.handle)) gone.push(operation.handle);
      }
    } else {
      state.scaleRecords.delete(operation.handle);
      state.appIds.delete(operation.handle);
      if (state.instances.has(operation.handle)) gone.push(operation.handle);
    }
  }
  const scale = drawingScaleOf(state.scaleRecords, view.rootHandle);
  if (scale !== state.scale) {
    state.scale = scale;
    post({ type: 'scale', scale });
  }
  const entities = touched.map((handle) => view.builder.entity(handle)).filter((entity): entity is Entity => entity !== null);
  syncInstances(view, entities, gone, post);
  if (touchCopies(view, operations)) postCopies(view, post);
}

/** The INSERTs among entities a cell loaded: new instances for the page. */
export function scanInstances(view: Opened, entities: readonly Entity[], post: Post): void {
  syncInstances(view, entities.filter((entity) => entity instanceof Insert), [], post);
}

function syncInstances(view: Opened, entities: readonly Entity[], gone: readonly string[], post: Post): void {
  const state = view.styles;
  if (entities.length === 0 && gone.length === 0) return;
  const document = view.builder.entities([]).document;
  const context = new DrawContext(document, textOptions());
  const put: SymbolInstanceData[] = [];
  const blocks: SymbolBlockInfo[] = [];
  const removed = new Set(gone.filter((handle) => state.instances.delete(handle)));
  for (const entity of entities) {
    const handle = hexOf(entity.handle);
    const instance = instanceOf(entity, state.scale, context);
    if (instance === null) {
      // An INSERT that is no instance any more (its block changed, or it was replaced).
      if (state.instances.delete(handle)) removed.add(handle);
      continue;
    }
    removed.delete(handle);
    state.instances.set(handle, instance);
    put.push(instance);
    const block = (entity as Insert).block;
    if (block !== null && isPrintSymbol(block)) {
      const info = blockInfoOf(block);
      const signature = blockSignature(info);
      if (state.blocksSent.get(info.id) !== signature) {
        state.blocksSent.set(info.id, signature);
        blocks.push(info);
      }
    }
  }
  if (put.length > 0 || removed.size > 0 || blocks.length > 0) post({ type: 'symbols', blocks, put, removed: [...removed] });
}
