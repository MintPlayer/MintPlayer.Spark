import { boardOfOwner, designPieceMember, isDesignPiece, referenceKey, type CadDocument, type Command, type Operation, type PcbBoard, type RecordObject } from '@mintplayer/mercator-cad';
import type { SaveOp } from '@mintplayer/mercator-render';
import { isPcbDesign } from '@mintplayer/mercator-snap';
import type { Opened } from '../view.worker';

// The parts of a drawing that tabs edit at the same time (docs/mercator_multi_board_PRD.md D40, §8.2). A PCB design has one for its schematic
// (the sheets, the nets, the components, the implementations) and one for each board; any other drawing is one part. A tab changes what it
// holds. The rest of the head (layers, styles, blocks' tables) is no part: what two tabs add to it is joined (`overtake`).

/** The whole drawing: every drawing that is no design. Who holds it holds every part. */
export const WHOLE = '';
/** A design's schematic, with what belongs to no board. */
export const SCHEMATIC = 's';

export const partOfBoard = (board: number): string => `b${board}`;

/** A command would change parts that another tab holds. Nothing of it is done then. */
export class PartNeeded extends Error {
  constructor(readonly parts: readonly string[]) {
    super(`Another tab is editing ${parts.join(', ')}.`);
  }
}

const ownerOfCell = (cell: string): string => cell.split(':')[0];

/** The record each operation leaves, by handle; null where it takes one away. */
function finalRecords(operations: readonly Operation[]): Map<string, RecordObject | null> {
  const records = new Map<string, RecordObject | null>();
  for (const operation of operations) if (operation.op !== 'header') records.set(operation.handle, operation.op === 'put' ? operation.record : null);
  return records;
}

/** The part of a space: a board, else a sheet. */
function partOfSpace(document: CadDocument, owner: string): string {
  const board = boardOfOwner(document, owner);
  return board === null ? SCHEMATIC : partOfBoard(board.id);
}

const partOfPiece = (handle: string): string => (designPieceMember(handle) === 'boards' ? partOfBoard(Number.parseInt(handle.slice(3), 16)) : SCHEMATIC);

/**
 * The parts that operations change, before they are applied; `opposite` are the operations that take them back. What they make new (a board, a
 * block) is nobody's yet, and neither is a block that Mercator numbers itself (`*D4`), which goes with the one shape that shows it.
 */
export function partsOf(view: Opened, operations: readonly Operation[], opposite: readonly Operation[]): Set<string> {
  const { document } = view.builder.entities([]);
  if (!isPcbDesign(document)) return new Set([WHOLE]);
  const parts = new Set<string>();
  const before = finalRecords(opposite);
  const isNew = (handle: string): boolean => before.get(handle) === null;
  const known = new Map<string, string | null>();
  const ofBlock = (owner: string): string | null => {
    if (!known.has(owner)) known.set(owner, partOfBlock(owner));
    return known.get(owner)!;
  };
  const partOfBlock = (owner: string): string | null => {
    if (isNew(owner)) return null;
    if (view.layoutOwners.includes(owner)) return partOfSpace(document, owner);
    const block = document.blockRecords.entries().find((record) => record.handle === Number.parseInt(owner, 16));
    return block === undefined || block.name.startsWith('*') ? null : SCHEMATIC;
  };
  for (const operation of operations) {
    if (operation.op === 'header') {
      if ('pcb' in operation.set || operation.unset.includes('pcb')) parts.add(SCHEMATIC);
      continue;
    }
    const { handle } = operation;
    if (isDesignPiece(handle)) {
      if (!isNew(handle)) parts.add(partOfPiece(handle));
      else if (designPieceMember(handle) !== 'boards') parts.add(SCHEMATIC);
      continue;
    }
    const cell = view.saves.cellOf(handle);
    const record = operation.op === 'put' ? operation.record : (before.get(handle) ?? undefined);
    // What travels with an entity (an attribute, a corner) is where the entity is, which is in the same command.
    const owner = typeof cell === 'string' ? ownerOfCell(cell) : typeof record?.['$k'] === 'number' ? referenceKey(record['owner']) : undefined;
    if (owner !== undefined) {
      const part = ofBlock(owner);
      if (part !== null) parts.add(part);
    } else if (!isNew(handle) && (record?.$t === 'Layout' || (record?.$t === 'BlockRecord' && !String(record['name']).startsWith('*')))) parts.add(SCHEMATIC);
  }
  return parts;
}

