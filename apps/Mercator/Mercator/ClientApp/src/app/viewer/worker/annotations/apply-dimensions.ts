import {
  ANNOT_APP,
  buildDimension,
  buildLeader,
  buildMultiLeader,
  defaultDimStyle,
  dimensionData,
  dimStyleFromCad,
  type AnnotEntity,
  type Association,
  type DimensionData,
  type DimStyle,
} from '@mintplayer/mercator-annotate';
import {
  blockCreateCommand,
  Dimension,
  DimensionAligned,
  DimensionAngular2Line,
  DimensionAngular3Pt,
  DimensionArc,
  DimensionDiameter,
  DimensionLinear,
  DimensionOrdinate,
  DimensionRadius,
  eraseCommand,
  type Command,
  newEntitiesCommand,
  numberParts,
  type CadDocument,
  type Entity,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  applyDimensionChange,
  applyTypedMode,
  rebuildAfterChange,
  referencedShapes,
  withMeasurement,
  writeDimension,
  type DimensionOp,
  type LeaderOp,
} from '@mintplayer/mercator-snap';
import { currentBlocks } from '../../styles/block-records';
import { placeBlock } from '../../styles/styles-apply';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { cadEntityOf, stamp } from './annotation-entities';
import { Work, hex, type AnnotateContext } from './apply-annotate';
import { writeAssociation } from './association-link';
import { followPlans, scanDimensions, TYPED_SETTLED, type FoundDimension } from './dimension-scan';
import { shapeLookupOf } from './shape-lookup';

// The dimensions of the drawing as one command each (annotation PRD D4 to D6, D23, D28): a new dimension comes with its block (`*D<n>`)
// and the arrow blocks the drawing lacks, a changed one gets its block again with the look the old block had, and the typed number's
// "meant this way" is a flag in Mercator's xdata. Nothing here moves a shape: following is `follow.ts`.

type ModifyRequest = Extract<ViewRequest, { type: 'modify' }>;

/** What the dimension ops need beyond the labels' and tables': the dimension style of a name. */
export interface DimensionContext extends AnnotateContext {
  /** The DimStyle of a dimension style's name (null: the current style). */
  readonly dimStyle?: (name: string | null) => DimStyle;
  /** Called when a block was built by our rules because its old look could not be read back (D28): the worker says so once per drawing. */
  readonly onLooksDifferent?: () => void;
}

/** The dimension style of the drawing by name, from its table; the drawing's current one for null. */
export function dimStyleOfDocument(document: CadDocument, name: string | null): DimStyle {
  const style = document.dimensionStyles.get(name ?? document.header.currentDimensionStyleName) ?? null;
  return style === null ? defaultDimStyle : dimStyleFromCad(style as unknown as Parameters<typeof dimStyleFromCad>[0]);
}

const CLASSES = {
  linear: DimensionLinear,
  aligned: DimensionAligned,
  angular2: DimensionAngular2Line,
  angular3: DimensionAngular3Pt,
  radius: DimensionRadius,
  diameter: DimensionDiameter,
  ordinate: DimensionOrdinate,
  arc: DimensionArc,
} as const;

/** The CAD entity of a dimension's data, with its block and style: the fields every kind has, and the ones its class has. */
export function dimensionEntity(data: DimensionData, document: CadDocument, styleName: string | null): Dimension {
  const entity: Dimension = new CLASSES[data.kind]();
  writeDimension(entity, data);
  const extras: Record<string, unknown> = {
    rotation: data.rotation,
    extLineRotation: data.extLineRotation,
    dimensionArc: data.dimensionArc,
    leaderLength: data.leaderLength,
    featureLocation: data.featureLocation,
    leaderEndpoint: data.leaderEndpoint,
    center: data.center,
  };
  for (const [key, value] of Object.entries(extras)) {
    if (!(key in entity)) continue;
    const own = (entity as unknown as Record<string, unknown>)[key];
    (entity as unknown as Record<string, unknown>)[key] = Array.isArray(value) && typeof own === 'object' ? new (own as { constructor: new (x: number, y: number, z: number) => unknown }).constructor(value[0], value[1], value[2]) : value;
  }
  entity.attachmentPoint = data.attachment;
  entity.style = document.dimensionStyles.get(styleName ?? document.header.currentDimensionStyleName) ?? null;
  return entity;
}

