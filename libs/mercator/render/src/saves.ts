import type { Operation, RecordObject } from '@mintplayer/mercator-cad';
import { CellPlacement, type CellNode } from './cells';

// Saving edits (docs/mercator_PRD.md §5.36, M4b): the session's operations go to the server as `PATCH …/content`
// (§5.14), each record in its cell, with the numbers of every cell the save touches. The server never parses a record,
// so the editor states them.

type Box = [number, number, number, number];

/** The most operations one save sends: the server's `MercatorQuotas.MaxOpsPerSave`. */
export const MAX_OPS_PER_SAVE = 10_000;

/**
 * The most bytes of records one save sends, estimated by their JSON: under the server's 32 MiB limit on a save's body
 * (`ContentSave`), so a large paste goes in several saves (docs/mercator_shortcuts_PRD.md D34). One record larger than it
 * still goes alone.
 */
export const MAX_BYTES_PER_SAVE = 24 * 1024 * 1024;

/** A cell's numbers in the drawing's index: what a save states again for each cell it touches. */
export interface CellNumbers {
  cell: string;
  entities: number;
  primitives: number;
  box: Box | null;
}

/**
 * Where a record the session made is saved: its cell (null for the head), whether it is an entity, what it draws, and
 * its box. A record that travels with an entity goes to the entity's cell and counts nothing.
 */
export interface RecordPlace {
  cell: string | null;
  entity: boolean;
  primitives: number;
  box: Box | null;
}

/** A save's operation on the wire. */
export type SaveOp =
  | { op: 'upsert'; handle: string; cell: string | null; value: RecordObject }
  | { op: 'delete'; handle: string; cell: string | null }
  | { op: 'head'; value: unknown };

/** One save: the version it starts from, its operations, the touched cells' numbers after it, and the drawing's entities. */
export interface SaveBatch {
  version: number;
  ops: SaveOp[];
  cells: CellNumbers[];
  entityCount: number;
}

/** A save another tab made, as the live channel tells it. */
export interface RemoteSave {
  version: number;
  ops: readonly SaveOp[];
  cells: readonly CellNumbers[];
  entityCount: number | null;
}

/** What a save that went through changed (§5.36): the cells its operations named, and the boxes of their records. */
export interface SavedChange {
  version: number;
  cells: string[];
  boxes: Box[];
}

interface Flight {
  operations: Map<string, Operation>;
  numbers: Map<string, CellNumbers>;
  entities: number;
  seed: number;
  added: string[];
  removed: string[];
  cells: Set<string>;
  boxes: Box[];
  /** The former boxes it took, which a failure gives back. */
  former: Map<string, Box[]>;
  /** Whether it carries a header change (styles PRD D29, D37), which a failure gives back. */
  head: boolean;
}

const nodeOfName = (name: string): { owner: string; node: CellNode } | null => {
  const parts = name.split(':');
  if (parts.length !== 4) return null;
  return { owner: parts[0], node: { level: Number(parts[1]), ix: Number(parts[2]), iy: Number(parts[3]) } };
};

const union = (a: Box | null, b: Box | null): Box | null =>
  a === null ? (b === null ? null : [...b]) : b === null ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

const sameBox = (a: Box | null, b: Box | null): boolean =>
  a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3]);

// Whether `inner` lies within `outer`: a cell's box that already holds a record's needs no growing.
const within = (inner: Box, outer: Box | null): boolean =>
  outer !== null && inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];

/**
 * What the session has not saved yet, and what a save sends (§5.36): the last operation per record, in the order the
 * records were first touched; the cells of the records it made; the numbers of the cells as the server has them.
 *
 * A record removed before it was ever saved sends nothing. A removal takes the entity's count and primitives off its
 * cell, but not its box: the editor may not hold the whole cell, and a box too large only costs a cell load.
 */
export class EditSaves {
  /** The content version the next save starts from. */
  version: number;
  private readonly numbers = new Map<string, CellNumbers>();
  private readonly placements = new Map<string, CellPlacement>();
  private readonly places = new Map<string, RecordPlace>();
  private readonly onServer = new Set<string>();
  // The cells of the records other tabs saved, by handle (§5.37): where this tab finds them when a command changes one.
  private readonly serverCells = new Map<string, string | null>();
  // The boxes a record had before a transform moved it, since its last save (M5b): the rasters there change too.
  private readonly former = new Map<string, Box[]>();
  private pending = new Map<string, Operation>();
  private flight: Flight | null = null;
  private entities = 0;
  private seed: number;
  private savedSeed: number;
  // A command changed the header (the drawing's scale, its user coordinate systems: styles PRD D29, D37). The header is
  // the head's, so the next save sends the head, as it does when the handle seed moved.
  private headChanged = false;