/** The parts that another tab's save changed. */
export function partsOfSave(view: Opened, ops: readonly SaveOp[]): Set<string> {
  const { document } = view.builder.entities([]);
  if (!isPcbDesign(document)) return new Set([WHOLE]);
  const parts = new Set<string>();
  for (const op of ops) {
    if (op.op === 'head') continue;
    const owner = op.cell === null ? null : ownerOfCell(op.cell);
    // The space of a board that came with the save is not known here yet, and nothing of this tab is in it.
    if (owner !== null && view.layoutOwners.includes(owner)) parts.add(partOfSpace(document, owner));
    else if (isDesignPiece(op.handle)) parts.add(partOfPiece(op.handle));
  }
  return parts;
}

/** Which parts of the drawing this tab holds, and which of them it has changed since the last save. */
export class EditParts {
  // Until the page says otherwise the tab is alone: every drawing that is opened without another tab.
  private readonly held = new Set<string>([WHOLE]);
  private changed = new Set<string>();
  private sent = new Set<string>();
  /** Whether another tab has saved something since this one opened the drawing: an undo may then go back past that. */
  shared = false;
  /** What the running command put in the open document ahead of itself (`StylesHost.prepare`). */
  readonly ahead: Command[] = [];

  holds(part: string): boolean {
    return this.held.has(WHOLE) || this.held.has(part);
  }

  /** Whether the sync leaves a board as it is: it is frozen (D4), or another tab holds it and brings it in step itself. */
  leavesAlone(board: PcbBoard): boolean {
    return board.frozen || !this.holds(partOfBoard(board.id));
  }

  /** The page's news: parts this tab has from now on, and parts it no longer has. */
  change(held: readonly string[], lost: readonly string[]): void {
    for (const part of lost) this.held.delete(part);
    for (const part of held) this.held.add(part);
  }

  /** Throws `PartNeeded` when operations change what another tab holds. They are this tab's otherwise, for its next save. */
  claim(view: Opened, operations: readonly Operation[], opposite: readonly Operation[]): void {
    const parts = partsOf(view, operations, opposite);
    const missing = [...parts].filter((part) => !this.holds(part));
    if (missing.length > 0) throw new PartNeeded(missing);
    for (const part of parts) this.changed.add(part);
    // A board that the command makes is this tab's: the page asks for it when it sees the board.
    for (const operation of operations) if (operation.op === 'put' && isDesignPiece(operation.handle) && designPieceMember(operation.handle) === 'boards') this.held.add(partOfPiece(operation.handle));
  }

  /** A command goes into the history, if this tab may do it. */
  record(view: Opened, command: Command): void {
    this.claim(view, command.operations, command.inverses);
    this.ahead.length = 0;
    view.history.record(command);
  }

  /** The parts the next save states: all that changed and is not saved. One that only adds a layer states any part that is held. */
  take(): string[] {
    for (const part of this.changed) this.sent.add(part);
    this.changed = new Set();
    return this.sent.size > 0 ? [...this.sent] : [...this.held].slice(0, 1);
  }

  /** The save went through; `more` when a large edit has more to send. */
  saved(more: boolean): void {
    if (!more) this.sent = new Set();
  }

  /** Nothing waits: what was changed was taken back before it was saved. */
  settled(): void {
    this.changed = new Set();
    this.sent = new Set();
  }

  /** Whether parts have changes of this tab that are not on the server. */
  waits(parts: ReadonlySet<string>): boolean {
    return [...parts].some((part) => this.changed.has(part) || this.sent.has(part));
  }
}
