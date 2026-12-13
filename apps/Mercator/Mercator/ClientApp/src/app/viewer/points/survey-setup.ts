import {
  blockCreateCommand,
  labelLayersOf,
  LAYER_APP,
  layerAddCommand,
  PartEncoder,
  POINT_LABEL_KEY,
  POINT_LABELS,
  pointLabelHeight,
  recordKeyValues,
  SURVEY_POINT_BLOCK,
  surveyPointShapes,
  withRecordKeyValues,
  type BlockRecord,
  type Command,
  type PointLabel,
  type PointLabelStyle,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { appIdAdd, placeBlock, TEMP_HANDLE } from '../styles/styles-apply';
import { emptyCommand, HEAD_PLACE, hexOf, joined, type StylesHost } from '../styles/styles-host';
import type { Opened } from '../view.worker';
import type { PointLabelNames } from './point-label-names';

// What a survey point needs of the drawing (docs/mercator_surveying_PRD.md D1, D7): a layer for each kind of label, and the
// block of a point without a symbol of its own. The first point a drawing gets adds them, in its own command, so one undo
// takes everything back.

export interface SurveySetup {
  /** What was added; empty when the drawing had it all. It is in the document already, and goes before the points' own command. */
  readonly command: Command;
  readonly block: BlockRecord;
  readonly style: PointLabelStyle;
}

/** How a point's label looks in the drawing as it is: the print size at its scale, and the layers it has. */
export const pointLabelStyle = (view: Opened): PointLabelStyle => ({
  height: pointLabelHeight(view.styles.scale),
  layers: labelLayersOf(view.builder.entities([]).document),
});

/** Adds what the drawing lacks to hold survey points. */
export function surveySetup(host: StylesHost, name: string, names: PointLabelNames): SurveySetup {
  const { view } = host;
  const command = joined(labelLayers(host, name, names), pointBlock(host, name));
  if (command.operations.length > 0) host.prepare(command);
  const block = view.builder.entities([]).document.blockRecords.get(SURVEY_POINT_BLOCK);
  if (block === null || block === undefined) throw new Error(`The drawing has no block ${SURVEY_POINT_BLOCK}.`);
  return { command, block, style: pointLabelStyle(view) };
}

/** Adds a layer, a copy of layer 0 with what `change` makes of it, and puts it in the document: what is drawn next can be on it. */
export function newLayer(host: StylesHost, name: string, layer: string, change: (record: RecordObject) => RecordObject): Command {
  const { view } = host;
  const table = view.layerRecords.get(view.layersHandle);
  const layers = [...view.layerRecords].filter(([, record]) => record.$t === 'Layer');
  const template = layers.find(([, record]) => record['name'] === '0') ?? layers[0];
  if (table === undefined || template === undefined) return emptyCommand(name);
  const handle = view.seed.take();
  const added = layerAddCommand(name, layer, [view.layersHandle, table], template[1], handle);
  if ('refused' in added) throw new Error(`The layer ${layer} was refused: ${added.refused}.`);
  const operations = added.operations.map((operation) => (operation.op === 'put' && operation.handle === hexOf(handle) ? { ...operation, record: change(operation.record) } : operation));
  view.saves.loaded(view.layersHandle, HEAD_PLACE);
  view.saves.placed(hexOf(handle), HEAD_PLACE);
  const command = { ...added, operations };
  host.prepare(command);
  return command;
}

// The layers of the labels the drawing has none for. A layer that has the name already is taken, and marked: an import in
// another program may have made it.
function labelLayers(host: StylesHost, name: string, names: PointLabelNames): Command {
  const { view } = host;
  const held = labelLayersOf(view.builder.entities([]).document);
  const lacking = POINT_LABELS.filter((label) => held[label] === undefined);
  let command = emptyCommand(name);
  const layers = [...view.layerRecords].filter(([, record]) => record.$t === 'Layer');
  if (lacking.length === 0 || layers.length === 0) return command;

  const appIds = new Map(view.styles.appIds);
  const registered = appIdAdd(host, name, LAYER_APP);
  if (registered !== null) {
    host.prepare(registered.command);
    appIds.set(registered.handle, LAYER_APP);
    command = joined(command, registered.command);
  }
  const marked = (record: RecordObject, label: PointLabel): RecordObject =>
    withRecordKeyValues(record, LAYER_APP, new Map([...recordKeyValues(record, LAYER_APP, appIds), [POINT_LABEL_KEY, label]]), appIds);

  for (const label of lacking) {
    const existing = layers.find(([, record]) => String(record['name']).toUpperCase() === names[label].toUpperCase());
    if (existing !== undefined) {
      const [handle, record] = existing;
      view.saves.loaded(handle, HEAD_PLACE);
      command = joined(command, { name, operations: [{ op: 'put', handle, record: marked(record, label) }], inverses: [{ op: 'put', handle, record }] });
      continue;
    }
    command = joined(command, newLayer(host, name, names[label], (record) => marked(record, label)));
  }
  return command;
}

// The block of a point without a symbol: on the layer 0 and ByBlock, so a point shows its own layer and colour.
function pointBlock(host: StylesHost, name: string): Command {
  const { view } = host;
  const command = emptyCommand(name);
  if (view.builder.entities([]).document.blockRecords.entries().some((block) => block.name.toUpperCase() === SURVEY_POINT_BLOCK)) return command;
  const table = view.styles.tables.get(view.styles.blockTable);
  const layer = [...view.layerRecords].find(([, record]) => record.$t === 'Layer' && record['name'] === '0');
  if (table === undefined || layer === undefined) return command;
  const byBlock = [...view.styleRecords].find(([, record]) => record.$t === 'LineType' && String(record['name']).toUpperCase() === 'BYBLOCK');
  const encoder = new PartEncoder();
  const shapes = surveyPointShapes({ height: pointLabelHeight(view.styles.scale), layers: {} }).map((shape, i) => {
    shape.handle = TEMP_HANDLE + i;
    return encoder.entity(shape, 0);
  });
  const spec = { name: SURVEY_POINT_BLOCK, base: [0, 0] as [number, number], shapes, layer: layer[0], byBlock: { lineType: byBlock?.[0] ?? null } };
  const made = blockCreateCommand(name, [view.styles.blockTable, table], spec, () => view.seed.take(), {}, view.styles.appIds);
  if ('refused' in made) throw new Error(`The block ${SURVEY_POINT_BLOCK} was refused: ${made.refused}.`);
  placeBlock(view, made);
  return joined(command, made);
}