/** The records of detached shapes as a block takes them: each shape's records, its own first. */
function shapesOf(entities: readonly Entity[]): [string, RecordObject][][] {
  const shapes: [string, RecordObject][][] = [];
  for (const operation of newEntitiesCommand('Block', entities).operations) {
    if (operation.op !== 'put') continue;
    if (typeof operation.record['$k'] === 'number' || shapes.length === 0) shapes.push([[operation.handle, operation.record]]);
    else shapes[shapes.length - 1].push([operation.handle, operation.record]);
  }
  return shapes;
}

/** A new block of these shapes in the drawing, in the command: returns its name. Null when the table refuses the name. */
function newBlock(work: Work, name: string, specs: readonly AnnotEntity[]): boolean {
  const { host } = work;
  const { view } = host;
  const document = work.document;
  const entities: Entity[] = [];
  for (const spec of specs) {
    const entity = cadEntityOf(spec, document);
    if (entity === null) continue;
    entity.handle = view.seed.take();
    numberParts(entity, view.seed);
    entities.push(entity);
  }
  const layer = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0')?.[0];
  const table = view.styles.tables.get(view.styles.blockTable);
  if (layer === undefined || table === undefined) return false;
  // The table refuses a name with `*`, which an anonymous block (`*D1`) has: made under a plain name and named as AutoCAD does after.
  const plain = name.startsWith('*') ? `Anonymous${name.slice(1)}` : name;
  const created = blockCreateCommand(work.request.name, [view.styles.blockTable, table], { name: plain, base: [0, 0], shapes: shapesOf(entities), layer }, () => view.seed.take(), {}, view.styles.appIds);
  if ('refused' in created) return false;
  const made = plain === name ? created : renamedBlock(created, plain, name);
  placeBlock(view, made);
  host.prepare(made);
  work.join(made);
  return true;
}

/** The arrow blocks the drawing lacks, as the builder defines them. */
function ensureBlocks(work: Work, blocks: ReadonlyMap<string, AnnotEntity[]>): void {
  for (const [name, entities] of blocks) if (work.document.blockRecords.get(name) === null) newBlock(work, name, entities);
}

/** The next free name `*D<n>` of an anonymous dimension block. */
function freeBlockName(work: Work, taken: Set<string>): string {
  let n = 1;
  const exists = (name: string): boolean => taken.has(name) || work.document.blockRecords.get(name) !== null;
  while (exists(`*D${n}`)) n++;
  taken.add(`*D${n}`);
  return `*D${n}`;
}

/** The dimension with the text and measurement the builder found. */
const finished = (data: DimensionData, text: DimensionData['textMiddlePoint'], measurement: number): DimensionData => ({ ...data, textMiddlePoint: data.textUserDefined ? data.textMiddlePoint : text, measurement });

async function create(work: Work, context: DimensionContext, items: Extract<DimensionOp, { op: 'create' }>['items']): Promise<void> {
  const taken = new Set<string>();
  const entities: Entity[] = [];
  for (const item of items) {
    const style = context.dimStyle?.(item.style) ?? dimStyleOfDocument(work.document, item.style);
    const data = withMeasurement(dimensionData({ ...item.draft, style }));
    const built = buildDimension(data, context.annot);
    ensureBlocks(work, built.blocks);
    const blockName = freeBlockName(work, taken);
    if (!newBlock(work, blockName, built.entities)) {
      work.said.push('dimensionBlockRefused');
      continue;
    }
    const entity = dimensionEntity(finished(data, built.textMiddlePoint, built.measurement), work.document, item.style);
    entity.block = work.document.blockRecords.get(blockName) ?? null;
    if (item.association !== null) writeAssociation(entity, item.association);
    entities.push(entity);
  }
  work.addEntities(entities);
}

