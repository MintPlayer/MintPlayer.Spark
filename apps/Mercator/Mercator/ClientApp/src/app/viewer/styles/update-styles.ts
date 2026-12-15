import {
  blockCreateCommand,
  blockDeleteCommand,
  blockReplaceCommand,
  Hatch,
  Insert,
  lineTypeReplaceCommand,
  ownersOf,
  recordKeyValues,
  referenceKey,
  replaceCommand,
  STYLE_APP,
  type CadDocument,
  type Command,
  type CurrentBlock,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import {
  copyOfPlane,
  drawingPattern,
  drawingPatternsCommand,
  lineTypePlan,
  redrawPlane,
  sameLook,
  shapeBlockName,
  styleItems,
  styleUnits,
  type StyleSize,
  symbolPlan,
  type DrawingPattern,
  type StyleCopy,
  type StyleItem,
  type StyleItemKind,
} from '@mintplayer/mercator-snap';
import { currentBlocks, placeShapes } from './block-records';
import { placedCopies } from './placed-copies';
import { modelPrintScaleOf, planePrintScale, printScaleOfOwner } from './print-scale';
import { blockBase, keptPatterns, placeBlock, shapeSpec, symbolSpec, type BlockBase } from './styles-apply';
import { emptyCommand, HEAD_PLACE, hexOf, joined, rootCommand, type StylesHost } from './styles-host';
import type { LibraryUse } from './style-uses';

// Update from library (docs/mercator_library_update_PRD.md D1, D2, D6, D7, D19): the symbols, line styles and patterns the user
// ticked get the shapes their library has now. A definition is replaced in place: its handle, its name and its owner stay, so
// what uses it keeps working and looks different at once. One command, so one undo takes all of it back. It never runs by itself.

/** One copy to update: its name in the drawing, and the item it becomes. */
export interface StyleUpdateOf {
  readonly copy: string;
  readonly kind: StyleItemKind;
  /** The style drawing's id, and the item's layer in it. */
  readonly drawing: string;
  readonly layer: string;
}

interface Planned {
  readonly copy: string;
  readonly item: StyleItem;
  readonly use: LibraryUse;
}

const plannedOf = (updates: readonly StyleUpdateOf[], library: readonly LibraryUse[]): Planned[] =>
  updates.flatMap(({ copy, kind, drawing, layer }): Planned[] => {
    const use = library.find((own) => own.drawing.id === drawing);
    const item = use === undefined ? undefined : styleItems(use.drawing).find((own) => own.layer === layer);
    return use === undefined || item === undefined || item.kind !== kind || item.invalid !== null ? [] : [{ copy, item, use }];
  });

/** The block a linetype draws its extra shapes from, by the name on its record. */
const shapeOf = (document: CadDocument, record: RecordObject, appIds: ReadonlyMap<string, string>): string | null => {
  const name = recordKeyValues(record, STYLE_APP, appIds).get('shape');
  const block = typeof name === 'string' ? document.blockRecords.get(name) : null;
  return block === null ? null : hexOf(block.handle);
};

/** The command as it grows: what each copy needs goes into the tables as the one before it left them. */
class Updating {
  command: Command;
  updated = 0;
  /** The blocks whose item went from real size to print size or back, with the two sizes: each INSERT's scale takes the factor of its own space (D6; print spaces round). */
  readonly rescaled = new Map<string, { readonly before: StyleSize; readonly now: StyleSize }>();
  private readonly document: CadDocument;
  private blockTable: [string, RecordObject];

  constructor(
    private readonly host: StylesHost,
    private readonly name: string,
    private readonly base: BlockBase,
    private readonly blocks: ReadonlyMap<string, CurrentBlock>,
    table: RecordObject,
  ) {
    this.command = emptyCommand(name);
    this.document = host.view.builder.entities([]).document;
    this.blockTable = [host.view.styles.blockTable, table];
  }

  add(command: Command): void {
    this.command = joined(this.command, command);
  }

  symbol({ copy, item, use }: Planned): void {
    const { view } = this.host;
    const block = this.document.blockRecords.get(copy);
    const current = block === null ? undefined : this.blocks.get(hexOf(block.handle));
    if (current === undefined) return;
    const plan = symbolPlan(item, use.drawing, copy);
    const spec = symbolSpec(plan, item.shapes.map((shape) => use.records[shape.handle]), this.base, view.styles.appIds);
    this.replaceBlock(current, spec, plan.data);
    const sizeBefore = recordKeyValues(current.record[1], STYLE_APP, view.styles.appIds).get('size') === 'print' ? 'print' : 'world';
    if (item.size !== sizeBefore) this.rescaled.set(current.record[0], { before: sizeBefore, now: item.size });
    this.updated++;
  }

  lineStyle({ copy, item, use }: Planned): void {
    const { view } = this.host;
    const lineType = this.document.lineTypes.get(copy);
    const handle = lineType === null ? '' : hexOf(lineType.handle);
    const record = view.styleRecords.get(handle);
    if (record === undefined) return;
    const { appIds } = view.styles;
    const scale = modelPrintScaleOf(view);
    const plan = lineTypePlan(item, use.drawing, scale, copy);
    const shape = shapeOf(this.document, record, appIds);
    const old = shape === null ? undefined : this.blocks.get(shape);
    let shapeName: string | null = null;
    if (plan.shape !== null) {
      const spec = shapeSpec(plan.shape, styleUnits(item.size, scale), this.base);
      if (old === undefined) {
        shapeName = this.freeBlockName(plan.shape.name);
        this.makeBlock({ ...spec, name: shapeName }, plan.shape.data);
      } else {
        shapeName = String(old.record[1]['name']);
        this.replaceBlock(old, spec, plan.shape.data);
      }
    }
    view.saves.loaded(handle, HEAD_PLACE);
    const { shape: _, ...data } = plan.data;
    const elements = plan.elements.map((length) => ({ kind: 'dash' as const, length }));
    this.add(lineTypeReplaceCommand(this.name, [handle, record], elements, shapeName === null ? data : { ...data, shape: shapeName }, appIds));
    // The line is all there is of it now.
    if (plan.shape === null && old !== undefined) this.removeBlock(old);
    this.updated++;
  }

  private replaceBlock(current: CurrentBlock, spec: ReturnType<typeof symbolSpec>, data: Parameters<typeof blockReplaceCommand>[4]): void {
    const { view } = this.host;
    const made = blockReplaceCommand(this.name, current, spec, () => view.seed.take(), data, view.styles.appIds);
    // After the block's record and its BLOCK.
    placeShapes(view, current.record[0], made.operations.slice(2));
    this.add(made);
  }

  private makeBlock(spec: ReturnType<typeof symbolSpec>, data: Parameters<typeof blockCreateCommand>[4]): void {
    const { view } = this.host;
    const made = blockCreateCommand(this.name, this.blockTable, spec, () => view.seed.take(), data, view.styles.appIds);
    if ('refused' in made) throw new Error(`A block can't be called ${spec.name}: ${made.refused}.`);
    placeBlock(view, made);
    this.add(made);
    this.tableOf(made);
  }

  private removeBlock(current: CurrentBlock): void {
    this.host.view.saves.loaded(this.blockTable[0], HEAD_PLACE);
    const gone = blockDeleteCommand(this.name, this.blockTable, current);
    this.add(gone);
    this.tableOf(gone);
  }

  /** The block table as a command leaves it, for the next one. */
  private tableOf({ operations }: Command): void {
    for (const operation of operations) if (operation.op === 'put' && operation.handle === this.blockTable[0]) this.blockTable = [operation.handle, operation.record];
  }

  private freeBlockName(wanted: string): string {
    let name = wanted;
    for (let n = 2; this.document.blockRecords.get(name) !== null; n++) name = `${wanted}_${n}`;
    return name;
  }
}

/** The INSERTs of symbols that changed their size keep the size they were placed at: only their scale follows (D6). */
async function rescaledInserts(host: StylesHost, name: string, sizes: ReadonlyMap<string, { readonly before: StyleSize; readonly now: StyleSize }>): Promise<Command> {
  if (sizes.size === 0) return emptyCommand(name);
  const factors = new Map([...sizes.keys()].map((handle) => [handle, 1]));
  const factorOf = (record: RecordObject): number | undefined => (record.$t === 'Insert' ? factors.get(referenceKey(record['block']) ?? '') : undefined);
  const placed = await placedCopies(host, [...factors.keys()].map((handle) => `"${handle}"`), (record) => factorOf(record) !== undefined);
  const printScales = new Map<string, number>();
  for (const { records, entity } of placed) {
    if (!(entity instanceof Insert) || factorOf(records[0][1]) === undefined) continue;
    // Each copy takes the print scale of the space it stands in: a symbol on a sheet is sized on that sheet's paper, not the model's.
    const size = sizes.get(referenceKey(records[0][1]['block']) ?? '')!;
    const owner = referenceKey(records[0][1]['owner']) ?? '';
    if (!printScales.has(owner)) printScales.set(owner, await printScaleOfOwner(host, owner));
    const factor = styleUnits(size.now, printScales.get(owner)!) / styleUnits(size.before, printScales.get(owner)!);
    entity.xScale *= factor;
    entity.yScale *= factor;
    entity.zScale *= factor;
  }
  return placed.length === 0 ? emptyCommand(name) : replaceCommand(name, placed);
}

const PLANE = '"Hatch"';

const patternNameOf = (record: RecordObject): string | null => {
  const pattern = record.$t === 'Hatch' ? record['pattern'] : null;
  const name = pattern !== null && typeof pattern === 'object' && !Array.isArray(pattern) ? pattern['name'] : undefined;
  return typeof name === 'string' ? name : null;
};

/** The patterns, and every plane that names one: each keeps its own scale and angle (D19). */
async function updatedPatterns(host: StylesHost, name: string, planned: readonly Planned[]): Promise<Command> {
  const { view } = host;
  if (planned.length === 0) return emptyCommand(name);
  const kept = keptPatterns(view);
  const made = new Map(planned.map(({ copy, item, use }) => [copy, drawingPattern(item, use.drawing, copy)]));
  const before = new Map(kept.map((pattern): [string, DrawingPattern] => [pattern.name, pattern]));
  const planes = await placedCopies(host, [PLANE], (record) => made.has(patternNameOf(record) ?? ''));
  for (const { entity } of planes) {
    const pattern = entity instanceof Hatch ? made.get(entity.pattern.name) : undefined;
    if (entity instanceof Hatch && pattern !== undefined) redrawPlane(entity, pattern, before.get(pattern.name) ?? null, planePrintScale(entity, modelPrintScaleOf(view)));
  }
  const patterns = [...kept.map((pattern) => made.get(pattern.name) ?? pattern), ...[...made.values()].filter((pattern) => !before.has(pattern.name))];
  const record = rootCommand(view, name, (records, root, handle) => drawingPatternsCommand(name, records, root, handle, patterns));
  return planes.length === 0 ? record : joined(record, replaceCommand(name, planes));
}

/** Gives the copies the user ticked the shapes of their items, and answers how many it updated. */
export async function updateStyles(host: StylesHost, request: { name: string; updates: readonly StyleUpdateOf[]; library: readonly LibraryUse[] }): Promise<void> {
  const started = performance.now();
  const { view } = host;
  const { name } = request;
  const planned = plannedOf(request.updates, request.library);
  const of = (kind: StyleItemKind): Planned[] => planned.filter(({ item }) => item.kind === kind);
  const base = blockBase(view);
  const table = view.styles.tables.get(view.styles.blockTable);
  if (base === null || table === undefined) {
    host.post({ type: 'stylesUpdated', updated: 0 });
    return;
  }

  const { document } = view.builder.entities([]);
  const blocks = of('symbol').flatMap(({ copy }) => {
    const block = document.blockRecords.get(copy);
    return block === null ? [] : [hexOf(block.handle)];
  });
  const shapes = of('lineStyle').flatMap(({ copy }) => {
    const lineType = document.lineTypes.get(copy);
    const record = lineType === null ? undefined : view.styleRecords.get(hexOf(lineType.handle));
    return record === undefined ? [] : (shapeOf(document, record, view.styles.appIds) ?? []);
  });
  const updating = new Updating(host, name, base, await currentBlocks(host, new Set([...blocks, ...shapes])), table);
  for (const one of of('symbol')) updating.symbol(one);
  for (const one of of('lineStyle')) updating.lineStyle(one);
  updating.add(await rescaledInserts(host, name, updating.rescaled));
  updating.add(await updatedPatterns(host, name, of('pattern')));
  const updated = updating.updated + of('pattern').length;
  if (updating.command.operations.length > 0) {
    const command = host.recorded(updating.command);
    await host.applyEdit(command.operations, ownersOf(command), started);
  }
  host.post({ type: 'stylesUpdated', updated });
}

/**
 * The patterns of planes that say nothing of a library: drawn before the drawing kept its patterns, or another program's. The page
 * looks for their names in the user's libraries (D19). One per name and look.
 */
export async function planeCopies(host: StylesHost, request: { seq: number }): Promise<void> {
  const kept = new Set(keptPatterns(host.view).map(({ name }) => name));
  // A copy's name has the library's and the item's, with a $ between them: a pattern of AutoCAD's or Pythagoras' own has none.
  const planes = await placedCopies(host, [PLANE], (record) => {
    const name = patternNameOf(record);
    return name !== null && name.includes('$') && !kept.has(name);
  });
  const copies: StyleCopy[] = [];
  for (const { entity } of planes) {
    if (!(entity instanceof Hatch)) continue;
    const copy = copyOfPlane(entity);
    if (!copies.some((other) => other.name === copy.name && sameLook(other.shown[0].look, copy.shown[0].look))) copies.push(copy);
  }
  host.post({ type: 'planeCopies', seq: request.seq, copies });
}
