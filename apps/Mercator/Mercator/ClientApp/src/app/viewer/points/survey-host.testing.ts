import {
  AppId,
  BlockRecord,
  blockModelSpaceName,
  CadDocument,
  HandleSeed,
  Layer,
  toRecords,
  type Command,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { CellSceneBuilder, EditSaves } from '@mintplayer/mercator-render';
import { hexOf, type StylesHost } from '../styles/styles-host';
import { initStyles, notePrepared } from '../styles/styles-notes';
import type { ViewResponse } from '../view.protocol';
import type { Opened } from '../view.worker';
import { DrawingPoints } from './drawing-points';

/** The handle of the model space of `surveyHost`'s drawing. */
export const MODEL_SPACE = '1F';

/** The worker's side of an open drawing, for the specs of the survey points, and what it did. */
export interface SurveyHost extends StylesHost {
  /** The commands that were applied, one entry per undo. */
  readonly applied: Command[];
  readonly posted: ViewResponse[];
}

const ROOT = '1E';

/** A drawing with the layer 0, the ones named, and nothing in its model space; the host as the worker builds it. */
export function surveyHost(...layers: string[]): SurveyHost {
  const document = new CadDocument();
  const tables = [document.appIds, document.blockRecords, document.layers, document.lineTypes, document.textStyles, document.dimensionStyles, document.ucss, document.views, document.vports];
  tables.forEach((table, i) => (table.handle = 1 + i));
  const acad = new AppId('ACAD');
  acad.handle = 0x10;
  document.appIds.add(acad);
  ['0', ...layers].forEach((name, i) => {
    const layer = new Layer(name);
    layer.handle = 0x11 + i;
    document.layers.add(layer);
  });
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = Number.parseInt(MODEL_SPACE, 16);
  document.blockRecords.add(model);

  const all = toRecords(document);
  // The dictionary in which a drawing keeps what is of the whole drawing.
  const root: RecordObject = { $t: 'CadDictionary', name: 'Root' };
  const head = { schema: all.schema, document: all.document, records: new Map([...all.records, [ROOT, root]]) };
  const layersHandle = hexOf(document.layers.handle);
  const appIdsHandle = hexOf(document.appIds.handle);
  const pick = (keep: (handle: string, record: RecordObject) => boolean) => new Map([...head.records].filter(([handle, record]) => keep(handle, record)));
  const styles = initStyles(head, document, ROOT);
  const view = {
    builder: new CellSceneBuilder(head, []),
    styles,
    saves: new EditSaves({ version: 1, cells: [] }, 0x100),
    seed: new HandleSeed(0x100),
    layersHandle,
    layerRecords: pick((handle, record) => handle === layersHandle || record.$t === 'Layer'),
    appIdsHandle,
    linkRecords: pick((handle) => handle === appIdsHandle),
    groupRecords: new Map([[ROOT, root]]),
    rootHandle: ROOT,
    lineTypesHandle: hexOf(document.lineTypes.handle),
    textStylesHandle: hexOf(document.textStyles.handle),
    styleRecords: pick((handle, record) => handle === hexOf(document.lineTypes.handle) || record.$t === 'LineType'),
    cellNumbers: new Map<string, number>(),
    points: new DrawingPoints({ appIds: () => styles.appIds, cells: () => [], text: async () => '', kept: async () => null, keep: () => undefined }),
  } as unknown as Opened;

  const applied: Command[] = [];
  const posted: ViewResponse[] = [];
  /** The records as the edits left them: a shape that is changed is read from here. */
  const records = new Map<string, RecordObject>();
  const note = (operations: readonly Operation[]): void => {
    notePrepared(view, operations);
    for (const operation of operations) {
      if (operation.op === 'remove') view.linkRecords.delete(operation.handle);
      if (operation.op !== 'put') continue;
      const { handle, record } = operation;
      if (handle === appIdsHandle || record.$t === 'XRecord') view.linkRecords.set(handle, record);
      if (handle === ROOT) view.groupRecords.set(handle, record);
    }
  };
  return {
    view,
    applied,
    posted,
    recorded: (command) => {
      applied.push(command);
      return command;
    },
    associated: async (_, command) => command,
    prepare: (command) => {
      view.builder.apply(command.operations);
      note(command.operations);
    },
    applyEdit: async (operations) => {
      view.builder.apply(operations);
      note(operations);
      for (const operation of operations) if (operation.op === 'put') records.set(operation.handle, operation.record);
      view.points.index.note(operations.filter((operation) => operation.op !== 'header'));
    },
    readShapes: async (entities) => entities.map(({ handle }) => ({ entity: view.builder.entity(handle)!, records: [[handle, records.get(handle)!]] })),
    placeNew: () => undefined,
    cellRecords: async () => [],
    post: (message) => posted.push(message),
  };
}
