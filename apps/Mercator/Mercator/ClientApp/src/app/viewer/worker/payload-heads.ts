import {
  appIdCommand,
  headTargetsOf,
  layerCopyCommand,
  lineTypeAddCommand,
  missingHeads,
  referenceKey,
  shapeRemapper,
  textStyleAddCommand,
  type BlockRecord,
  type CadDocument,
  type ClipboardPayload,
  type ClipboardRow,
  type Command,
  type CurrentBlock,
  type HeadTargets,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import { hexKey } from '../clipboard-paste';
import { modelPrintScaleOf } from '../styles/print-scale';
import { lineTypeAtPrintScale } from '../styles/retarget';
import { HEAD_PLACE, joined } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import { blockTableRecord, createBlocks } from './paste-blocks';

/** The APPID table's entries as (name, handle) pairs, from the table's record, which the worker keeps current (noteLinks). */
export function appIdPairsOf(view: Opened): [string, string][] {
  const table = view.linkRecords.get(view.appIdsHandle);
  const byName = table?.['byName'];
  const items = Array.isArray(table?.['items']) ? (table['items'] as RecordValue[]) : [];
  const pairs = byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as RecordValue[]) : [];
  const named: [string, string][] = [];
  for (const pair of pairs) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'number') continue;
    const item = items[pair[1]];
    if (item !== null && typeof item === 'object' && !Array.isArray(item) && typeof item['$h'] === 'string') named.push([pair[0], item['$h']]);
  }
  return named;
}

/**
 * The head rows a payload names that the drawing lacks (D31; styles PRD D45, S7), made: the application ids, linetypes, text styles and
 * layers, then the blocks from their definitions, each one's command composed into one; nothing when the payload is the drawing's own
 * (`same`). With the target handles by kind and name, which the shapes' references are led to. The caller applies the command. A paste
 * uses it, and so does a PCB design's copy of a component, whose payloads are a block each (PCB PRD §5.5 C3).
 */
