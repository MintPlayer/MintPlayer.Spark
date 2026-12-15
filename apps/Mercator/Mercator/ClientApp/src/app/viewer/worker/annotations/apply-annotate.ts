import {
  ANNOT_APP,
  buildCoordinateTable,
  buildLegend,
  northArrow,
  scaleBar,
  type AnnotContext,
  type AnnotEntity,
  type BoundaryLine,
  type CoordinateRow,
  type LegendItem,
} from '@mintplayer/mercator-annotate';
import { addEntitiesCommand, currentLayer, entityRecordHandles, eraseCommand, Insert, MText, NORTH_TABLE, ownersOf, readKeyValues, recordKeyValues, replaceCommand, TABLE_ID, XYZ, type BlockRecord, type Command, type Entity, type Layer, type RecordObject } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import {
  inCurrentStyle,
  LABEL_AT_KEY,
  LABEL_OPTIONS_KEY,
  labelOptionsFromXData,
  labelOptionsToXData,
  paperToDrawing,
  planLabels,
  sizingOf,
  staleTables,
  TABLE_OPTIONS_KEY,
  tableOptionsFromXData,
  tableOptionsToXData,
  unitsPerMetreOf,
  type AnnotateOp,
  type ExistingLabel,
  type KeptTable,
  type LabelOp,
  type LabelPlanOptions,
  type PropertyTables,
  type SelectedEntity,
  type Sizing,
  type StoredTable,
  type TableOp,
  type TableRefresh,
  type TableSources,
} from '@mintplayer/mercator-snap';
import { editLayerFor } from '../../layer-mode-edit';
import { inModelSpace } from '../annotation-modify';
import { placedCopies, type PlacedCopy } from '../../styles/placed-copies';
import { appIdAdd } from '../../styles/styles-apply';
import { emptyCommand, joined, type StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { cadEntityOf, stamp } from './annotation-entities';
import { ensureBlocks, freeBlockName, newBlock, replaceBlockShapes } from './anonymous-blocks';
import { viewsByHandle, type SheetContext } from './sheet-context';

// The worker's side of the labels, tables, legends, north arrows and scale bars (annotation PRD D7, D8): every op is one command, so
// one undo takes back what it made, the labels of every line and the options kept on them together. What the drawing holds of them
// is found by Mercator's xdata (`MERCATOR_ANNOT`): `labelOf`/`labelKey` on a label, `tableId`/`tableKey` on a table's entities and
// `tableOptions` on the first of them. Nothing here guesses from the look of a shape.

export const LABEL_OF = 'labelOf';
export const LABEL_KEY = 'labelKey';
export { TABLE_ID };
export const TABLE_KEY = 'tableKey';

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** What an op needs besides the host: the builder's context, the drawing's scale and what the drawing holds for a refresh. */
export interface AnnotateContext {
  readonly annot: AnnotContext;
  /** The drawing's scale n of 1:n and its unit (drawing units in a metre). */
  readonly scale: number;
  readonly unitsPerMetre: number;
  /** What the drawing holds now (the rows of a table's source, the legend's items, the views): for `refresh`. */
  readonly sources: TableSources | null;
  /** The layout the request is made on (the handle of its block). */
  readonly owner: string;
  /** The sheets by their owner: the request's own, and all of them for a refresh. A layout that is no sheet is not in it (sheets round). */
  readonly sheets: ReadonlyMap<string, SheetContext>;
}

export const hex = (handle: number): string => handle.toString(16).toUpperCase();
const documentOf = (host: StylesHost) => host.view.builder.entities([]).document;

/** The context from the drawing's own scale and unit. */
export const contextOf = (host: StylesHost, annot: AnnotContext, sources: TableSources | null, owner = '', sheets: ReadonlyMap<string, SheetContext> = new Map()): AnnotateContext => ({
  annot,
  scale: host.view.styles.scale,
  unitsPerMetre: unitsPerMetreOf(host.view.styles.insUnits),
  sources,
  owner,
  sheets,
});

/** The pair (scale, unitsPerMetre) that sizes on paper are made with on the layout `owner`: the sheet's own paper units, or the drawing's scale and unit (sheets round). */
export const sizingIn = (context: AnnotateContext, owner: string, viewScale: number | null = null): Sizing => {
  const sheet = context.sheets.get(owner);
  return sheet === undefined ? { scale: context.scale, unitsPerMetre: context.unitsPerMetre } : sizingOf({ kind: 'sheet', mmPerUnit: sheet.mmPerUnit, viewScale });
};

/** The handle of the application id `MERCATOR_ANNOT` in the drawing, or null while it holds none: then nothing is Mercator's. */
const appHandle = (host: StylesHost): string | null => [...host.view.styles.appIds].find(([, name]) => name === ANNOT_APP)?.[0] ?? null;

/** Every shape that carries a value under this key of Mercator's xdata, in every cell and in what the session changed. */
export async function carrying(host: StylesHost, key: string): Promise<{ copy: PlacedCopy; values: Map<string, string | number | boolean> }[]> {
  const app = appHandle(host);
  if (app === null) return [];
  const appIds = host.view.styles.appIds;
  const found = await placedCopies(host, [`"${app}"`], (record) => keyed(record, key, appIds));
  return found.map((copy) => ({ copy, values: readKeyValues(copy.entity, ANNOT_APP) }));
}

const keyed = (record: RecordObject, key: string, appIds: ReadonlyMap<string, string>): boolean => recordKeyValues(record, ANNOT_APP, appIds).has(key);

/** The place of a handle the page only knows by name: where this session saved it, else the cell whose lines hold it. */
export async function locate(host: StylesHost, handle: string): Promise<SelectedEntity[]> {
  const { view } = host;
  const saved = view.saves.cellOf(handle);
  const known = saved === undefined || saved === null ? undefined : view.cellNumbers.get(saved);
  if (known !== undefined) return [{ handle, cell: known }];
  for (const [cell, { name }] of view.cells.entries()) if ((await host.cellText(name)).includes(`["${handle}"`)) return [{ handle, cell }];
  return view.builder.record(handle) === undefined ? [] : [{ handle, cell: null }];
}

/** The layer new shapes take: the current one, or the first Edit layer (D40 of the layers' PRD). Null with a message when there is none. */
function targetLayer(host: StylesHost, request: ModifyRequest): Layer | null | undefined {
  const document = documentOf(host);
  const tables: PropertyTables = { layer: (layer) => document.layers.get(layer), lineType: (lineType) => document.lineTypes.get(lineType) };
  return editLayerFor(inCurrentStyle([], request.current ?? [], tables, currentLayer(document)), new DrawContext(document).layers);
}

export class Work {
  command: Command;
  readonly said: string[] = [];
  readonly added: Entity[] = [];
  private readonly started = performance.now();

  constructor(
    readonly host: StylesHost,
    readonly request: ModifyRequest,
    readonly context: AnnotateContext,
  ) {
    this.command = emptyCommand(request.name);
  }

  get document() {
    return documentOf(this.host);
  }

  join(command: Command): void {
    this.command = joined(this.command, command);
  }

  /** The drawing registers Mercator's application id in the same command, or a file drops the xdata. */
  register(): void {
    const registered = appIdAdd(this.host, this.request.name, ANNOT_APP);
    if (registered === null) return;
    this.host.prepare(registered.command);
    this.join(registered.command);
  }

  /** New shapes from specs, each with its xdata, in the layout of the request. Returns them. */
  add(specs: readonly AnnotEntity[], values: (spec: AnnotEntity, index: number) => Record<string, string | number | boolean>): Entity[] {
    const layer = targetLayer(this.host, this.request);
    if (layer === undefined) {
      this.said.push('noEditLayer');
      return [];
    }
    const owner = this.document.blockRecords.entries().find((record) => hex(record.handle) === this.request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${this.request.owner}.`);
    const entities: Entity[] = [];
    specs.forEach((spec, i) => {
      const entity = cadEntityOf(spec, this.document);
      if (entity === null) return;
      stamp(entity, ANNOT_APP, values(spec, i));
      entities.push(entity);
    });
    return this.addEntities(entities);
  }

  /** Shapes that are made already, added with their handles and the layer, in the layout of the request. */
  addEntities(entities: Entity[]): Entity[] {
    const layer = targetLayer(this.host, this.request);
    if (layer === undefined) {
      this.said.push('noEditLayer');
      return [];
    }
    const owner = this.document.blockRecords.entries().find((record) => hex(record.handle) === this.request.owner);
    if (owner === undefined) throw new Error(`The drawing has no block record ${this.request.owner}.`);
    if (entities.length === 0) return [];
    this.register();
    this.bindAppIds(entities);
    const made = addEntitiesCommand(this.request.name, entities, owner, layer, this.host.view.seed);
    this.host.placeNew(this.request.owner, this.document, entities, made.operations);
    this.join(made);
    this.added.push(...entities);
    return entities;
  }

  /**
   * The xdata of Mercator's application on these shapes names the drawing's own APPID record (`register` made sure there is one). `stamp`
   * gives a shape that had none an AppId of the name alone, which the record then held as a copy without a handle: the scans that find a
   * table, a label or a typed number again look for the record's handle in a cell's lines, so after the drawing was opened again none of
   * them was found (a scale bar no longer followed its view, the check before plotting no longer saw it), and a DWG had nothing to refer
   * to (annotation PRD D39).
   */
  private bindAppIds(entities: readonly Entity[]): void {
    const registered = this.document.appIds.get(ANNOT_APP);
    if (registered === null) return;
    for (const entity of entities) {
      for (const data of entity.extendedData ?? []) if (data.appId.name === ANNOT_APP && data.appId !== registered) data.appId = registered;
    }
  }

  erase(copies: readonly PlacedCopy[]): void {
    if (copies.length > 0) this.join(eraseCommand(this.request.name, copies.map((copy) => copy.records)));
  }

  replace(pairs: readonly PlacedCopy[]): void {
    if (pairs.length === 0) return;
    this.bindAppIds(pairs.map(({ entity }) => entity));
    const made = replaceCommand(this.request.name, pairs);
    this.join(made);
    // A record that travels with the shape and is new (a dimension's DIMASSOC and its dictionary) is saved in the shape's cell.
    const { saves } = this.host.view;
    for (const { records, entity } of pairs) {
      const [parent] = records[0];
      const cell = saves.cellOf(parent);
      if (cell === undefined) continue;
      const own = new Set(entityRecordHandles(entity));
      for (const operation of made.operations) {
        if (operation.op === 'put' && own.has(operation.handle) && saves.cellOf(operation.handle) === undefined) saves.placed(operation.handle, { cell, entity: false, primitives: 0, box: null, with: parent });
      }
    }
  }

  async finish(): Promise<void> {
    const { host } = this;
    if (this.command.operations.length === 0) return host.applyEdit([], [], this.started, [], this.said);
    const recorded = host.recorded(await host.associated(this.request.owner, this.command));
    await host.applyEdit(recorded.operations, ownersOf(recorded), this.started, [], this.said);
  }
}

// ---- Labels ----

const place = (x: number, y: number): string => `${x},${y}`;
const placeOf = (text: unknown): [number, number] | null => {
  if (typeof text !== 'string') return null;
  const [x, y] = text.split(',').map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
};

async function labelsOf(host: StylesHost): Promise<{ copy: PlacedCopy; label: ExistingLabel; of: string }[]> {
  const found = await carrying(host, LABEL_KEY);
  return found.map(({ copy, values }) => {
    const text = copy.entity as MText;
    return {
      copy,
      of: String(values.get(LABEL_OF) ?? ''),
      label: { key: String(values.get(LABEL_KEY)), text: text.value, at: [text.insertPoint.x, text.insertPoint.y], madeAt: placeOf(values.get(LABEL_AT_KEY)) },
    };
  });
}

/** `sizes`: a label the user moved keeps its place but takes the new height (a scale change, `remakeAtScale`). */
async function labels(work: Work, op: LabelOp, sizes = false): Promise<void> {
  const { host } = work;
  const have = await labelsOf(host);
  if (op.op === 'remove') {
    work.erase(have.filter(({ label }) => op.keys.includes(label.key)).map(({ copy }) => copy));
    return;
  }
  const items = op.op === 'make' ? [{ line: op.line, options: op.options }] : op.lines;
  for (const { line, options } of items) {
    const mine = have.filter(({ label }) => label.key.startsWith(`${line.key}:`));
    const plan = planLabels(
      mine.map(({ label }) => label),
      line,
      options as LabelPlanOptions,
    );
    work.add(
      plan.add.map((spec) => spec.entity),
      (_, i) => ({ [LABEL_OF]: line.key, [LABEL_KEY]: plan.add[i].key, [LABEL_AT_KEY]: place(plan.add[i].entity.at[0], plan.add[i].entity.at[1]) }),
    );
    const changed: PlacedCopy[] = [];
    for (const { key, spec, keepPlace } of plan.update) {
      const found = mine.find(({ label }) => label.key === key);
      if (found === undefined) continue;
      const text = found.copy.entity as MText;
      text.value = spec.entity.value;
      if (!keepPlace) {
        text.insertPoint = new XYZ(spec.entity.at[0], spec.entity.at[1], spec.entity.at[2]);
        text.alignmentPoint = new XYZ(Math.cos(spec.entity.rotation), Math.sin(spec.entity.rotation), 0);
        text.height = spec.entity.height;
        stamp(found.copy.entity, ANNOT_APP, { [LABEL_AT_KEY]: place(spec.entity.at[0], spec.entity.at[1]) });
      } else if (sizes) text.height = spec.entity.height;
      changed.push(found.copy);
    }
    work.replace(changed);
    work.erase(mine.filter(({ label }) => plan.remove.includes(label.key)).map(({ copy }) => copy));
    await keepLabelOptions(work, line, options as LabelPlanOptions);
  }
}

/** The line keeps the options its labels were made with, so that a refresh gives the same kind of labels (round 3). */
async function keepLabelOptions(work: Work, line: BoundaryLine, options: LabelPlanOptions): Promise<void> {
  const { host } = work;
  const [found] = await host.readShapes(await locate(host, line.key), true);
  if (found === undefined) return;
  const text = labelOptionsToXData(options);
  if (labelOptionsFromXData(readKeyValues(found.entity, ANNOT_APP).get(LABEL_OPTIONS_KEY) as string | undefined) !== null && readKeyValues(found.entity, ANNOT_APP).get(LABEL_OPTIONS_KEY) === text) return;
  work.register();
  stamp(found.entity, ANNOT_APP, { [LABEL_OPTIONS_KEY]: text });
  work.replace([{ records: found.records, entity: found.entity }]);
}

/** The options a line kept for its labels, or null. */
export async function labelOptionsOfLine(host: StylesHost, handle: string): Promise<LabelPlanOptions | null> {
  const [found] = await host.readShapes(await locate(host, handle), false);
  if (found === undefined) return null;
  const value = readKeyValues(found.entity, ANNOT_APP).get(LABEL_OPTIONS_KEY);
  return labelOptionsFromXData(typeof value === 'string' ? value : undefined);
}

// ---- Tables ----

interface Made {
  readonly id: string;
  readonly key: string | null;
  /** Where its insert goes when it is placed. */
  readonly at: readonly [number, number, number];
  readonly entities: readonly AnnotEntity[];
  readonly kept: KeptTable;
}

/**
 * A table's shapes stand round zero in their block, and its place is its insert's alone. So what moves the insert (a move by hand, a
 * conversion to another coordinate system) moves all of it, and a refresh, which makes the shapes again, can't put it back where it was.
 */
const ZERO: [number, number, number] = [0, 0, 0];

/** A table's id on a sheet: its own id and the sheet, so two sheets can each have a legend or a table of coordinates (sheets round). */
const idOnSheet = (id: string, owner: string): string => `${id.replace(/@[0-9A-Fa-f]+$/, '')}@${owner}`;

/** `existingId`: the id a table that is made again already has, which it keeps (a copied sheet's table has its original's id until it is made again). */
function madeTable(context: AnnotateContext, op: Exclude<TableOp, { op: 'refresh' }>, owner: string, existingId?: string): Made {
  const sheet = context.sheets.get(owner);
  if (op.op === 'coordinates') {
    const options = { ...op.options, origin: ZERO };
    const result = buildCoordinateTable(op.rows, options, context.annot);
    const handles = op.source.kind === 'points' ? { kind: 'points' as const, handles: op.source.handles } : op.source;
    const id = existingId ?? (sheet === undefined ? (op.options.id ?? result.key) : idOnSheet(op.options.id ?? result.key, owner));
    return { id, key: result.key, at: op.options.origin, entities: result.built.entities, kept: { kind: 'coordinates', options, source: handles } };
  }
  if (op.op === 'legend') {
    const sizing = sizingIn(context, owner);
    const textHeight = paperToDrawing(op.textHeightMm, sizing.scale, sizing.unitsPerMetre);
    const id = existingId ?? (sheet === undefined ? op.id : idOnSheet(op.id, owner));
    const built = buildLegend(op.items, { origin: ZERO, swatch: textHeight, rowGap: textHeight * 0.5, textHeight, title: op.title, id });
    return { id, key: built.key, at: [op.at[0], op.at[1], 0], entities: built.entities, kept: { kind: 'legend', id, at: [0, 0], textHeightMm: op.textHeightMm, title: op.title } };
  }
  const at = op.options.at;
  // A north arrow and a scale bar belong to ONE view, by its handle: its scale and its turn are read from the view itself, never taken from
  // what the page sent. On a sheet a size on paper is a size in paper units, so the unit is made from the view's n and the sheet's millimetres
  // per unit (`sizingOf`). One arrow and one bar per view; one without a view is one per sheet (sheets round).
  const view = op.followView === null ? undefined : viewsByHandle(context.sheets).get(op.followView);
  const onSheet = view === undefined ? sheet : (context.sheets.get(view.owner) ?? sheet);
  const scale = view?.scale ?? op.options.scale;
  const sized = onSheet === undefined ? { scale: op.options.scale, unitsPerMetre: op.options.unitsPerMetre } : sizingOf({ kind: 'sheet', mmPerUnit: onSheet.mmPerUnit, viewScale: scale });
  const unique = op.followView ?? (onSheet === undefined ? '' : `@${owner}`);
  if (op.op === 'north') {
    const options = { ...op.options, at: ZERO, ...sized, ...(view === undefined ? {} : { rotation: view.north }) };
    return { id: existingId ?? `${NORTH_TABLE}${unique}`, key: null, at, entities: northArrow(options), kept: { kind: 'north', options, followView: op.followView } };
  }
  const options = { ...op.options, at: ZERO, ...sized };
  return { id: existingId ?? `scaleBar:${unique}`, key: null, at, entities: scaleBar(options).entities, kept: { kind: 'scaleBar', options, followView: op.followView } };
}

/** The tables of the drawing as they stand: the anchor shape of each (the one that keeps the options) and what is stored of it. */
async function tablesOf(host: StylesHost): Promise<{ id: string; stored: StoredTable | null; kept: KeptTable | null; members: PlacedCopy[] }[]> {
  const ids = await carrying(host, TABLE_ID);
  const byId = new Map<string, { copy: PlacedCopy; values: Map<string, string | number | boolean> }[]>();
  for (const found of ids) byId.set(String(found.values.get(TABLE_ID)), [...(byId.get(String(found.values.get(TABLE_ID))) ?? []), found]);
  return [...byId].map(([id, members]) => {
    const anchor = members.find(({ values }) => values.has(TABLE_OPTIONS_KEY));
    const kept = tableOptionsFromXData(anchor === undefined ? undefined : (anchor.values.get(TABLE_OPTIONS_KEY) as string));
    const key = String(anchor?.values.get(TABLE_KEY) ?? '');
    return { id, members: members.map(({ copy }) => copy), stored: storedOf(id, key, kept), kept };
  });
}

function storedOf(id: string, key: string, kept: KeptTable | null): StoredTable | null {
  if (kept === null) return null;
  if (kept.kind === 'coordinates') return { kind: 'coordinates', id, key, options: kept.options, rows: [] };
  if (kept.kind === 'legend') return { kind: 'legend', id, key, items: [] };
  return { kind: kind(kept), id, options: kept.options, followView: kept.followView } as StoredTable;
}
const kind = (kept: Extract<KeptTable, { kind: 'north' | 'scaleBar' }>): 'north' | 'scaleBar' => kept.kind;

async function tables(work: Work, op: TableOp): Promise<void> {
  const have = await tablesOf(work.host);
  if (op.op === 'refresh') {
    const sources = work.context.sources;
    if (sources === null) return;
    const wanted = have.filter(({ id }) => op.ids.length === 0 || op.ids.includes(id));
    const stored = wanted.flatMap(({ stored }) => (stored === null ? [] : [stored]));
    for (const refresh of staleTables(stored, sources)) await remake(work, have, refresh);
    return;
  }
  await put(work, have, madeTable(work.context, op, work.request.owner), true);
}

/** The layout a table stands on: the one whose cell holds its insert (its first record); the request's own where this session has not saved it. */
function ownerOfTable(work: Work, copy: PlacedCopy | undefined): string {
  const cell = copy === undefined ? undefined : work.host.view.saves.cellOf(copy.records[0][0]);
  return typeof cell === 'string' ? cell.split(':')[0] : work.request.owner;
}

/** One table made again from what its record keeps, with the new rows, items or view. It stays on the layout it is on. */
async function remake(work: Work, have: Awaited<ReturnType<typeof tablesOf>>, refresh: TableRefresh): Promise<void> {
  const found = have.find(({ id }) => id === refresh.id);
  const kept = found?.kept;
  if (kept === undefined || kept === null) return;
  const owner = ownerOfTable(work, found?.members[0]);
  const { context } = work;
  if (refresh.kind === 'coordinates' && kept.kind === 'coordinates') await put(work, have, madeTable(context, { op: 'coordinates', rows: refresh.rows, options: kept.options, source: kept.source }, owner, refresh.id), false);
  else if (refresh.kind === 'legend' && kept.kind === 'legend') await put(work, have, madeTable(context, { op: 'legend', items: refresh.items, at: kept.at, id: kept.id, textHeightMm: kept.textHeightMm, title: kept.title }, owner, refresh.id), false);
  else if (refresh.kind === 'north' && kept.kind === 'north') await put(work, have, madeTable(context, { op: 'north', options: refresh.options, followView: kept.followView }, owner, refresh.id), false);
  else if (refresh.kind === 'scaleBar' && kept.kind === 'scaleBar') await put(work, have, madeTable(context, { op: 'scaleBar', options: refresh.options, followView: kept.followView }, owner, refresh.id), false);
}

/**
 * A table, legend, north arrow or scale bar is one INSERT of a block of its own (`*U<n>`), with the kept options on the insert: one
 * click selects it, it moves as a whole, and every program shows it the same. One with the same id keeps its insert and gets its block's
 * shapes again; only one the user places again (`place`) goes to that place, so after a refresh a move by hand stays.
 */
async function put(work: Work, have: Awaited<ReturnType<typeof tablesOf>>, made: Made, place: boolean): Promise<void> {
  const values = { [TABLE_ID]: made.id, [TABLE_KEY]: made.key ?? '', [TABLE_OPTIONS_KEY]: tableOptionsToXData(made.kept) };
  const old = have.find(({ id }) => id === made.id)?.members[0];
  work.register();
  if (old !== undefined && old.entity instanceof Insert && old.entity.block !== null) {
    // A block another table uses too (a copied sheet, two sheets from one template) is left to it: this table gets a block of its own,
    // so making it again changes nothing on the other sheet (found 2026-12-15).
    if (sharesBlock(have, old)) {
      const own = ownBlock(work, made.entities);
      if (own === null) {
        work.said.push('tableBlockRefused');
        return;
      }
      old.entity.block = own;
    } else await replaceBlockShapes(work, old.entity.block, made.entities);
    if (place) {
      old.entity.insertPoint = new XYZ(...made.at);
      old.entity.rotation = 0;
    }
    stamp(old.entity, ANNOT_APP, values);
    work.replace([old]);
    return;
  }
  const block = ownBlock(work, made.entities);
  if (block === null) {
    work.said.push('tableBlockRefused');
    return;
  }
  const insert = new Insert();
  insert.block = block;
  insert.insertPoint = new XYZ(...made.at);
  stamp(insert, ANNOT_APP, values);
  work.addEntities([insert]);
}

/** A new anonymous block of these shapes; null when the drawing refuses it. */
function ownBlock(work: Work, entities: Made['entities']): BlockRecord | null {
  const name = freeBlockName(work, new Set(), 'U');
  return newBlock(work, name, entities) ? work.document.blockRecords.get(name) : null;
}

/** Whether another table's INSERT shows the block of `old`. Only tables show a table's block, and `have` holds every table of the drawing. */
function sharesBlock(have: Awaited<ReturnType<typeof tablesOf>>, old: PlacedCopy): boolean {
  const block = old.entity instanceof Insert ? old.entity.block : null;
  if (block === null) return false;
  const self = old.records[0][0];
  return have.some(({ members }) => members.some((member) => member.records[0][0] !== self && member.entity instanceof Insert && member.entity.block?.handle === block.handle));
}

/**
 * The model's labels and tables made again at the drawing's new scale (annotation PRD D1: when the drawing's scale changes, they change
 * with it). `ratio` is the new scale over the old. The labels of `lines` are made from their kept options at the new scale; one the user
 * moved keeps its place and takes the new height. The model's tables of coordinates become `ratio` times as large (they keep no size on
 * paper, only their unit), its legends are made from their size on paper, its north arrows and scale bars at the new scale. What stands on
 * a sheet is sized on the sheet's paper and stays (sheets round). Applied as a command of its own; the scale change joins the two (`oneStep`).
 */
export async function remakeAtScale(
  host: StylesHost,
  request: ModifyRequest,
  context: AnnotateContext,
  lines: readonly { readonly line: BoundaryLine; readonly options: LabelPlanOptions }[],
  ratio: number,
): Promise<void> {
  const work = new Work(host, request, context);
  if (lines.length > 0) await labels(work, { op: 'refresh', lines }, true);
  const onModel = inModelSpace(host);
  const have = await tablesOf(host);
  for (const { id, kept, members } of have) {
    if (kept === null || members[0] === undefined || !onModel(members[0])) continue;
    const owner = request.owner;
    if (kept.kind === 'coordinates') {
      const rows = context.sources?.rows(id);
      // A table whose points are gone keeps no rows to make it from: it stays as it is, as a refresh leaves it.
      if (rows === undefined) continue;
      const options = { ...kept.options, minRowHeight: kept.options.minRowHeight * ratio, ...(kept.options.unit === undefined ? {} : { unit: kept.options.unit * ratio }) };
      await put(work, have, madeTable(context, { op: 'coordinates', rows, options, source: kept.source }, owner, id), false);
    } else if (kept.kind === 'legend') {
      const items = context.sources?.legend;
      if (items === undefined) continue;
      await put(work, have, madeTable(context, { op: 'legend', items, at: kept.at, id: kept.id, textHeightMm: kept.textHeightMm, title: kept.title }, owner, id), false);
    } else if (kept.followView === null) {
      // An arrow or a bar that follows a view stands on a sheet, and follows the view's own scale.
      if (kept.kind === 'north') await put(work, have, madeTable(context, { op: 'north', options: { ...kept.options, scale: context.scale }, followView: null }, owner, id), false);
      else await put(work, have, madeTable(context, { op: 'scaleBar', options: { ...kept.options, scale: context.scale }, followView: null }, owner, id), false);
    }
  }
  await work.finish();
}

/**
 * The command that makes the tables with these ids again, without applying it: a view's arrow and bar after the view changed, joined into
 * the command that changed it (sheets round, so one undo takes both back). `context.sources` says what each view is now.
 */
export async function refreshTables(host: StylesHost, request: ModifyRequest, context: AnnotateContext, ids: readonly string[]): Promise<Command> {
  const work = new Work(host, request, context);
  await tables(work, { op: 'refresh', ids });
  return work.command;
}

// ---- The entry ----

/**
 * Applies one `annotate` op as one command (undo, the live channel and the save get it as any other). Dimensions and leaders are
 * handled in `apply-dimensions.ts`; this takes the labels and the tables.
 */
export async function applyAnnotate(host: StylesHost, request: ModifyRequest, op: AnnotateOp, context: AnnotateContext): Promise<boolean> {
  if (op.kind !== 'label' && op.kind !== 'table') return false;
  const work = new Work(host, request, context);
  if (op.kind === 'label') await labels(work, op.op);
  else await tables(work, op.op);
  await work.finish();
  return true;
}
