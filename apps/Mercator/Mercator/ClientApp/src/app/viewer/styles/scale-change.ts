import {
  drawingScaleCommand,
  Hatch,
  Insert,
  ownersOf,
  readKeyValues,
  recordKeyValues,
  referenceKey,
  replaceCommand,
  scalingAbout,
  STYLE_APP,
  transformEntity,
  withRecordKeyValues,
  writeKeyValues,
  XY,
  type Command,
  type Entity,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { isPrintSymbol } from '@mintplayer/mercator-render';
import { hasPrintLineType, modelPrintScale, settleLineTypeScale, sheetLineTypeFactor } from '@mintplayer/mercator-snap';
import { currentBlocks } from './block-records';
import { inModelSpace, rescaledTexts } from '../worker/annotation-modify';
import { annotationsAtScale } from '../worker/annotations/worker-glue';
import { oneStep } from '../worker/sheet-modify';
import { placedCopies, type PlacedCopy } from './placed-copies';
import { printScaleOfOwner } from './print-scale';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from './styles-host';

// The drawing's scale (styles PRD D29, D31): 1:n, kept where AutoCAD keeps it (`drawingScaleCommand`, records of the
// root dictionary). Print-size items are WRITTEN at the scale so other programs see the right size, so a change of scale
// rewrites them in the same command: LTYPE elements, the `$LT` blocks of complex line styles, HATCH patterns, INSERT
// scales of print-size symbols. One undo takes all of it back.

const hexKey = (handle: number): string => hexOf(handle);

/** The head records the scale lives in: kept by the worker, as `groupRecords` are. */
export const SCALE_RECORD_TYPES: readonly string[] = ['CadDictionary', 'DictionaryVariable', 'Scale'];

/**
 * A linetype record's elements and `printScale` rewritten by `ratio` (a print-size linetype, D4). The record is written at the model's
 * print scale, so its new one is the old times the ratio, in a drawing in metres and in one in millimetres alike.
 */
export function rescaledLineType(record: RecordObject, ratio: number, appIds: ReadonlyMap<string, string>): RecordObject | null {
  const style = recordKeyValues(record, STYLE_APP, appIds);
  if (style.get('size') !== 'print') return null;
  const segments = Array.isArray(record['segments'])
    ? record['segments'].map((segment) => {
        const s = segment as RecordObject;
        return typeof s['length'] === 'number' ? { ...s, length: s['length'] * ratio } : s;
      })
    : record['segments'];
  const changed = { ...record, segments } as RecordObject;
  const old = style.get('printScale');
  return withRecordKeyValues(changed, STYLE_APP, new Map([...style, ...(typeof old === 'number' ? [['printScale', old * ratio] as const] : [])]), appIds);
}

/**
 * An INSERT of a print-size symbol, or a print-size HATCH, rewritten in place by `ratio` (the entity is a detached copy). A hatch's
 * `printScale` is its own, the print scale of the space it stands in, so its new one is the old times the ratio.
 */
export function rescaleEntity(entity: Entity, ratio: number): boolean {
  if (entity instanceof Insert) {
    if (entity.block === null || !isPrintSymbol(entity.block)) return false;
    transformEntity(entity, scalingAbout([entity.insertPoint.x, entity.insertPoint.y], ratio));
    return true;
  }
  if (entity instanceof Hatch) {
    const style = readKeyValues(entity, STYLE_APP);
    if (style.get('size') !== 'print') return false;
    for (const line of entity.pattern.lines) {
      line.basePoint = new XY(line.basePoint.x * ratio, line.basePoint.y * ratio);
      line.offset = new XY(line.offset.x * ratio, line.offset.y * ratio);
      line.dashLengths = line.dashLengths.map((length) => length * ratio);
    }
    const old = style.get('printScale');
    if (typeof old === 'number') style.set('printScale', old * ratio);
    writeKeyValues(entity, STYLE_APP, style);
    return true;
  }
  return false;
}

/**
 * The lines on sheets with a print-size line style, with their linetype scale set again (print spaces round). The one LTYPE record serves
 * the drawing and the sheets and is written at the model's print scale, which the change moves by the ratio: a line on a sheet is drawn
 * `sheet print scale / model print scale` times the record, which is the new factor. Shapes already in `taken` are left out.
 */
async function sheetLineScales(host: StylesHost, taken: readonly PlacedCopy[], oldScale: number, newScale: number): Promise<PlacedCopy[]> {
  const { view } = host;
  const { document } = view.builder.entities([]);
  const printTypes = new Set(document.lineTypes.entries().filter((lineType) => readKeyValues(lineType, STYLE_APP).get('size') === 'print').map((lineType) => hexKey(lineType.handle)));
  if (printTypes.size === 0) return [];
  const printLayers = new Set(document.layers.entries().filter((layer) => layer.lineType !== null && printTypes.has(hexKey(layer.lineType.handle))).map((layer) => hexKey(layer.handle)));
  const byLayerType = document.lineTypes.get('ByLayer');
  const byLayer = byLayerType ? hexKey(byLayerType.handle) : undefined;
  const wanted = (record: RecordObject): boolean => {
    if (typeof record['$k'] !== 'number') return false;
    const own = referenceKey(record['lineType']);
    // A line that takes its line style from its layer has none of its own, or the ByLayer one.
    return own === undefined || own === byLayer ? printLayers.has(referenceKey(record['layer']) ?? '') : printTypes.has(own);
  };
  const marks = [...printTypes, ...printLayers].map((handle) => `"${handle}"`);
  const onModel = inModelSpace(host);
  const done = new Set(taken.map(({ records }) => records[0][0]));
  const oldModel = modelPrintScale(oldScale, view.styles.insUnits);
  const newModel = modelPrintScale(newScale, view.styles.insUnits);
  const sheetPrints = new Map<string, number>();
  const changed: PlacedCopy[] = [];
  for (const copy of await placedCopies(host, marks, wanted)) {
    if (onModel(copy) || done.has(copy.records[0][0]) || !hasPrintLineType(copy.entity)) continue;
    const owner = referenceKey(copy.records[0][1]['owner']) ?? '';
    if (!sheetPrints.has(owner)) sheetPrints.set(owner, await printScaleOfOwner(host, owner));
    const sheetPrint = sheetPrints.get(owner) as number;
    if (settleLineTypeScale(copy.entity, sheetLineTypeFactor(sheetPrint, newModel), sheetLineTypeFactor(sheetPrint, oldModel))) changed.push(copy);
  }
  return changed;
}

/**
 * Sets the scale to 1:`scale`: one command, with the print-size items rewritten. A scale that is no positive number is
 * refused by the cad builder (it throws); one the drawing has already changes nothing.
 */
export async function scaleChange(host: StylesHost, request: { name: string; scale: number }): Promise<void> {
  const started = performance.now();
  const view = host.view;
  const { name, scale } = request;
  const old = view.styles.scale;
  const taken: string[] = [];
  const made = drawingScaleCommand(name, view.styles.scaleRecords, view.rootHandle, scale, () => {
    const handle = view.seed.take();
    taken.push(hexKey(handle));
    return handle;
  });
  if (made === null || scale === old) {
    await host.applyEdit([], [], started);
    return;
  }
  for (const operation of made.operations) {
    if (operation.op !== 'put') continue;
    if (taken.includes(operation.handle)) view.saves.placed(operation.handle, HEAD_PLACE);
    else view.saves.loaded(operation.handle, HEAD_PLACE);
  }
  let command: Command = joined(emptyCommand(name), made);
  const ratio = scale / old;
  const appIds = view.styles.appIds;

  // The linetypes written at the old scale.
  const lineTypes: Operation[] = [];
  const lineTypeInverses: Operation[] = [];
  for (const [handle, record] of view.styleRecords) {
    if (record.$t !== 'LineType') continue;
    const changed = rescaledLineType(record, ratio, appIds);
    if (changed === null) continue;
    view.saves.loaded(handle, HEAD_PLACE);
    lineTypes.push({ op: 'put', handle, record: changed });
    lineTypeInverses.unshift({ op: 'put', handle, record });
  }
  command = joined(command, { name, operations: lineTypes, inverses: lineTypeInverses });

  // The entities written at the old scale: INSERTs of print-size symbols and print-size hatches, in every cell of every
  // layout and in the edit layer; and the geometry of complex line styles, in the block cells.
  const { document } = view.builder.entities([]);
  const printBlocks = new Set(document.blockRecords.entries().filter(isPrintSymbol).map((block) => hexKey(block.handle)));
  const lineStyleBlocks = new Set(
    document.blockRecords
      .entries()
      .filter((block) => {
        const style = readKeyValues(block, STYLE_APP);
        return style.get('kind') === 'lineStyle' && style.get('size') === 'print';
      })
      .map((block) => hexKey(block.handle)),
  );
  const wanted = (record: RecordObject): boolean => {
    if (record.$t === 'Insert') return printBlocks.has(referenceKey(record['block']) ?? '');
    return record.$t === 'Hatch' && recordKeyValues(record, STYLE_APP, appIds).get('size') === 'print';
  };
  // Print spaces round: a symbol or a hatch on a sheet is sized on that sheet's paper, so only the model's follow the scale.
  const onModel = inModelSpace(host);
  const copies = await placedCopies(host, ['"Hatch"', ...[...printBlocks].map((handle) => `"${handle}"`)], wanted);
  const pairs: PlacedCopy[] = copies.filter((copy) => onModel(copy) && rescaleEntity(copy.entity, ratio));
  for (const { shapes } of (await currentBlocks(host, lineStyleBlocks)).values()) {
    for (const own of shapes) {
      const records = own.map(([handle, record]): [string, RecordObject] => [handle, record]);
      const entity = view.builder.detached(records)[0] as Entity;
      transformEntity(entity, scalingAbout([0, 0], ratio));
      pairs.push({ records, entity });
    }
  }
  // Annotation PRD D1: the texts kept at a size on paper take the height that size has at the new scale.
  pairs.push(...(await rescaledTexts(host, scale)));
  pairs.push(...(await sheetLineScales(host, pairs, old, scale)));
  if (pairs.length > 0) command = joined(command, replaceCommand(name, pairs));

  const mark = view.history.last;
  command = host.recorded(command);
  await host.applyEdit(command.operations, ownersOf(command), started);
  // Annotation PRD D1: the model's dimensions, labels and tables follow the scale too. They are made again at the new scale, so after
  // the scale's own command, and one undo takes back all of it.
  await annotationsAtScale(host, name, scale, ratio);
  oneStep(host, mark);
}
