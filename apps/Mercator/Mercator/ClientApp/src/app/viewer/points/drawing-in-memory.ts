import {
  blockPaperSpaceName,
  EditHistory,
  fromRecords,
  HandleSeed,
  headerWith,
  toRecords,
  type CadDocument,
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

// A drawing that isn't open in the editor, as the worker's commands take one (docs/mercator_field_data_PRD.md D14). Upload fills a new drawing
// with a survey through it, so the points and lines are what the import window draws in an open drawing. The specs use it too.

/** The worker's side of a drawing that is in memory alone, and what was done to it. */
export interface DrawingInMemory extends StylesHost {
  /** The commands that were applied, one entry per undo. */
  readonly applied: Command[];
  readonly posted: ViewResponse[];
  /** Operations that are no edit of this tab's: another one saved them. */
  take(operations: readonly Operation[]): void;
}

export type CellRecords = [string, RecordObject][];

/** A document that is already made, a template say, as a drawing in memory. `model` is the handle to name as the owner of new shapes. */
export function documentInMemory(document: CadDocument): { host: DrawingInMemory; model: string } {
  const model = hexOf(document.modelSpace()!.handle);
  const sheets = document.blockRecords.entries().filter(({ name }) => name.toLowerCase().startsWith(blockPaperSpaceName.toLowerCase()));
  const all = toRecords(document);
  const layouts = [model, ...sheets.map(({ handle }) => hexOf(handle))];
  return { host: drawingInMemory({ schema: all.schema, document: all.document, records: all.records }, new Map(), document.header.handleSeed, layouts, hexOf(document.rootDictionary!.handle)), model };
}

/** The document of a drawing in memory whose shapes were all drawn in it: what is written to a file. */
export function documentOfMemory({ view }: DrawingInMemory): CadDocument {
  const { head, blocks } = view.builder.currentRecords();
  const document = fromRecords({ ...head, records: new Map([...head.records, ...blocks]) });
  // The header's seed is the one it began with: what was drawn has the handles after it.
  document.header.handleSeed = view.seed.take();
  return document;
}

/**
 * A drawing in memory with this head and these cells. `layouts` are the handles of its layouts, the model space first, and `root` that of the
 * dictionary in which it keeps what is of the whole drawing.
 */
export function drawingInMemory(head: CadRecords, cells: ReadonlyMap<string, CellRecords>, seed: number, layouts: readonly string[], root: string): DrawingInMemory {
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
    // No font is read here: a text is as wide as the estimate says.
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