/** Writes a rebuilt dimension: its fields, its block's shapes replaced, the arrow blocks it needs. */
async function rewrite(work: Work, found: FoundDimension, data: DimensionData, built: ReturnType<typeof buildDimension>): Promise<void> {
  const entity = found.copy.entity as Dimension;
  ensureBlocks(work, built.blocks);
  writeDimension(entity, finished(data, built.textMiddlePoint, built.measurement));
  const block = entity.block;
  if (block !== null) {
    const handle = hex(block.handle);
    const current = (await currentBlocks(work.host, [handle])).get(handle);
    if (current !== undefined && current.shapes.length > 0) work.join(eraseCommand(work.request.name, current.shapes));
    const fresh: Entity[] = [];
    for (const spec of built.entities) {
      const shape = cadEntityOf(spec, work.document);
      if (shape === null) continue;
      shape.handle = work.host.view.seed.take();
      shape.owner = block;
      shape.layer = work.document.layers.get('0') ?? null;
      numberParts(shape, work.host.view.seed);
      fresh.push(shape);
    }
    if (fresh.length > 0) {
      const made = newEntitiesCommand(work.request.name, fresh);
      work.host.placeNew(handle, work.document, fresh, made.operations);
      work.join(made);
    }
  }
  work.replace([found.copy]);
}

/** The dimensions this request names, found in the drawing. */
async function selected(host: StylesHost, request: ModifyRequest): Promise<FoundDimension[]> {
  const names = new Set(request.entities.map(({ handle }) => handle));
  return (await scanDimensions(host)).filter(({ handle }) => names.has(handle));
}

async function change(work: Work, context: DimensionContext, op: Extract<DimensionOp, { op: 'change' }>): Promise<void> {
  for (const found of await selected(work.host, work.request)) {
    const before = found.data;
    const after = applyDimensionChange(before, op.change);
    if (after === before) continue;
    const next = withMeasurement(after);
    const result = rebuildAfterChange(before, next, op.change, before.storedBlock, context.annot);
    if (result.looksDifferent) context.onLooksDifferent?.();
    await rewrite(work, found, next, result.result);
  }
}

/** The dimensions' typed numbers, `settle` and `unsettle` as the flag in xdata, `measured` as the text given up. */
async function typed(work: Work, context: DimensionContext, mode: Extract<DimensionOp, { op: 'typed' }>['mode']): Promise<void> {
  const found = await selected(work.host, work.request);
  for (const one of found) {
    const next = applyTypedMode(one.data, mode);
    if (next === one.data) continue;
    work.register();
    stamp(one.copy.entity, ANNOT_APP, { [TYPED_SETTLED]: next.typedSettled === true ? true : null } as never);
    if (mode === 'measured') await rewrite(work, one, withMeasurement(next), buildDimension(withMeasurement(next), context.annot));
    else work.replace([one.copy]);
  }
}

async function associate(work: Work, association: Association | null): Promise<void> {
  for (const found of await selected(work.host, work.request)) {
    work.register();
    writeAssociation(found.copy.entity as Dimension, association);
    work.replace([found.copy]);
  }
}

/** Applies a dimension op as one command. False for the ones that are not here (the dimension styles' table: `styles`). */
export async function applyDimension(host: StylesHost, request: ModifyRequest, op: DimensionOp, context: DimensionContext): Promise<boolean> {
  if (op.op === 'styles') return false;
  const work = new Work(host, request, context);
  if (op.op === 'create') await create(work, context, op.items);
  else if (op.op === 'change') await change(work, context, op);
  else if (op.op === 'dissociate') await associate(work, null);
  else if (op.op === 'associate') await associate(work, op.association);
  else if (op.op === 'typed') await typed(work, context, op.mode);
  else {
    for (const found of await scanDimensions(host)) {
      const result = rebuildAfterChange(found.data, found.data, { kind: 'resetText' }, found.data.storedBlock, context.annot);
      if (result.looksDifferent) context.onLooksDifferent?.();
      await rewrite(work, found, found.data, result.result);
    }
  }
  await work.finish();
  return true;
}


