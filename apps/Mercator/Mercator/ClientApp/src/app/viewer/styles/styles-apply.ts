import {
  appIdCommand,
  blockCreateCommand,
  draftEntity,
  lineTypeCreateCommand,
  PartEncoder,
  STYLE_APP,
  transformDraft,
  withRecordKeyValues,
  type BlockSpec,
  type Command,
  type Draft,
  type LinType,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { BUILT_IN_LINETYPES, builtInElements } from '@mintplayer/mercator-render';
import {
  applyItems,
  drawingPattern,
  drawingPatterns,
  drawingPatternsCommand,
  itemIdOf,
  patternPlanLines,
  planePatternOf,
  planOfDrawingPattern,
  styleItems,
  styleTargets,
  styleUnits,
  type BlockPlan,
  type DrawingPattern,
  type PatternPlan,
  type PropertyTables,
} from '@mintplayer/mercator-snap';
import { placeShapes } from './block-records';
import { emptyCommand, HEAD_PLACE, hexOf, joined, rootCommand, rootRecords, type StylesHost } from './styles-host';
import type { LibraryUse, StyleUses } from './style-uses';

// Copy on use (styles PRD D21, D24, D25): what a command needs of the built-in linetypes and the library's items is
// added to the drawing in the SAME command as the change that needs it, so one undo takes both back. The records come
// from the cad library's builders (`blockCreateCommand`, `lineTypeCreateCommand`); this file chooses their inputs.

/** What was added: the command (empty when nothing was lacking), the name each item key has in the drawing, the patterns. */
export interface Applied {
  readonly command: Command;
  /** Each item and each built-in linetype as it was asked for (`LibraryUse.items`), to the name it has in the drawing. */
  readonly names: ReadonlyMap<string, string>;
  /** The pattern items asked for, under their names in the drawing: their lines live inside a HATCH, so the Plane tab writes them (D36). */
  readonly patterns: readonly PatternPlan[];
}

/** The patterns of the user's libraries the drawing keeps (library update PRD D19). */
export const keptPatterns = (view: StylesHost['view']): DrawingPattern[] => drawingPatterns(rootRecords(view), view.rootHandle);

/**
 * The patterns a plane can take that aren't built in (`PropertyTables.pattern`): those the command at hand `adds`, and those the
 * drawing keeps, so a plane's scale and angle can be changed without its library.
 */
export function patternsFor(view: StylesHost['view'], adds: readonly PatternPlan[]): NonNullable<PropertyTables['pattern']> {
  const kept = keptPatterns(view);
  return (name, printScale, scale, angle) => {
    const plan = adds.find((one) => one.name === name);
    if (plan !== undefined) return { lines: patternPlanLines(plan, scale, angle), size: plan.size, display: plan.display };
    const pattern = kept.find((one) => one.name === name);
    return pattern === undefined ? null : planePatternOf(pattern, printScale, scale, angle);
  };
}

/** What every block made here lies on: the layer 0, and the linetype ByBlock its shapes take. Null for a drawing without a layer 0. */
export interface BlockBase {
  readonly layer: string;
  readonly byBlock: string | null;
}

export function blockBase(view: StylesHost['view']): BlockBase | null {
  const layer = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0');
  const byBlock = [...view.styleRecords].find(([, record]) => record.$t === 'LineType' && String(record['name']).toUpperCase() === 'BYBLOCK');
  return layer === undefined ? null : { layer: layer[0], byBlock: byBlock?.[0] ?? null };
}

/** Handles the shapes of a block spec carry until the command gives them their own: far above any a drawing has. */
export const TEMP_HANDLE = 0xf0000000;

/** A draft as the records a block's shape is made of. */
function draftRecords(draft: Draft, place: number): [string, RecordObject][] {
  const entity = draftEntity(draft);
  entity.handle = TEMP_HANDLE + place;
  return new PartEncoder().entity(entity, 0);
}

/**
 * A style drawing's shape as it goes into a block: its records without what means nothing in another drawing (its layer,
 * linetype, material, text style and extension dictionary are handles of the style drawing; its xdata names its application
 * id by handle). The block takes the layer 0, and a ByLayer linetype becomes ByBlock.
 */
function cleaned(records: readonly (readonly [string, RecordObject])[]): [string, RecordObject][] {
  return records.map(([handle, record], index): [string, RecordObject] => {
    if (index > 0) return [handle, record];
    const copy: RecordObject = { ...record };
    for (const member of ['layer', 'lineType', 'material', 'xDictionary', 'extendedData']) delete copy[member];
    // A text's is a handle; a hatch's `style` is a number, and its own.
    if (typeof copy['style'] === 'object') delete copy['style'];
    return [handle, copy];
  });
}

/** The BLOCK a symbol plan becomes: the shapes of the style drawing (its records where it has them), then its snap points. */
export function symbolSpec(plan: BlockPlan, shapeRecords: readonly (readonly (readonly [string, RecordObject])[])[], { layer, byBlock }: BlockBase, appIds: ReadonlyMap<string, string>): BlockSpec {
  const shapes: [string, RecordObject][][] = [];
  plan.shapes.forEach((shape, i) => shapes.push(shapeRecords[i] === undefined ? draftRecords(shape.draft, i) : cleaned(shapeRecords[i])));
  plan.snapPoints.forEach((at, i) => {
    const records = draftRecords({ kind: 'point', at }, plan.shapes.length + i);
    records[0] = [records[0][0], withRecordKeyValues(records[0][1], STYLE_APP, { role: 'snap' }, appIds)];
    shapes.push(records);
  });
  return { name: plan.name, base: plan.base, shapes, layer, byBlock: { lineType: byBlock } };
}

/** The line style's one period of off-line geometry, written at the drawing's scale (the renderer draws the block as it is). */
export function shapeSpec(plan: BlockPlan, k: number, { layer, byBlock }: BlockBase): BlockSpec {
  const shapes = plan.shapes.map((shape, i) => draftRecords(transformDraft(shape.draft, [k, 0, 0, k, 0, 0]), i));
  return { name: plan.name, base: [0, 0], shapes, layer, byBlock: { lineType: byBlock } };
}

/** The command that registers MERCATOR_STYLE in the APPID table, with the handle it took; null when the drawing has it. */
export const styleAppIdCommand = (host: StylesHost, name: string): { command: Command; handle: string } | null => appIdAdd(host, name, STYLE_APP);

/**
 * The command that registers an application id in the APPID table, with the handle it took; null when the drawing has it.
 * Both file formats drop the xdata of an application id the table lacks, so a command that writes some registers it too.
 */
export function appIdAdd(host: StylesHost, name: string, app: string): { command: Command; handle: string } | null {
  const view = host.view;
  if ([...view.styles.appIds.values()].includes(app)) return null;
  const table = view.linkRecords.get(view.appIdsHandle);
  if (table === undefined) return null;
  const handle = view.seed.take();
  const command = appIdCommand(name, [view.appIdsHandle, table], handle, app);
  if (command === null) return null;
  view.saves.loaded(view.appIdsHandle, HEAD_PLACE);
  view.saves.placed(hexOf(handle), HEAD_PLACE);
  return { command, handle: hexOf(handle) };
}

/** Where the records of a new block (`blockCreateCommand`) are saved. */
export function placeBlock(view: StylesHost['view'], made: Command): void {
  view.saves.loaded(view.styles.blockTable, HEAD_PLACE);
  // The block record, its BLOCK and ENDBLK are the head's; the shapes' records are saved in a cell of the block's own.
  const [, record, begin, end, ...shapes] = made.operations;
  for (const operation of [record, begin, end]) if (operation !== undefined) view.saves.placed(operation.handle as string, HEAD_PLACE);
  placeShapes(view, record.handle as string, shapes);
}

/**
 * Adds what `uses` names and the drawing lacks, as one command. `scale` is the model's print scale (`modelPrintScaleOf`: its drawing units
 * in one metre of paper); a print-size line style and built-in linetype are written in drawing units at it, with `printScale` (D4, D29).
 */
export function applyStyleUses(host: StylesHost, name: string, uses: StyleUses, scale: number): Applied {
  const view = host.view;
  const { document } = view.builder.entities([]);
  let command = emptyCommand(name);
  const names = new Map<string, string>();
  const patterns: PatternPlan[] = [];
  const appIds = new Map(view.styles.appIds);
  const base = blockBase(view);
  if (base === null) return { command, names, patterns };

  // The tables as they stand while this command grows: each builder returns the table's new record first.
  let lineTypes: [string, RecordObject] | undefined = view.styleRecords.get(view.lineTypesHandle) === undefined ? undefined : [view.lineTypesHandle, view.styleRecords.get(view.lineTypesHandle)!];
  let blocks: [string, RecordObject] | undefined = view.styles.tables.get(view.styles.blockTable) === undefined ? undefined : [view.styles.blockTable, view.styles.tables.get(view.styles.blockTable)!];
  if (lineTypes === undefined || blocks === undefined) return { command, names, patterns };

  const registered = styleAppIdCommand(host, name);
  if (registered !== null) {
    appIds.set(registered.handle, STYLE_APP);
    command = joined(command, registered.command);
  }

  const take = (): number => view.seed.take();
  const upper = new Set([...document.lineTypes.entries(), ...document.blockRecords.entries()].map((o) => o.name.toUpperCase()));

  const addLineType = (spec: LinType, source: Readonly<Record<string, string | number | boolean>>): void => {
    const handle = take();
    const made = lineTypeCreateCommand(name, lineTypes!, spec, handle, new Map(), source, appIds);
    if ('refused' in made) return;
    const table = made.operations[0];
    if (table.op === 'put') lineTypes = [view.lineTypesHandle, table.record];
    view.saves.loaded(view.lineTypesHandle, HEAD_PLACE);
    view.saves.placed(hexOf(handle), HEAD_PLACE);
    upper.add(spec.name.toUpperCase());
    command = joined(command, made);
  };

  const addBlock = (spec: BlockSpec, source: Readonly<Record<string, string | number | boolean>>): void => {
    const made = blockCreateCommand(name, blocks!, spec, take, source, appIds);
    if ('refused' in made) return;
    const table = made.operations[0];
    if (table.op === 'put') blocks = [view.styles.blockTable, table.record];
    placeBlock(view, made);
    upper.add(spec.name.toUpperCase());
    command = joined(command, made);
  };

  // The built-in linetypes the drawing lacks (D20, D21).
  for (const builtIn of uses.builtIn) {
    const found = BUILT_IN_LINETYPES.find((l) => l.name === builtIn);
    if (found === undefined) continue;
    names.set(builtIn, builtIn);
    if (upper.has(builtIn.toUpperCase())) continue;
    const spec: LinType = { name: found.name, description: found.description, elements: builtInElements(found, scale).map((length) => ({ kind: 'dash' as const, length })) };
    addLineType(spec, { size: 'print', printScale: scale, display: 'printed' });
  }

  // The library's items (D24, D25): what each drawing's copies already are is found by source, the rest are added. A pattern
  // the drawing keeps is drawn as it was kept: a plane drawn now looks as those before it do.
  const kept = keptPatterns(view);
  const added: DrawingPattern[] = [];
  const targets = styleTargets(document, kept);
  for (const use of uses.library) addLibrary(use, base);
  if (added.length > 0) command = joined(command, rootCommand(view, name, (records, root, handle) => drawingPatternsCommand(name, records, root, handle, [...kept, ...added])));

  function addLibrary({ drawing, records, items: asked }: LibraryUse, on: BlockBase): void {
    const items = styleItems(drawing).filter((item) => item.invalid === null && (asked.includes(itemIdOf(drawing, item)) || asked.includes(item.key)));
    const application = applyItems(items, drawing, targets, scale);
    for (const { item, plan } of application.add) {
      if (plan.kind === 'symbol') {
        addBlock(symbolSpec(plan.block, item.shapes.map((shape) => records[shape.handle]), on, appIds), plan.block.data);
      } else if (plan.kind === 'lineStyle') {
        const lt = plan.lineType;
        if (lt.shape !== null) addBlock(shapeSpec(lt.shape, styleUnits(item.size, scale), on), lt.shape.data);
        addLineType({ name: lt.name, description: lt.name, elements: lt.elements.map((length) => ({ kind: 'dash' as const, length })) }, lt.data);
      } else {
        added.push(drawingPattern(item, drawing, plan.pattern.name));
      }
      targets.push({ name: application.names.get(itemIdOf(drawing, item))!, kind: item.kind, source: { source: drawing.id, layer: item.layer, version: drawing.version } });
    }
    for (const item of items) {
      const own = application.names.get(itemIdOf(drawing, item))!;
      for (const by of [itemIdOf(drawing, item), item.key]) if (asked.includes(by)) names.set(by, own);
      const pattern = item.kind === 'pattern' ? [...kept, ...added].find((one) => one.name === own) : undefined;
      if (pattern !== undefined) patterns.push(planOfDrawingPattern(pattern, scale));
    }
  }

  return { command, names, patterns };
}
