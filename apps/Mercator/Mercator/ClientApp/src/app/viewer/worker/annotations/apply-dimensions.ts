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
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { cadEntityOf, stamp } from './annotation-entities';
import { ensureBlocks, freeBlockName, newBlock, replaceBlockShapes } from './anonymous-blocks';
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
  if (entity.block !== null) await replaceBlockShapes(work, entity.block, built.entities);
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