  constructor(index: { version: number; cells: readonly CellNumbers[] }, seed: number) {
    this.version = index.version;
    this.seed = this.savedSeed = seed;
    for (const cell of index.cells) {
      this.noteCell(cell);
      this.entities += cell.entities;
    }
  }

  /** The cell a new entity of a layout (its block record's handle) goes to; the next one nearby joins it. */
  cellFor(owner: string, box: Box | null): string {
    const placement = this.placementOf(owner);
    const node = box === null ? placement.place(NaN, NaN, NaN, NaN) : placement.place(box[0], box[1], box[2], box[3]);
    placement.add(node);
    return `${owner}:${node.level}:${node.ix}:${node.iy}`;
  }

  /** Where a record the session made is saved. */
  placed(handle: string, place: RecordPlace): void {
    this.places.set(handle, place);
  }

  /**
   * A record loaded from the server that a command changes (§5.37): it is saved to the cell it came from, and is on
   * the server, so removing it deletes it. A record the session already places keeps its place.
   */
  loaded(handle: string, place: RecordPlace): void {
    if (this.places.has(handle)) return;
    this.places.set(handle, place);
    this.onServer.add(handle);
  }

  /**
   * A record the session holds a place for has a new box (§5.37, M5b: a transform, or its undo). The next save redraws
   * the rasters over the box it had too, and grows its cell to the new one. A record without a place changes nothing.
   */
  reshaped(handle: string, box: Box | null): void {
    const place = this.places.get(handle);
    if (place === undefined || sameBox(place.box, box)) return;
    if (place.box !== null) {
      let former = this.former.get(handle);
      if (former === undefined) this.former.set(handle, (former = []));
      former.push([...place.box]);
    }
    this.places.set(handle, { ...place, box: box === null ? null : [...box] });
  }

  /** The cell a record is saved to, as far as the session knows: null for the head, undefined when it doesn't know. */
  cellOf(handle: string): string | null | undefined {
    const place = this.places.get(handle);
    return place === undefined ? this.serverCells.get(handle) : place.cell;
  }

  /** Operations the session applied (a command, an undo, a redo), and the header's handle seed after them. */
  note(operations: readonly Operation[], seed: number): void {
    for (const operation of operations) {
      if (operation.op === 'header') {
        this.headChanged = true;
        continue;
      }
      this.pending.delete(operation.handle);
      this.pending.set(operation.handle, operation);
    }
    this.seed = seed;
  }

  /** Whether there are edits not saved, or on their way. */
  get unsaved(): boolean {
    return this.pending.size > 0 || this.headChanged || this.flight !== null;
  }

  /** Whether a save is on its way. */
  get saving(): boolean {
    return this.flight !== null;
  }

  /**
   * The next save, or null when nothing waits or a save is on its way. `head` gives the head's own members with the
   * handle seed, sent when the seed moved. The edits are on their way until `saved` or `failed`.
   *
   * A save sends at most `max` operations (the server's `MaxOpsPerSave`, §5.37), the head among them: a larger edit
   * goes in several saves, one after another, and the head goes with the first.
   */
  take(head: (seed: number) => unknown, max = MAX_OPS_PER_SAVE, maxBytes = MAX_BYTES_PER_SAVE): SaveBatch | null {
    if (this.flight !== null || (this.pending.size === 0 && !this.headChanged)) return null;
    const sendsHead = this.seed !== this.savedSeed || this.headChanged;
    const room = Math.max(1, sendsHead ? max - 1 : max);
    const taken = new Map<string, Operation>();
    const ops: SaveOp[] = [];
    const numbers = new Map<string, CellNumbers>();
    const numbersOf = (cell: string): CellNumbers => {
      let n = numbers.get(cell);
      if (n === undefined) {
        const saved = this.numbers.get(cell);
        n = saved === undefined ? { cell, entities: 0, primitives: 0, box: null } : { ...saved, box: saved.box === null ? null : [...saved.box] };
        numbers.set(cell, n);
      }
      return n;
    };
    let entities = this.entities;
    const added: string[] = [];
    const removed: string[] = [];
    const cells = new Set<string>();
    const boxes: Box[] = [];
    const former = new Map<string, Box[]>();
    // The cells the operations name, and the boxes the rasters are redrawn over: the record's, and those it had before
    // a transform moved it (M5b).
    const changed = (handle: string, place: RecordPlace) => {
      if (place.cell !== null) cells.add(place.cell);
      if (place.box !== null) boxes.push([...place.box]);
      const had = this.former.get(handle);
      if (had === undefined) return;
      for (const box of had) boxes.push([...box]);
      former.set(handle, had);
      this.former.delete(handle);
    };
    let bytes = 0;
    for (const [handle, operation] of this.pending) {
      // A save also stops at about `maxBytes` of records (D34).
      if (ops.length >= room || (ops.length > 0 && bytes >= maxBytes)) break;
      taken.set(handle, operation);
      const place = this.places.get(handle);
      if (place === undefined) throw new Error(`The record ${handle} has no place to be saved in.`);
      const counted = place.cell !== null;
      if (operation.op === 'put') {
        ops.push({ op: 'upsert', handle, cell: place.cell, value: operation.record });
        bytes += JSON.stringify(operation.record).length;
        changed(handle, place);
        if (!this.onServer.has(handle)) {
          added.push(handle);
          if (counted) {
            const n = numbersOf(place.cell!);
            if (place.entity) n.entities++;
            n.primitives += place.primitives;
            n.box = union(n.box, place.box);
          }
          if (place.entity) entities++;
        } else if (counted && place.box !== null && !within(place.box, numbers.get(place.cell!)?.box ?? this.numbers.get(place.cell!)?.box ?? null)) {
          // A record of the server's moved out of its cell's box: the box grows to it (§5.37).
          const n = numbersOf(place.cell!);
          n.box = union(n.box, place.box);
        }
        continue;
      }
      // Never saved: there is nothing to delete.
      if (!this.onServer.has(handle)) continue;
      ops.push({ op: 'delete', handle, cell: place.cell });
      changed(handle, place);
      removed.push(handle);
      if (counted) {
        const n = numbersOf(place.cell!);
        if (place.entity) n.entities--;
        n.primitives -= place.primitives;
      }
      if (place.entity) entities--;
    }
    for (const handle of taken.keys()) this.pending.delete(handle);
    // Only removals of records never saved, and no header change: nothing to send.
    if (ops.length === 0 && !this.headChanged) return null;
    if (sendsHead) ops.push({ op: 'head', value: head(this.seed) });
    const headTaken = this.headChanged;
    this.headChanged = false;
    this.flight = { operations: taken, numbers, entities, seed: this.seed, added, removed, cells, boxes, former, head: headTaken };
    return { version: this.version, ops, cells: [...numbers.values()], entityCount: entities };
  }

