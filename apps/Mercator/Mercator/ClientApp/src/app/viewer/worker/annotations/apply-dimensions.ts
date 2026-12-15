import {
  ANNOT_APP,
  buildDimension,
  defaultDimStyle,
  dimensionData,
  dimStyleFromCad,
  type AnnotEntity,
  type Association,
  type DimensionData,
  type DimStyle,
  overridesFromCad,
} from '@mintplayer/mercator-annotate';
import {
  blockCreateCommand,
  Dimension,
  dimensionAssociationOf,
  dimensionOverridesOf,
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
  dimensionFactorOnSheet,
  sheetDimOverrides,
  sheetDimStyle,
  viewHolding,
  applyDimensionChange,
  applyTypedMode,
  isStyleChange,
  rebuildAfterChange,
  referencedShapes,
  withMeasurement,
  writeDimension,
  type DimensionOp,
} from '@mintplayer/mercator-snap';
import { currentBlocks } from '../../styles/block-records';
import type { StylesHost } from '../../styles/styles-host';
import type { ViewRequest } from '../../view.protocol';
import { cadEntityOf, stamp } from './annotation-entities';
import { ensureBlocks, freeBlockName, newBlock, replaceBlockShapes } from './anonymous-blocks';
import { Work, hex, type AnnotateContext } from './apply-annotate';
import { associationOfRecord, linkedShapes, movePoints, trustSegments } from './association-link';
import { applyDimStyles, restyle, writeOverrides } from './dim-style-ops';
import type { SheetContext } from './sheet-context';
import { linkNew, outcomeOf, reactorsOf, relink } from './dimension-links';
import { ShapeReactors } from './shape-reactors';
import { followPlans, scanDimensions, TYPED_SETTLED, type FollowIndex, type FoundDimension } from './dimension-scan';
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
  /** What each cell follows (D6), kept up with the cells and the commands: it narrows the scan of a follow to the cells that need it. */
  readonly followIndex?: FollowIndex;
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

/**
 * The style a dimension on a sheet is drawn with: paper sizes in the sheet's units, and DIMLFAC so that the number is the real length. Its
 * points inside one view: the distance in the drawing (the view's scale, whatever its turn and its place); on the bare paper: millimetres.
 */
function onSheet(style: DimStyle, context: DimensionContext, sheet: SheetContext, draft: Extract<DimensionOp, { op: 'create' }>['items'][number]['draft']): DimStyle {
  const points = (draft.kind === 'linear' || draft.kind === 'aligned' ? [draft.firstPoint, draft.secondPoint] : [draft.definitionPoint]).map((p): [number, number] => [p[0], p[1]]);
  const view = viewHolding(sheet.views, points);
  return sheetDimStyle(style, context.unitsPerMetre, sheet.mmPerUnit, dimensionFactorOnSheet(style.dimlfac, sheet.mmPerUnit, view), context.scale);
}

async function create(work: Work, context: DimensionContext, items: Extract<DimensionOp, { op: 'create' }>['items']): Promise<void> {
  const taken = new Set<string>();
  const entities: Entity[] = [];
  const reactors = reactorsOf(work);
  for (const item of items) {
    const drawn = context.dimStyle?.(item.style) ?? dimStyleOfDocument(work.document, item.style);
    // On a sheet the sizes are paper sizes and the number is the real length (sheets round): the dimension keeps the changed variables as its
    // own overrides, so every later rebuild, and AutoCAD, read the same.
    const sheet = context.sheets.get(work.request.owner);
    const style = sheet === undefined ? drawn : onSheet(drawn, context, sheet, item.draft);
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
    if (style !== drawn) writeOverrides(work, entity, { ...sheetDimOverrides(drawn, style), dimlfac: style.dimlfac });
    if (item.association !== null) await linkNew(work, reactors, entity, item.association);
    entities.push(entity);
  }
  // The shapes' reactors go in only when the dimensions did (no Edit layer: nothing was added).
  if (work.addEntities(entities).length > 0) work.join(reactors.command(work.request.name));
}

/**
 * The dimensions of a sheet whose number comes from a view show the real length again after the view changed (sheets round, round 2): the
 * factor DIMLFAC they keep as their own override follows the view that holds their points now (its scale; none: millimetres of paper). Only
 * dimensions that have their own DIMLFAC (made on the sheet) are touched. `context.sheets` says what the views are now. Returns the command,
 * to join into the one that changed the view, so one undo takes back both.
 */
export async function refreshDimensionsOnSheet(host: StylesHost, request: ModifyRequest, context: DimensionContext): Promise<Command> {
  const work = new Work(host, request, context);
  const sheet = context.sheets.get(request.owner);
  if (sheet === undefined) return work.command;
  const edited = new Set(host.view.builder.placesOf(request.owner, null).map(({ handle }) => handle));
  for (const found of await scanDimensions(host)) {
    // On this sheet: saved in one of its cells, or put there in this session.
    const cell = host.view.saves.cellOf(found.handle);
    if (!(typeof cell === 'string' ? cell.split(':')[0] === request.owner : edited.has(found.handle))) continue;
    const entity = found.copy.entity as Dimension;
    const own = overridesFromCad(dimensionOverridesOf(entity, work.document)).dimlfac;
    if (own === undefined) continue;
    const base = dimStyleOfDocument(work.document, entity.style?.name ?? null).dimlfac;
    const data = found.data;
    const points = (data.kind === 'linear' || data.kind === 'aligned' ? [data.firstPoint, data.secondPoint] : [data.definitionPoint]).map((p): [number, number] => [p[0], p[1]]);
    const wanted = dimensionFactorOnSheet(base, sheet.mmPerUnit, viewHolding(sheet.views, points));
    if (Math.abs(wanted - own) <= 1e-12 * Math.max(1, Math.abs(wanted))) continue;
    await restyle(work, context, found, { kind: 'overrides', overrides: { dimlfac: wanted } });
  }
  return work.command;
}

