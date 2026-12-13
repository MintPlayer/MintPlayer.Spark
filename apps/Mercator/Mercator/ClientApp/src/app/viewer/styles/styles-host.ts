import type { Command, Entity, Operation, RecordObject, CadDocument } from '@mintplayer/mercator-cad';
import type { SelectedEntity } from '@mintplayer/mercator-snap';
import type { Opened } from '../view.worker';
import type { ViewResponse } from '../view.protocol';
import type { SymbolInstanceData } from './styles-protocol';

// What the styles work of the worker (apply items, symbol commands, the drawing's scale, symbol instances) needs of
// view.worker.ts: its state (`StylesState`, kept on `Opened.styles`) and the few of its functions it cannot import,
// as `StylesHost`. The worker builds the host once per command.

/** The head records of a saved edit with no cell (the tables, the block records). */
export const HEAD_PLACE = { cell: null, entity: false, primitives: 0, box: null } as const;

/** The styles' state of an opened drawing. */
export interface StylesState {
  /** The drawing's scale, 1:n (D29), as the records have it now. */
  scale: number;
  /** The header's `$INSUNITS` as it stands (line tools PRD D23): 0 is Unitless, read as metres. */
  insUnits: number;
  /** The head records the scale lives in (dictionaries, the CANNOSCALE variable, the SCALE list), by handle. */
  scaleRecords: Map<string, RecordObject>;
  /** The head's tables by handle that style commands add to and change: the block table and the APPID table. */
  tables: Map<string, RecordObject>;
  /** The APPID table's records' names by handle: `withRecordKeyValues` refers to the table's record. */
  appIds: Map<string, string>;
  /** The block table's handle. */
  blockTable: string;
  /** The INSERTs of print-size symbol blocks known so far, by handle (D31). */
  instances: Map<string, SymbolInstanceData>;
  /** What the page was told of each symbol block, by block handle, as a signature: a changed one is sent again. */
  blocksSent: Map<string, string>;
}

/** The worker's functions the styles code calls. */
export interface StylesHost {
  readonly view: Opened;
  recorded(command: Command): Command;
  /** Puts a command's records in the open document ahead of the command they are part of, which looks them up there. */
  prepare(command: Command): void;
  /** The command with the planes that name what it changed following it (styles PRD D35), in the same command. */
  associated(owner: string, command: Command): Promise<Command>;
  applyEdit(operations: readonly Operation[], owners: readonly string[], started: number, refused?: readonly string[], said?: readonly string[]): Promise<void>;
  readShapes(entities: readonly SelectedEntity[], track: boolean): Promise<{ entity: Entity; records: [string, RecordObject][] }[]>;
  placeNew(owner: string, document: CadDocument, entities: readonly Entity[], operations: readonly Operation[]): void;
  /** The cell's records, as the server has them now. */
  cellRecords(name: string): Promise<[string, RecordObject][]>;
  post(message: ViewResponse, transfer?: Transferable[]): void;
}

/** One command after another: the second's operations follow the first's, the inverses run in reverse. */
export const joined = (first: Command, second: Command): Command => ({
  name: first.name,
  operations: [...first.operations, ...second.operations],
  inverses: [...second.inverses, ...first.inverses],
});

/** The empty command a composition starts from. */
export const emptyCommand = (name: string): Command => ({ name, operations: [], inverses: [] });

export const hexOf = (handle: number): string => handle.toString(16).toUpperCase();