  /** The save on its way went through, giving the content this version; what it changed, or null with none on its way. */
  saved(version: number): SavedChange | null {
    const flight = this.flight;
    if (flight === null) return null;
    this.flight = null;
    for (const n of flight.numbers.values()) this.numbers.set(n.cell, n);
    this.entities = flight.entities;
    this.savedSeed = flight.seed;
    this.version = version;
    for (const handle of flight.added) this.onServer.add(handle);
    for (const handle of flight.removed) this.onServer.delete(handle);
    return { version, cells: [...flight.cells], boxes: flight.boxes };
  }

  /** A layout's cells as the server has them (by its block record's handle), the ones a save left empty gone. */
  cellsOf(owner: string): CellNumbers[] {
    const prefix = `${owner}:`;
    return [...this.numbers.values()].filter((n) => n.cell.startsWith(prefix) && n.entities > 0);
  }

  /** The save on its way failed: its edits wait again, under any made since. */
  failed(): void {
    const flight = this.flight;
    if (flight === null) return;
    this.flight = null;
    const merged = new Map(flight.operations);
    for (const [handle, operation] of this.pending) {
      merged.delete(handle);
      merged.set(handle, operation);
    }
    this.pending = merged;
    if (flight.head) this.headChanged = true;
    for (const [handle, boxes] of flight.former) this.former.set(handle, [...boxes, ...(this.former.get(handle) ?? [])]);
  }

  /** Another tab's save (§5.36): its version, its cells' numbers, and its cells in the trees. */
  remote(save: RemoteSave): void {
    this.version = Math.max(this.version, save.version);
    // A state without a box leaves the cell's box as it was, as the server does.
    for (const cell of save.cells) this.noteCell({ ...cell, box: cell.box ?? this.numbers.get(cell.cell)?.box ?? null });
    for (const op of save.ops) {
      if (op.op === 'head') continue;
      if (op.op === 'upsert') {
        this.onServer.add(op.handle);
        this.serverCells.set(op.handle, op.cell);
      } else {
        this.onServer.delete(op.handle);
        this.serverCells.delete(op.handle);
      }
      if (op.cell === null) continue;
      const named = nodeOfName(op.cell);
      if (named !== null) this.placementOf(named.owner).add(named.node);
    }
    if (save.entityCount !== null) this.entities = save.entityCount;
  }

  private noteCell(cell: CellNumbers): void {
    this.numbers.set(cell.cell, { ...cell, box: cell.box === null ? null : [...cell.box] });
    const named = nodeOfName(cell.cell);
    if (named !== null) this.placementOf(named.owner).add(named.node);
  }

  private placementOf(owner: string): CellPlacement {
    let placement = this.placements.get(owner);
    if (placement === undefined) this.placements.set(owner, (placement = new CellPlacement([])));
    return placement;
  }
}