/** Writes a rebuilt dimension: its fields, its block's shapes replaced, the arrow blocks it needs. */
export async function rewrite(work: Work, found: FoundDimension, data: DimensionData, built: ReturnType<typeof buildDimension>): Promise<void> {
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
    if (isStyleChange(op.change)) {
      await restyle(work, context, found, op.change);
      continue;
    }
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
  const reactors = reactorsOf(work);
  for (const found of await selected(work.host, work.request)) {
    work.register();
    await relink(work, reactors, found, association);
    work.replace([found.copy]);
  }
  work.join(reactors.command(work.request.name));
}

/** Applies a dimension op as one command. False for the ones that are not here (the dimension styles' table: `styles`). */
export async function applyDimension(host: StylesHost, request: ModifyRequest, op: DimensionOp, context: DimensionContext): Promise<boolean> {
  if (op.op === 'styles') return applyDimStyles(host, request, op.ops, context);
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
export async function followedBy(
  host: StylesHost,
  request: ModifyRequest,
  changed: ReadonlySet<string>,
  context: DimensionContext,
  moved: ReadonlyMap<string, Entity> = new Map(),
  cells?: ReadonlySet<number>,
  removed: ReadonlySet<string> = new Set(),
  /** Dimensions the same command moved itself (a dimension moved with its shapes): they are not planned again from the old records. */
  own: ReadonlySet<string> = new Set(),
  /** The command that moves or removes the shapes: a moved shape's reactors are edited on top of its record there. */
  main?: Command,
): Promise<{ command: Command; looksDifferent: boolean }> {
  const work = new Work(host, request, context);
  // A changed shape with no entity in `moved` is one the command removes: the dimension stays and its link goes (as AutoCAD).
  const gone = new Set([...removed, ...[...changed].filter((id) => !moved.has(id))]);
  const only = cells ?? context.followIndex?.cellsToScan(changed, host.view.cells.length);
  const found = (await scanDimensions(host, only)).filter(({ handle, association }) => !own.has(handle) && association !== null && referencedShapes(association).some((id) => changed.has(id)));
  if (found.length === 0) return { command: work.command, looksDifferent: false };
  const ids = found.flatMap(({ association }) => referencedShapes(association as Association)).filter((id) => !gone.has(id));
  const lookup = await shapeLookupOf(host, ids, moved);
  // The segment of a polyline is found by the point: the marker in a file cannot be trusted.
  const trusted = found.map((one) => ({ ...one, association: trustSegments(one.association as Association, lookup) }));
  // The shapes the command changes or removes keep their own records: their reactors are not touched here.
  const reactors = reactorsOf(work, changed, outcomeOf(main));
  let looksDifferent = false;
  for (const plan of followPlans(trusted, changed, lookup, context.annot)) {
    const one = trusted.find(({ handle }) => handle === plan.handle);
    if (one === undefined) continue;
    const entity = one.copy.entity as Dimension;
    work.register();
    if (plan.dissociate) {
      await relink(work, reactors, one, null);
      work.replace([one.copy]);
      continue;
    }
    const before = linkedShapes(entity);
    movePoints(entity, plan.association);
    const after = new Set(linkedShapes(entity));
    const assoc = dimensionAssociationOf(entity);
    if (assoc !== null) for (const shape of before) if (!after.has(shape)) await reactors.remove(shape, hex(assoc.handle));
    await rewrite(work, one, plan.dimension, plan.block);
    looksDifferent ||= plan.looksDifferent;
  }
  work.join(reactors.command(request.name));
  return { command: work.command, looksDifferent };
}

/**
 * The reactors of the shapes a command's removed dimensions followed: a shape that stays no longer tells a dimension that is gone (D6).
 * Read from the command itself (a removed DIMASSOC record and what its inverse puts back), so no cell is read for the dimensions; the
 * shapes the command removes too are left. The result is the command to join to the erase.
 */
export async function releaseShapes(host: StylesHost, request: ModifyRequest, command: Command): Promise<Command> {
  const removedHandles = new Set(command.operations.flatMap((operation) => (operation.op === 'remove' ? [operation.handle] : [])));
  const reactors = new ShapeReactors(host, removedHandles, new Map([...removedHandles].map((handle): [string, null] => [handle, null])));
  for (const operation of command.inverses) {
    if (operation.op !== 'put' || operation.record.$t !== 'DimAssoc' || !removedHandles.has(operation.handle)) continue;
    const association = associationOfRecord(operation.record);
    for (const shape of association === null ? [] : referencedShapes(association)) await reactors.remove(shape, operation.handle);
  }
  return reactors.command(request.name);
}