export function payloadHeads(
  view: Opened,
  payload: ClipboardPayload,
  name: string,
  document: CadDocument,
  blocks: readonly BlockRecord[],
  same: boolean,
  redefine?: ReadonlyMap<string, CurrentBlock>,
) {
  const upper = (text: string): string => text.toUpperCase();
  const namedHandles = (records: Iterable<readonly [string, RecordObject]>, types: readonly string[]): [string, string][] =>
    [...records].filter(([, record]) => types.includes(record.$t) && typeof record['name'] === 'string').map(([handle, record]) => [record['name'] as string, handle]);
  const targets = {
    layers: headTargetsOf(namedHandles(view.layerRecords, ['Layer'])),
    lineTypes: headTargetsOf(namedHandles(view.styleRecords, ['LineType'])),
    textStyles: headTargetsOf(namedHandles(view.styleRecords, ['TextStyle'])),
    dimStyles: headTargetsOf(namedHandles(view.head.records, ['DimensionStyle'])),
    blocks: headTargetsOf(blocks.map((block): [string, string] => [block.name, hexKey(block.handle)])),
    appIds: headTargetsOf(appIdPairsOf(view)),
  };

  // The rows the drawing lacks (D31), each one's command composed in: linetypes and text styles before the layers using them.
  let command: Command = { name, operations: [], inverses: [] };
  if (!same) {
    const missing = missingHeads(payload.heads, {
      layers: targets.layers.keys(),
      lineTypes: targets.lineTypes.keys(),
      textStyles: targets.textStyles.keys(),
      dimStyles: targets.dimStyles.keys(),
      blocks: targets.blocks.keys(),
      appIds: targets.appIds.keys(),
    });
    // S7: the application ids the extended data names, registered in the APPID table as the link mode registers its own.
    let appIdTable = view.linkRecords.get(view.appIdsHandle);
    for (const row of missing.appIds) {
      if (appIdTable === undefined) break;
      const handle = view.seed.take();
      const registered = appIdCommand(name, [view.appIdsHandle, appIdTable], handle, row.name);
      if (registered === null) continue;
      const put = registered.operations.find((operation) => operation.handle === view.appIdsHandle);
      if (put?.op === 'put') appIdTable = put.record;
      targets.appIds.set(upper(row.name), hexKey(handle));
      view.saves.loaded(view.appIdsHandle, HEAD_PLACE);
      view.saves.placed(hexKey(handle), HEAD_PLACE);
      command = joined(command, registered);
    }
    const tables = new Map<string, RecordObject>();
    for (const handle of [view.layersHandle, view.lineTypesHandle, view.textStylesHandle]) {
      const table = view.layerRecords.get(handle) ?? view.styleRecords.get(handle);
      if (table !== undefined) tables.set(handle, table);
    }
    // A row is a record on its own: what it refers to is another row, or nothing here.
    const remapRow = shapeRemapper(payload.heads, targets as HeadTargets, (key) => `~${key}`);
    const add = (
      kind: 'lineTypes' | 'textStyles' | 'layers',
      tableHandle: string,
      row: ClipboardRow,
      make: (table: readonly [string, RecordObject], source: RecordObject, handle: number) => Command | { refused: unknown },
    ): void => {
      const table = tables.get(tableHandle);
      if (table === undefined) return;
      const [[, source]] = remapRow([[row.handle, row.record]]);
      const handle = view.seed.take();
      const added = make([tableHandle, table], source, handle);
      if ('refused' in added) return;
      const changed = added.operations[0];
      if (changed.op === 'put') tables.set(tableHandle, changed.record);
      (targets[kind] as Map<string, string>).set(upper(row.name), hexKey(handle));
      view.saves.loaded(tableHandle, HEAD_PLACE);
      view.saves.placed(hexKey(handle), HEAD_PLACE);
      command = joined(command, added);
    };
    // Print spaces round: a print-size line style of another drawing is written at this drawing's print scale, so other programs draw it at its size too.
    const appIdNames = new Map([...targets.appIds].map(([appName, handle]): [string, string] => [handle, appName]));
    for (const row of missing.lineTypes) {
      add('lineTypes', view.lineTypesHandle, row, (table, source, handle) => lineTypeAddCommand(name, table, lineTypeAtPrintScale(source, modelPrintScaleOf(view), appIdNames), handle));
    }
    for (const row of missing.textStyles) add('textStyles', view.textStylesHandle, row, (table, source, handle) => textStyleAddCommand(name, table, source, handle));
    for (const row of missing.layers) {
      const lineTypeName = payload.heads.lineTypes.find((lineType) => lineType.handle === referenceKey(row.record['lineType']))?.name;
      const lineType = lineTypeName === undefined ? null : (targets.lineTypes.get(upper(lineTypeName)) ?? null);
      add('layers', view.layersHandle, row, (table, source, handle) => layerCopyCommand(name, table, source, lineType, handle));
    }
    // Styles PRD D45: the blocks the shapes insert, made from their definitions (the layers they use exist now).
    const layerZero = targets.layers.get('0');
    const blockEntries = blocks.map((block) => ({ handle: block.handle, name: block.name }));
    const blockTable = view.head.records.get(document.blockRecords.handle.toString(16).toUpperCase());
    if (layerZero !== undefined && blockTable !== undefined) {
      const made = createBlocks({
        payload,
        missing: missing.blocks,
        redefine,
        targets,
        commandName: name,
        table: [document.blockRecords.handle.toString(16).toUpperCase(), blockTableRecord(blockTable, blockEntries)],
        layerZero,
        take: () => view.seed.take(),
        loadedHead: (handle) => view.saves.loaded(handle, HEAD_PLACE),
        placedHead: (handle) => view.saves.placed(handle, HEAD_PLACE),
        placedEntity: (handle, blockHandle, entity) =>
          view.saves.placed(handle, { cell: view.saves.cellFor(blockHandle, null), entity: entity === handle, primitives: 0, box: null, with: entity === handle ? undefined : entity }),
      });
      if (made !== null) command = joined(command, made);
    }
  }
  return { command, targets };
}