/**
 * The dimensions that follow the changed shapes, moved and built again, as the command to join to the one that changed the shapes
 * (the step where hatches follow their boundary, `withAssociates`): one undo takes back the move and everything that followed.
 * `moved` are the shapes as the command leaves them, by handle (the drawing does not hold them yet). `looksDifferent` says that a
 * block was built by our rules because its old look could not be read back: the worker then says so once per drawing (D28).
 *
 * The cost of a move of N shapes: one pass over the cells' lines for the dimensions (a line is parsed only when it names a
 * dimension class), the shapes given in `moved` need no search, and only the dimensions that follow one of them are built again.
 * So N = 1,000 is one scan, not 1,000, and as many rebuilds as there are dimensions on those shapes.
 */
export async function followedBy(host: StylesHost, request: ModifyRequest, changed: ReadonlySet<string>, context: DimensionContext, moved: ReadonlyMap<string, Entity> = new Map(), cells?: ReadonlySet<number>): Promise<{ command: Command; looksDifferent: boolean }> {
  const work = new Work(host, request, context);
  const found = (await scanDimensions(host, cells)).filter(({ association }) => association !== null && referencedShapes(association).some((id) => changed.has(id)));
  if (found.length === 0) return { command: work.command, looksDifferent: false };
  const ids = found.flatMap(({ association }) => referencedShapes(association as Association));
  const lookup = await shapeLookupOf(host, ids, moved);
  let looksDifferent = false;
  for (const plan of followPlans(found, changed, lookup, context.annot)) {
    const one = found.find(({ handle }) => handle === plan.handle);
    if (one === undefined) continue;
    work.register();
    if (plan.dissociate) {
      writeAssociation(one.copy.entity as Dimension, null);
      work.replace([one.copy]);
      continue;
    }
    writeAssociation(one.copy.entity as Dimension, plan.association);
    await rewrite(work, one, plan.dimension, plan.block);
    looksDifferent ||= plan.looksDifferent;
  }
  return { command: work.command, looksDifferent };
}

/** The command with the block named `plain` named `name` instead: in its record and in the block table's index of names. */
function renamedBlock(command: Command, plain: string, name: string): Command {
  const operations = command.operations.map((operation) => {
    if (operation.op !== 'put') return operation;
    const { record } = operation;
    if (record.$t === 'BlockRecord' && record['name'] === plain) return { ...operation, record: { ...record, name } };
    const byName = record['byName'] as { $m?: [string, number][] } | undefined;
    if (byName?.$m !== undefined) return { ...operation, record: { ...record, byName: { $m: byName.$m.map(([key, at]) => [key === plain.toUpperCase() ? name.toUpperCase() : key, at] as [string, number]) } } };
    return operation;
  });
  return { ...command, operations };
}

/**
 * A leader (LEADER, MLEADER) as the drawing's own shapes: its line, arrow and text, with the arrow blocks it needs, tied together by
 * one `leaderId` in Mercator's xdata. The other ops (text, arrows, style) are not here yet and return false.
 */
export async function applyLeader(host: StylesHost, request: ModifyRequest, op: LeaderOp, context: DimensionContext): Promise<boolean> {
  if (op.op !== 'create' && op.op !== 'createMulti') return false;
  const work = new Work(host, request, context);
  const built = op.op === 'create' ? buildLeader(op.input, context.annot) : buildMultiLeader(op.input, context.annot);
  ensureBlocks(work, built.blocks);
  const id = `leader:${host.view.seed.take().toString(16).toUpperCase()}`;
  work.add(built.entities, () => ({ leaderId: id }));
  await work.finish();
  return true;
}
