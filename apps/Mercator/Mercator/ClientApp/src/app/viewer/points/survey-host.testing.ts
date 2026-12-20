import {
  AppId,
  BlockRecord,
  blockModelSpaceName,
  blockPaperSpaceName,
  CadDocument,
  EditHistory,
  fromRecords,
  HandleSeed,
  headerWith,
  Layer,
  LineType,
  referenceKey,
  toRecords,
  type CadRecords,
  type Command,
  type Operation,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import { CellSceneBuilder, EditSaves } from '@mintplayer/mercator-render';
import { hexOf, type StylesHost } from '../styles/styles-host';
import { initStyles, notePrepared } from '../styles/styles-notes';
import type { ViewResponse } from '../view.protocol';
import type { Opened } from '../view.worker';
import { EditParts } from '../worker/edit-parts';
import { designInRecords, designState, noteDesign } from '../worker/pcb-design-records';
import { DrawingPoints } from './drawing-points';

/** The handle of the model space of `surveyHost`'s drawing. */
export const MODEL_SPACE = '1F';

/** The worker's side of an open drawing, for the specs of what it does, and what it did. */
export interface SurveyHost extends StylesHost {
  /** The commands that were applied, one entry per undo. */
  readonly applied: Command[];
  readonly posted: ViewResponse[];
  /** Operations that are no edit of this tab's: another one saved them. */
  take(operations: readonly Operation[]): void;
}

type CellRecords = [string, RecordObject][];

const ROOT = '1E';

/**
 * The host over a document that is already made (a template, say), for the specs that write the drawing to a file and read it back.
 * Its model space and root dictionary are the document's own; `model` is the handle to name as the owner of new shapes.
 */
export function surveyHostOver(document: CadDocument): { host: SurveyHost; model: string } {
  const model = hexOf(document.modelSpace()!.handle);
  const sheets = document.blockRecords.entries().filter(({ name }) => name.toLowerCase().startsWith(blockPaperSpaceName.toLowerCase()));
  const all = toRecords(document);
  const root = hexOf(document.rootDictionary!.handle);
  const layouts = [model, ...sheets.map(({ handle }) => hexOf(handle))];
  return { host: hostOf({ schema: all.schema, document: all.document, records: all.records }, new Map(), document.header.handleSeed, layouts, root), model };
}

/** The handle of the paper space of `surveyHostWithSheet`'s drawing: a sheet whose unit is a millimetre, as a sheet with no plot settings is. */
export const PAPER_SPACE = '2F';

/** The same drawing with a sheet beside the model space: a second layout, for the specs of what a command does on a sheet (print spaces round). */
export function surveyHostWithSheet(...layers: string[]): SurveyHost {
  const host = hostFor(layers, true);
  host.view.layoutOwners = [MODEL_SPACE, PAPER_SPACE];
  host.view.sheetOwners = new Set([PAPER_SPACE]);
  return { ...host, freshDocument: async () => host.view.builder.entities([]).document };
}

/** A drawing with the layer 0, the ones named, and nothing in its model space; the host as the worker builds it. */
export function surveyHost(...layers: string[]): SurveyHost {
  return hostFor(layers, false);
}

function hostFor(layers: string[], sheet: boolean): SurveyHost {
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
  ['ByBlock', 'ByLayer', 'Continuous'].forEach((name, i) => {
    const lineType = new LineType(name);
    lineType.handle = 0x1a + i;
    document.lineTypes.add(lineType);
  });
  const model = new BlockRecord(blockModelSpaceName);
  model.handle = Number.parseInt(MODEL_SPACE, 16);
  document.blockRecords.add(model);
  if (sheet) {
    const paper = new BlockRecord(blockPaperSpaceName);
    paper.handle = Number.parseInt(PAPER_SPACE, 16);
    document.blockRecords.add(paper);
  }

  const all = toRecords(document);
  // The dictionary in which a drawing keeps what is of the whole drawing.
  const root: RecordObject = { $t: 'CadDictionary', name: 'Root' };
  return hostOf({ schema: all.schema, document: all.document, records: new Map([...all.records, [ROOT, root]]) }, new Map(), 0x100);
}

/**
 * The same drawing as it opens again after a save: what the session drew is in the cells now, the shapes of each block record in one
 * of its own, and nothing is an edit any more.
 */
export function reopened(host: SurveyHost): SurveyHost {
  const { head, blocks } = host.view.builder.currentRecords();
  const records = new Map<string, RecordObject>();
  const cells = new Map<string, CellRecords>();
  for (const [handle, record] of [...head.records, ...blocks]) {
    const owner = typeof record['$k'] === 'number' ? referenceKey(record['owner']) : undefined;
    if (owner === undefined) {
      records.set(handle, record);
      continue;
    }
    const name = `${owner}:0:0:0`;
    cells.set(name, [...(cells.get(name) ?? []), [handle, record]]);
  }
  return hostOf({ ...head, records }, cells, host.view.seed.take(), host.view.layoutOwners, host.view.rootHandle);
}

/** The host of a drawing with this head and these cells. `layouts` are the handles of its layouts, the model space first. */
function hostOf(head: CadRecords, cells: ReadonlyMap<string, CellRecords>, seed: number, layouts: readonly string[] = [MODEL_SPACE], root: string = ROOT): SurveyHost {
  const ownerOf = (cell: string): string => cell.split(':')[0];
  const isLayout = (cell: string): boolean => layouts.includes(ownerOf(cell));
  const layoutCells = [...cells.keys()].filter(isLayout);
  const document = fromRecords(head);
  const layersHandle = hexOf(document.layers.handle);
  const appIdsHandle = hexOf(document.appIds.handle);
  const lineTypesHandle = hexOf(document.lineTypes.handle);
  const pick = (keep: (handle: string, record: RecordObject) => boolean) => new Map([...head.records].filter(([handle, record]) => keep(handle, record)));
  const styles = initStyles(head, document, root);
  const numbers = [...cells].map(([cell, records]) => ({ cell, entities: records.length, primitives: records.length, box: null }));
  const view = {
    head,
    contentHead: { schema: head.schema, document: head.document },
    design: designState(head, new Set(head.records.keys())),
    parts: new EditParts(),
    // No font is read in a spec: a text is as wide as the estimate says.
    fonts: {},
    // The undo history, as the worker keeps it: `recorded` writes to it, and a step joined of several commands (`oneStep`) is one entry.
    history: new EditHistory(),
    builder: new CellSceneBuilder(head, [...cells].flatMap(([cell, records]) => (isLayout(cell) ? [] : records))),
    styles,
    saves: new EditSaves({ version: 1, cells: numbers }, seed, head.records),
    seed: new HandleSeed(seed),
    layersHandle,
    layerRecords: pick((handle, record) => handle === layersHandle || record.$t === 'Layer'),
    appIdsHandle,
    linkRecords: pick((handle, record) => handle === appIdsHandle || record.$t === 'XRecord'),
    groupRecords: pick((handle) => handle === root),
    rootHandle: root,
    lineTypesHandle,
    textStylesHandle: hexOf(document.textStyles.handle),
    styleRecords: pick((handle, record) => handle === lineTypesHandle || record.$t === 'LineType'),
    layoutOwners: [...layouts],
    sheetOwners: new Set(layouts.slice(1)),
    cells: layoutCells.map((name) => ({ name, version: 1, primitives: cells.get(name)!.length, owner: ownerOf(name), box: null })),
    cellVersions: new Map([...cells.keys()].map((name) => [name, 1])),
    cellNumbers: new Map(layoutCells.map((name, i) => [name, i])),
    drawnCells: new Set(layoutCells.keys()),
    changedCells: new Map<string, number>(),
    points: new DrawingPoints({ appIds: () => styles.appIds, cells: () => [], text: async () => '', kept: async () => null, keep: () => undefined }),
  } as unknown as Opened;

  const applied: Command[] = [];
  const posted: ViewResponse[] = [];
  const note = (operations: readonly Operation[]): void => {
    notePrepared(view, operations);
    noteDesign(view, operations);
    for (const operation of operations) {
      if (operation.op === 'header') view.contentHead = { ...view.contentHead, document: headerWith(view.contentHead.document, operation) };
      if (operation.op === 'remove') view.linkRecords.delete(operation.handle);
      if (operation.op !== 'put') continue;
      const { handle, record } = operation;
      if (handle === appIdsHandle || record.$t === 'XRecord') view.linkRecords.set(handle, record);
      if (handle === root) view.groupRecords.set(handle, record);
    }
  };
  const take = (operations: readonly Operation[]): void => {
    view.builder.apply(operations);
    note(operations);
    view.points.index.note(operations.filter((operation) => operation.op !== 'header'));
  };
  return {
    view,
    applied,
    posted,
    recorded: (given) => {
      const command = designInRecords(view, given);
      view.parts.record(view, command);
      applied.push(command);
      return command;
    },
    associated: async (_, command) => command,
    prepare: (command) => {
      view.parts.ahead.push(command);
      view.builder.apply(command.operations);
      note(command.operations);
    },
    take,
    applyEdit: async (operations) => {
      take(operations);
      view.saves.note(operations, view.seed.value);
    },
    readShapes: async (entities, track) =>
      entities.flatMap(({ handle, cell }) => {
        const name = cell === null ? null : view.cells[cell].name;
        const found = view.builder.entityRecords(handle, name === null ? null : { key: name, records: cells.get(name)! });
        if (found !== null && track && name !== null) view.saves.loaded(handle, { cell: name, entity: true, primitives: 1, box: null });
        return found ?? [];
      }),
    placeNew: (owner, _document, _entities, operations) => {
      for (const operation of operations) {
        if (operation.op !== 'put') continue;
        view.saves.placed(operation.handle, { cell: `${owner}:0:0:0`, entity: typeof operation.record['$k'] === 'number', primitives: 1, box: null });
      }
    },
    cellRecords: async (name) => cells.get(name) ?? [],
    cellText: async (name) => (cells.get(name) ?? []).map((record) => JSON.stringify(record)).join('\n'),
    post: (message) => posted.push(message),
  };
}
