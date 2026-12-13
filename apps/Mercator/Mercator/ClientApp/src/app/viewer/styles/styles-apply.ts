import {
  appIdCommand,
  blockCreateCommand,
  draftEntity,
  lineTypeCreateCommand,
  PartEncoder,
  readKeyValues,
  STYLE_APP,
  transformDraft,
  withRecordKeyValues,
  type BlockSpec,
  type CadObject,
  type Command,
  type Draft,
  type LinType,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { BUILT_IN_LINETYPES, builtInElements } from '@mintplayer/mercator-render';
import {
  applyItems,
  styleItems,
  type BlockPlan,
  type ItemApplication,
  type PatternPlan,
  type StyleSource,
  type TargetDefinition,
} from '@mintplayer/mercator-snap';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from './styles-host';
import type { LibraryUse, StyleUses } from './style-uses';

// Copy on use (styles PRD D21, D24, D25): what a command needs of the built-in linetypes and the library's items is
// added to the drawing in the SAME command as the change that needs it, so one undo takes both back. The records come
// from the cad library's builders (`blockCreateCommand`, `lineTypeCreateCommand`); this file chooses their inputs.

/** What was added: the command (empty when nothing was lacking), the name each item key has in the drawing, the patterns. */
export interface Applied {
  readonly command: Command;
  /** Each item's `group$name` key and each built-in linetype's name, to the name it has in the drawing. */
  readonly names: ReadonlyMap<string, string>;
  /** The pattern items asked for: a pattern lives inside a HATCH, so the Plane tab writes it (D36). */
  readonly patterns: readonly PatternPlan[];
}

/** Handles the shapes of a block spec carry until the command gives them their own: far above any a drawing has. */
export const TEMP_HANDLE = 0xf0000000;

export const sourceOf = (object: CadObject): StyleSource | null => {
  const values = readKeyValues(object, STYLE_APP);
  const [source, layer, version] = [values.get('source'), values.get('layer'), values.get('version')];
  return typeof source === 'string' && typeof layer === 'string' && typeof version === 'string' ? { source, layer, version } : null;
};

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
export function symbolSpec(plan: BlockPlan, shapeRecords: readonly (readonly (readonly [string, RecordObject])[])[], layer: string, byBlockLineType: string | null, appIds: ReadonlyMap<string, string>): BlockSpec {
  const shapes: [string, RecordObject][][] = [];
  plan.shapes.forEach((shape, i) => shapes.push(shapeRecords[i] === undefined ? draftRecords(shape.draft, i) : cleaned(shapeRecords[i])));
  plan.snapPoints.forEach((at, i) => {
    const records = draftRecords({ kind: 'point', at }, plan.shapes.length + i);
    records[0] = [records[0][0], withRecordKeyValues(records[0][1], STYLE_APP, { role: 'snap' }, appIds)];
    shapes.push(records);
  });
  return { name: plan.name, base: plan.base, shapes, layer, byBlock: { lineType: byBlockLineType } };
}

/** The line style's one period of off-line geometry, written at the drawing's scale (the renderer draws the block as it is). */
export function shapeSpec(plan: BlockPlan, k: number, layer: string, byBlockLineType: string | null): BlockSpec {
  const shapes = plan.shapes.map((shape, i) => draftRecords(transformDraft(shape.draft, [k, 0, 0, k, 0, 0]), i));
  return { name: plan.name, base: [0, 0], shapes, layer, byBlock: { lineType: byBlockLineType } };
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
  const cell = view.saves.cellFor(record.handle as string, null);
  let own = '';
  for (const operation of shapes) {
    const handle = operation.handle as string;
    const entity = operation.op === 'put' && typeof operation.record['$k'] === 'number';
    if (entity) own = handle;
    view.saves.placed(handle, { cell, entity, primitives: entity ? 1 : 0, box: null, with: entity ? undefined : own });
  }
}

/**
 * Adds what `uses` names and the drawing lacks, as one command. `scale` is the drawing's 1:n; a print-size line style and
 * built-in linetype are written in drawing units at it, with `printScale` (D4, D29).
 */
export function applyStyleUses(host: StylesHost, name: string, uses: StyleUses, scale: number): Applied {
  const view = host.view;
  const { document } = view.builder.entities([]);
  let command = emptyCommand(name);
  const names = new Map<string, string>();
  const patterns: PatternPlan[] = [];
  const appIds = new Map(view.styles.appIds);
  const layer0 = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0');
  const byBlock = [...view.styleRecords].find(([, record]) => record.$t === 'LineType' && String(record['name']).toUpperCase() === 'BYBLOCK');
  if (layer0 === undefined) return { command, names, patterns };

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

  // The library's items (D24, D25): what each drawing's copies already are is found by source, the rest are added.
  const targets: TargetDefinition[] = [...document.blockRecords.entries(), ...document.lineTypes.entries()].map((o) => ({ name: o.name, source: sourceOf(o) }));
  for (const use of uses.library) addLibrary(use);

  function addLibrary(use: LibraryUse): void {
    const items = styleItems(use.drawing).filter((item) => use.items.includes(item.key) && item.invalid === null);
    const application: ItemApplication = applyItems(items, use.drawing, targets, scale);
    for (const [key, itemName] of application.names) names.set(key, itemName);
    for (const plan of application.add) {
      if (plan.kind === 'symbol') {
        const item = items.find((i) => application.names.get(i.key) === plan.block.name);
        const records = item === undefined ? [] : item.shapes.map((shape) => use.records[shape.handle]);
        addBlock(symbolSpec(plan.block, records, layer0![0], byBlock?.[0] ?? null, appIds), plan.block.data);
        targets.push({ name: plan.block.name, source: sourceOfData(plan.block.data) });
      } else if (plan.kind === 'lineStyle') {
        const lt = plan.lineType;
        if (lt.shape !== null) {
          const k = typeof lt.data['printScale'] === 'number' ? scale / 1000 : 1;
          addBlock(shapeSpec(lt.shape, k, layer0![0], byBlock?.[0] ?? null), lt.shape.data);
        }
        addLineType({ name: lt.name, description: lt.name, elements: lt.elements.map((length) => ({ kind: 'dash' as const, length })) }, lt.data);
        targets.push({ name: lt.name, source: sourceOfData(lt.data) });
      } else {
        patterns.push(plan.pattern);
      }
    }
  }

  return { command, names, patterns };
}

export const sourceOfData = (data: Readonly<Record<string, string | number | boolean>>): StyleSource | null =>
  typeof data['source'] === 'string' && typeof data['layer'] === 'string' && typeof data['version'] === 'string'
    ? { source: data['source'], layer: data['layer'], version: data['version'] }
    : null;
