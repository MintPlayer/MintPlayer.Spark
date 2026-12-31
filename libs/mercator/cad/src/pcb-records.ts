import type { Command, Operation } from './edits';
import type { RecordObject, RecordValue } from './records';

// How the records keep a PCB design (docs/mercator_multi_board_PRD.md D40, S11). In memory a design is one object in the header
// (`CadHeader.pcb`). A header is saved as a whole, so two tabs that each changed a net, or a net and a board, took each other's change
// away. In the records every net, component, implementation, board and model text is therefore a record of its own, as a shape is: what saves,
// undoes, shares and restores records needs to know nothing of it. The header keeps what is left: the kind, the grid, the net classes.
//
// Such a record has no CadObject, so no real handle. Its key looks like one, as the server only takes handles: `1F`, a digit for what it
// is and its id, fourteen digits together. No drawing reaches that far (a handle is a counter), and it still fits a JavaScript number.

const PIECES = [
  { member: 'nets', digit: '1' },
  { member: 'components', digit: '2' },
  { member: 'implementations', digit: '3' },
  { member: 'boards', digit: '4' },
  { member: 'models', digit: '5' },
] as const;

/** The lists of a design whose items are records of their own. */
export type DesignPieceMember = (typeof PIECES)[number]['member'];

export const DESIGN_PIECE_MEMBERS: readonly DesignPieceMember[] = PIECES.map(({ member }) => member);

const PIECE_KEY = /^1F[1-5][0-9A-F]{11}$/;

/** Whether a record is an item of a design's list: it has a key of its own range, and no object with a handle. */
export const isDesignPiece = (handle: string): boolean => handle.length === 14 && PIECE_KEY.test(handle);

/** The list of the design a record belongs in. */
export const designPieceMember = (handle: string): DesignPieceMember => PIECES.find(({ digit }) => digit === handle[2])!.member;

const keyOf = (digit: string, id: number): string => `1F${digit}${id.toString(16).toUpperCase().padStart(11, '0')}`;

const isDesign = (value: RecordValue | undefined): value is RecordObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value) && value['kind'] === 'Design';

/** A design's stored value as its records: what the header keeps, and each item by its key. */
function splitDesign(design: RecordObject): { base: RecordObject; pieces: Map<string, RecordObject> } {
  const base: RecordObject = { ...design };
  const pieces = new Map<string, RecordObject>();
  for (const { member, digit } of PIECES) {
    const items = base[member];
    delete base[member];
    if (!Array.isArray(items)) continue;
    for (const item of items as RecordObject[]) {
      const key = keyOf(digit, typeof item['id'] === 'number' ? item['id'] : 0);
      if (pieces.has(key)) throw new Error(`The design has two ${member} with the id ${String(item['id'] ?? 0)}.`);
      pieces.set(key, item);
    }
  }
  return { base, pieces };
}

const holdsPieces = (design: RecordObject): boolean => PIECES.some(({ member }) => Array.isArray(design[member]));

/**
 * The head's document record with a design's items taken out of its header, and those items by key. Null when there is nothing to take
 * out: no design, or one whose items are records already.
 */
export function splitDesignHead(document: RecordObject): { document: RecordObject; pieces: Map<string, RecordObject> } | null {
  const header = document['header'] as RecordObject | undefined;
  const design = header?.['pcb'];
  if (!isDesign(design) || !holdsPieces(design)) return null;
  const { base, pieces } = splitDesign(design);
  return { document: { ...document, header: { ...header!, pcb: base } }, pieces };
}

/** A design as its records stand: its header value, and its items by key. */
export interface DesignRecords {
  readonly base: RecordObject | undefined;
  readonly pieces: ReadonlyMap<string, RecordObject>;
}

const same = (a: RecordValue | undefined, b: RecordValue | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * A command that changes the design, as the records need it. Whoever builds a command states the design whole, in a header operation, and
 * several steps of one command may each do so; the last one holds. Here that becomes an operation on each record that differs from the
 * design as it is `stored`, with its inverse. Any other command comes back as it is, one that already states the design by its records too. When
 * it does both, the whole design holds: it has what the records said.
 */
export function designCommandAsRecords(command: Command, stored: DesignRecords): Command {
  let design: RecordObject | null = null;
  for (const operation of command.operations) {
    const value = operation.op === 'header' ? operation.set['pcb'] : undefined;
    if (isDesign(value) && holdsPieces(value)) design = value;
  }
  if (design === null) return command;
  const { base, pieces } = splitDesign(design);
  const operations = withoutDesign(command.operations);
  const inverses = withoutDesign(command.inverses);
  if (!same(base, stored.base)) {
    operations.push({ op: 'header', set: { pcb: base }, unset: [] });
    inverses.push(stored.base === undefined ? { op: 'header', set: {}, unset: ['pcb'] } : { op: 'header', set: { pcb: stored.base }, unset: [] });
  }
  for (const [handle, record] of pieces) {
    const before = stored.pieces.get(handle);
    if (same(record, before)) continue;
    operations.push({ op: 'put', handle, record });
    inverses.push(before === undefined ? { op: 'remove', handle } : { op: 'put', handle, record: before });
  }
  for (const [handle, record] of stored.pieces) {
    if (pieces.has(handle)) continue;
    operations.push({ op: 'remove', handle });
    inverses.push({ op: 'put', handle, record });
  }
  return { ...command, operations, inverses };
}

function withoutDesign(operations: readonly Operation[]): Operation[] {
  return operations.flatMap((operation): Operation[] => {
    if (operation.op !== 'header') return isDesignPiece(operation.handle) ? [] : [operation];
    const { pcb: _, ...set } = operation.set;
    const unset = operation.unset.filter((member) => member !== 'pcb');
    return Object.keys(set).length + unset.length === 0 ? [] : [{ op: 'header', set, unset }];
  });
}

// The members a board took over from the design.
const BOARD_MEMBERS = ['rules', 'stackup', 'fab', 'frozen', 'links'] as const;

/**
 * A design of before it had boards (multi-board PRD D2, D39), in place: it becomes one implementation with one board, in model space,
 * which takes over what the design held of it. The design's check markers go with the board too; each check reads only its own. `typed`
 * gives an object the mark of its class where the form of the file wants one. A design that has boards is left as it is.
 */
export function designWithBoards(design: { [member: string]: RecordValue }, copperLayers: number, typed: (type: string) => { [member: string]: RecordValue }): void {
  if (design['kind'] !== 'Design' || Array.isArray(design['boards'])) return;
  let id = typeof design['nextId'] === 'number' ? design['nextId'] : 1;
  const board: { [member: string]: RecordValue } = { ...typed('PcbBoard'), id: id++, copperLayers };
  for (const member of BOARD_MEMBERS) {
    if (design[member] !== undefined) board[member] = design[member];
    delete design[member];
  }
  if (design['exclusions'] !== undefined) board['exclusions'] = design['exclusions'];
  design['boards'] = [board];
  design['implementations'] = [{ ...typed('PcbImplementation'), id: id++, boards: [board['id']] }];
  design['nextId'] = id;
}
