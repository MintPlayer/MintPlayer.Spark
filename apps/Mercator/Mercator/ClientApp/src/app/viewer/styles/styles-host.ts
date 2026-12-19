import type { ClipboardPayload, Command, CurrentBlock, Entity, Operation, RecordObject, CadDocument } from '@mintplayer/mercator-cad';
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
  /** What the page was told of the libraries' copies in the drawing, as a signature. */
  copiesSent: string;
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
  /** The cell's lines as text, for who needs only a few of its records. */
  cellText(name: string): Promise<string>;
  post(message: ViewResponse, transfer?: Transferable[]): void;
  /** Draws the cells that hold texts again (annotation PRD D2): a text style changed, or a font arrived. */
  relayout?(): Promise<void>;
  /** A document for a plan to change: the head, the blocks, and the cells of the layouts `owner` and of these handles (annotation PRD D9, M5). */
  freshDocument?(owner: string | readonly string[] | null, handles: readonly string[]): Promise<CadDocument>;
  /**
   * The records with these handles that a plan read from the cells of the blocks `owners` (`freshDocument`), noted for the save with the
   * cell each is in, as a selected entity's are (annotation PRD D38). A handle the session has placed already, or no such cell holds, is left.
   */
  placeLoaded?(owners: readonly string[], handles: readonly string[]): Promise<void>;
  /**
   * A new entity of a plan's document measured as a save measures one (`placeNew`): its primitives and box. A later session measures
   * what it reads (`noteLoaded`) and takes that off its cell when the entity goes, so a count of 1 made the cell's count negative, and
   * the server refused the save (annotation PRD D41).
   */
  measure?(document: CadDocument, entity: Entity): { primitives: number; box: [number, number, number, number] | null };
  /** The clipboard's paste of a payload into the layout `owner`, as one command of its own (a sheet's template or copy). */
  pasteInto?(payload: ClipboardPayload, owner: string, name: string): Promise<void>;
  /**
   * The head rows and blocks a payload names that the drawing lacks, made and put in the document, as a paste makes them, without its
   * shapes: a PCB design's copy of a component makes its blocks this way (PCB PRD §5.5 C3). The command is the caller's to record.
   * The drawing's blocks in `redefine` (by upper-cased name) take the payload's definition of the same name instead: an update from
   * the library (PCB followups PRD D3).
   */
  payloadBlocks?(payload: ClipboardPayload, name: string, redefine?: ReadonlyMap<string, CurrentBlock>): Command;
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

type RootRecords = ReadonlyMap<string, RecordObject>;

/** What the drawing as a whole keeps of Mercator's is in these records: its root dictionary, and the XRecords in it. */
export const rootRecords = (view: Opened): RootRecords => new Map([...view.groupRecords, ...view.linkRecords]);

/**
 * The command that changes one of those XRecords, as `make` builds it, its records placed in the head. Empty when there is nothing
 * to change, and for a drawing without a dictionary of its own, which another program wrote: that one can't keep any.
 */
export function rootCommand(view: Opened, name: string, make: (records: RootRecords, root: readonly [string, RecordObject], handle: () => number) => Command | null): Command {
  const root = view.groupRecords.get(view.rootHandle);
  if (root === undefined) return emptyCommand(name);
  let taken: string | null = null;
  const take = (): number => {
    const handle = view.seed.take();
    taken = hexOf(handle);
    return handle;
  };
  const command = make(rootRecords(view), [view.rootHandle, root], take);
  if (command === null) return emptyCommand(name);
  for (const { handle } of command.operations) {
    if (handle === undefined) continue;
    if (handle === taken) view.saves.placed(handle, HEAD_PLACE);
    else view.saves.loaded(handle, HEAD_PLACE);
  }
  return command;
}
