import { isSharedList, overtake, putsOn, referenceKey, removedBy, type HeaderOperation, type Operation, type RecordObject } from '@mintplayer/mercator-cad';
import { CellPlacement, ENTRY, type CellNode } from './cells';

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
 * its box. A record that travels with an entity goes to the entity's cell and counts nothing; `with` names that entity, so
 * that one save takes them both.
 */
export interface RecordPlace {
  cell: string | null;
  entity: boolean;
  primitives: number;
  box: Box | null;
  with?: string;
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

/** Two saves' changes as one, whose rasters are then drawn again once. */
export function joinedChange(first: SavedChange | null, next: SavedChange): SavedChange {
  if (first === null) return next;
  return { version: Math.max(first.version, next.version), cells: [...new Set([...first.cells, ...next.cells])], boxes: [...first.boxes, ...next.boxes] };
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
  /** The cells it names because they look different (`redrawn`), which a failure gives back. */
  looks: Map<string, Box[]>;
  /** The header's members whose change it carries (styles PRD D29, D37), which a failure gives back. */
  head: Set<string>;
  /** The cells it may leave too large (`loose`), whose boxes the worker measures before it goes. */
  loose: Set<string>;
}

/** A table or dictionary among these records, as the operation leaves it. */
function noteList(lists: Map<string, RecordObject>, operation: Operation): void {
  if (operation.op === 'remove') lists.delete(operation.handle);
  else if (operation.op === 'put' && isSharedList(operation.record)) lists.set(operation.handle, operation.record);
}

/** A header operation without these members, or none when nothing is left of it. */
function withoutMembers(operation: HeaderOperation, members: ReadonlySet<string>): Operation[] {
  if (members.size === 0) return [operation];
  const set = Object.fromEntries(Object.entries(operation.set).filter(([member]) => !members.has(member)));
  const unset = operation.unset.filter((member) => !members.has(member));
  return Object.keys(set).length + unset.length === 0 ? [] : [{ op: 'header', set, unset }];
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

// Whether `inner` comes within a hundredth of `outer`'s size of one of its sides: only such a record can be what a cell's
// box reaches to, so only its removal can shrink the box. One well inside leaves the box as it is.
const reachesSide = (inner: Box, outer: Box): boolean => {
  const near = 0.01 * Math.max(outer[2] - outer[0], outer[3] - outer[1]);
  return inner[0] <= outer[0] + near || inner[1] <= outer[1] + near || inner[2] >= outer[2] - near || inner[3] >= outer[3] - near;
};

/**
 * What the session has not saved yet, and what a save sends (§5.36): the last operation per record, in the order the
 * records were first touched; the cells of the records it made; the numbers of the cells as the server has them.
 *
 * A record removed before it was ever saved sends nothing. A removal takes the entity's count and primitives off its
 * cell. Its box it cannot take off alone, since the editor may not hold the whole cell: a save that takes out or moves an
 * entity that reached the cell's box names the cell `loose`, the worker measures the cell as the save leaves it, and the
 * box goes with the save (`tightened`). So the box shrinks to what is left, and zoom extents fits the drawing (annotation
 * PRD D32).
 */
export class EditSaves {
  /** The content version the next save starts from. */
  version: number;
  private readonly numbers = new Map<string, CellNumbers>();
  private readonly placements = new Map<string, CellPlacement>();
  private readonly places = new Map<string, RecordPlace>();
  // The records that travel with an entity, by its handle.
  private readonly companions = new Map<string, Set<string>>();
  private readonly onServer = new Set<string>();
  // The boxes a record had before a transform moved it, since its last save (M5b): the rasters there change too.
  private readonly former = new Map<string, Box[]>();
  // The cells that look different without a record of theirs changing, and where: their symbols' definition was replaced.
  private readonly looks = new Map<string, Box[]>();
  private pending = new Map<string, Operation>();
  private flight: Flight | null = null;
  private entities = 0;
  private seed: number;
  private savedSeed: number;
  // The members of the header a command changed (the drawing's scale, its user coordinate systems: styles PRD D29, D37). The header is
  // the head's, so the next save sends the head, as it does when the handle seed moved.
  private headChanged = new Set<string>();
  // The tables and dictionaries, as this tab has them and as the server had them last: what another tab did to one is
  // joined with what this one did (docs/mercator_multi_board_PRD.md §8.2 item 4).
  private readonly lists = new Map<string, RecordObject>();
  private readonly served = new Map<string, RecordObject>();

  /** `head` are the drawing's head records as it was opened, of which the lists are kept. */
  constructor(index: { version: number; cells: readonly CellNumbers[] }, seed: number, head: Iterable<readonly [string, RecordObject]> = []) {
    for (const [handle, record] of head) {
      if (!isSharedList(record)) continue;
      this.lists.set(handle, record);
      this.served.set(handle, record);
    }
    this.version = index.version;
    this.seed = this.savedSeed = seed;
    for (const cell of index.cells) {
      this.noteCell(cell);
      this.entities += cell.entities;
    }
  }

  /** The cell a new entity of a layout (its block record's handle) goes to; the next one nearby joins it. */
  cellFor(owner: string, box: Box | null): string {
    return this.cellsFor(owner, [{ box, bytes: 0 }])[0];
  }

  /**
   * The cells new entities of a layout go to, by their boxes and the bytes of their records: many at once are divided over
   * cells as an import divides them (surveying PRD S2).
   */
  cellsFor(owner: string, added: readonly { box: Box | null; bytes: number }[]): string[] {
    const entries = new Float64Array(added.length * ENTRY);
    added.forEach(({ box, bytes }, i) => entries.set([...(box ?? [NaN, NaN, NaN, NaN]), 0, bytes], i * ENTRY));
    return this.placementOf(owner).placeAll(entries).map((node) => `${owner}:${node.level}:${node.ix}:${node.iy}`);
  }

  /** Where a record the session made is saved. */
  placed(handle: string, place: RecordPlace): void {
    this.places.set(handle, place);
    if (place.with === undefined) return;
    const companions = this.companions.get(place.with);
    if (companions === undefined) this.companions.set(place.with, new Set([handle]));
    else companions.add(handle);
  }

  /**
   * A record loaded from the server that a command changes (§5.37): it is saved to the cell it came from, and is on
   * the server, so removing it deletes it. A record the session already places keeps its place.
   */
  loaded(handle: string, place: RecordPlace): void {
    if (this.places.has(handle)) return;
    this.placed(handle, place);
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

  /**
   * A cell looks different over these boxes although none of its records changed: the definition of a symbol or a line style
   * drawn in it was replaced (library update PRD S4). The next save names the cell, so it gets a new version, no older raster
   * over it is shown, and the rasters over the boxes are drawn again; the cell grows to them.
   */
  redrawn(cell: string, boxes: readonly (Readonly<Box> | null)[]): void {
    let known = this.looks.get(cell);
    if (known === undefined) this.looks.set(cell, (known = []));
    for (const box of boxes) if (box !== null) known.push([...box]);
  }

  /** The cell a record is saved to, as far as the session knows: null for the head, undefined when it doesn't know. */
  cellOf(handle: string): string | null | undefined {
    return this.places.get(handle)?.cell;
  }

  /** Operations the session applied (a command, an undo, a redo), and the header's handle seed after them. */
  note(operations: readonly Operation[], seed: number): void {
    for (const operation of operations) {
      if (operation.op === 'header') {
        for (const member of [...Object.keys(operation.set), ...operation.unset]) this.headChanged.add(member);
        continue;
      }
      if (operation.op === 'put') this.joinOwner(operation.handle, operation.record);
      noteList(this.lists, operation);
      this.pending.delete(operation.handle);
      this.pending.set(operation.handle, operation);
    }
    this.seed = seed;
  }

  /**
   * A command can give an entity records that it had not before: a flat polyline that becomes a 3D one gets a record per corner
   * (docs/mercator_leftovers_PRD.md D36), and a trimmed 3D one new corners. Such a record names the entity as its owner, so it is
   * saved with it. The owner of an entity is its layout's block, which is the head's: that one gets its place from its command.
   */
  private joinOwner(handle: string, record: RecordObject): void {
    if (this.places.has(handle)) return;
    const key = referenceKey(record['owner']);
    const owner = key === undefined ? undefined : this.places.get(key);
    if (key === undefined || owner === undefined || owner.cell === null) return;
    this.placed(handle, { cell: owner.cell, entity: false, primitives: 0, box: null, with: owner.with ?? key });
  }

  /** A table or a dictionary as this tab has it now. */
  listOf(handle: string): RecordObject | undefined {
    return this.lists.get(handle);
  }

  /** Whether there are edits not saved, or on their way. */
  get unsaved(): boolean {
    return this.waits || this.flight !== null;
  }

  /** Whether there are edits for a next save. */
  get waits(): boolean {
    return this.pending.size > 0 || this.headChanged.size > 0;
  }

  /** Whether a save is on its way. */
  get saving(): boolean {
    return this.flight !== null;
  }

  /**
   * The cells the save on its way may leave too large (annotation PRD D32): it takes out, or moves, an entity that came near
   * a side of the cell's box. The worker measures each as the save leaves it and gives the box to `tightened`.
   */
  get loose(): readonly string[] {
    return this.flight === null ? [] : [...this.flight.loose];
  }

  /**
   * A cell of the save on its way, measured as the save leaves it: its box goes with the save, which states the cell's
   * numbers (the batch's `cells` are the save's numbers), and becomes the cell's when the save goes through. Null: nothing
   * left in the cell has a box. A cell the save does not state changes nothing.
   */
  tightened(cell: string, box: Box | null): void {
    const numbers = this.flight?.numbers.get(cell);
    if (numbers !== undefined) numbers.box = box === null ? null : [...box];
  }

  /**
   * The waiting operations in the groups a save may stop between, so the drawing on the server is whole after every save: a
   * tab closed halfway a large edit leaves a drawing that opens. First the head's new and changed records, which the
   * entities after them refer to; then each entity with the records that travel with it (an INSERT names its attributes,
   * and each names the INSERT); last the head's removed records, when nothing refers to them any more.
   */
  private *groups(): Generator<[string, Operation][]> {
    const added: [string, Operation][] = [];
    const removed: [string, Operation][] = [];
    for (const [handle, operation] of this.pending) {
      const place = this.places.get(handle);
      if (place === undefined) throw new Error(`The record ${handle} has no place to be saved in.`);
      if (place.cell === null) (operation.op === 'put' ? added : removed).push([handle, operation]);
    }
    if (added.length > 0) yield added;
    const given = new Set<string>();
    for (const [handle, operation] of this.pending) {
      const place = this.places.get(handle)!;
      if (place.cell === null || given.has(handle)) continue;
      const entity = place.with ?? handle;
      const companions = this.companions.get(entity);
      if (companions === undefined) {
        yield [[handle, operation]];
        continue;
      }
      const group: [string, Operation][] = [];
      for (const member of [entity, ...companions]) {
        const waiting = this.pending.get(member);
        if (waiting === undefined) continue;
        given.add(member);
        group.push([member, waiting]);
      }
      yield group;
    }
    if (removed.length > 0) yield removed;
  }

  /**
   * The next save, or null when nothing waits or a save is on its way. `head` gives the head's own members with the
   * handle seed, sent when the seed moved. The edits are on their way until `saved` or `failed`.
   *
   * A save sends at most `max` operations (the server's `MaxOpsPerSave`, §5.37), the head among them: a larger edit
   * goes in several saves, one after another, and the head goes with the first. A save stops between two `groups`, unless
   * one alone is larger than a save.
   */
  take(head: (seed: number) => unknown, max = MAX_OPS_PER_SAVE, maxBytes = MAX_BYTES_PER_SAVE): SaveBatch | null {
    if (this.flight !== null || !this.waits) return null;
    const sendsHead = this.seed !== this.savedSeed || this.headChanged.size > 0;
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
    const loose = new Set<string>();
    // A cell whose box an entity the save takes out, or moves, came near: stated, so that its measured box goes with it.
    const loosens = (cell: string, boxes: readonly (Box | null)[]) => {
      const box = numbers.get(cell)?.box ?? this.numbers.get(cell)?.box ?? null;
      if (box === null || !boxes.some((had) => had === null || reachesSide(had, box))) return;
      loose.add(cell);
      numbersOf(cell);
    };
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
    let sent = 0;
    const next: [string, Operation][] = [];
    for (const group of this.groups()) {
      // A record removed before it was ever saved sends nothing, so it takes no room.
      const sends = group.filter(([handle, operation]) => operation.op === 'put' || this.onServer.has(handle));
      // A save also stops at about `maxBytes` of records (D34).
      if (sent > 0 && sends.length > 0 && (sent + sends.length > room || bytes >= maxBytes)) break;
      const cut = new Set(sends.slice(room));
      for (const waiting of group) if (!cut.has(waiting)) next.push(waiting);
      sent += sends.length - cut.size;
      for (const [, operation] of sends) if (operation.op === 'put') bytes += JSON.stringify(operation.record).length;
    }
    for (const [handle, operation] of next) {
      taken.set(handle, operation);
      const place = this.places.get(handle)!;
      const counted = place.cell !== null;
      if (operation.op === 'put') {
        ops.push({ op: 'upsert', handle, cell: place.cell, value: operation.record });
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
        } else if (counted) {
          // A record of the server's moved: the cell may shrink, where it was, and grows to where it is (§5.37).
          const had = former.get(handle);
          if (place.entity && had !== undefined) loosens(place.cell!, had);
          if (place.box !== null && !within(place.box, numbers.get(place.cell!)?.box ?? this.numbers.get(place.cell!)?.box ?? null)) {
            const n = numbersOf(place.cell!);
            n.box = union(n.box, place.box);
          }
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
        // A count measured otherwise than this session measures (another session's estimate, an import's) can be smaller than what is
        // taken off; below 0 the server refuses the save, and it would be tried again for ever (annotation PRD D41).
        n.primitives = Math.max(0, n.primitives - place.primitives);
        if (place.entity) loosens(place.cell!, [place.box]);
        // Nothing is left in it, also when nothing that was in it came near its box's sides (docs/mercator_3d_views_PRD.md F47).
        if (place.entity && n.entities === 0) n.box = null;
      }
      if (place.entity) entities--;
    }
    for (const handle of taken.keys()) this.pending.delete(handle);
    // Only removals of records never saved, and no header change: nothing to send.
    if (ops.length === 0 && this.headChanged.size === 0) return null;
    // The cells that only look different. One the server doesn't have (yet, or any more) is saved with its records.
    const looks = new Map(this.looks);
    this.looks.clear();
    for (const [cell, drawn] of looks) {
      if (!numbers.has(cell) && (this.numbers.get(cell)?.entities ?? 0) === 0) continue;
      const n = numbersOf(cell);
      for (const box of drawn) {
        boxes.push([...box]);
        n.box = union(n.box, box);
      }
      cells.add(cell);
    }
    if (sendsHead) ops.push({ op: 'head', value: head(this.seed) });
    const headTaken = this.headChanged;
    this.headChanged = new Set();
    this.flight = { operations: taken, numbers, entities, seed: this.seed, added, removed, cells, boxes, former, looks, head: headTaken, loose };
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
    for (const operation of flight.operations.values()) noteList(this.served, operation);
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
    for (const member of flight.head) this.headChanged.add(member);
    for (const [handle, boxes] of flight.former) this.former.set(handle, [...boxes, ...(this.former.get(handle) ?? [])]);
    for (const [cell, boxes] of flight.looks) this.looks.set(cell, [...boxes, ...(this.looks.get(cell) ?? [])]);
  }

  /** Whether another tab may know a record: the server has it, or gets it with the save on its way. */
  mayBeKnown(handle: string): boolean {
    return this.onServer.has(handle) || (this.flight?.added.includes(handle) ?? false);
  }

  /**
   * Whether another tab's operations and what waits here can't be put together, as one puts something on what the other takes away: one tab draws on
   * a layer, and the other deletes it. The drawing would name a record that is not there.
   */
  breaks(operations: readonly Operation[]): boolean {
    const waiting = new Map([...(this.flight?.operations ?? []), ...this.pending]);
    const theirs = operations.filter((operation) => operation.op !== 'header' && !waiting.has(operation.handle));
    return putsOn(waiting.values(), removedBy(theirs)) || putsOn(theirs, removedBy(waiting.values()));
  }

  /**
   * Another tab's operations as this tab takes them (docs/mercator_multi_board_PRD.md §8.2 item 4), to be applied here: the lists hold what both
   * did, and what waits here to be saved stays as it is. `renamed`: something new of this tab made way for the other's, so what was done before
   * can't be undone. A save that is on its way is for an older drawing now and will be refused: what it took counts as waiting.
   */
  overtaken(operations: readonly Operation[]): { readonly operations: readonly Operation[]; readonly renamed: boolean } {
    const waiting = new Map(this.flight?.operations);
    for (const [handle, operation] of this.pending) {
      waiting.delete(handle);
      waiting.set(handle, operation);
    }
    const members = new Set([...this.headChanged, ...(this.flight?.head ?? [])]);
    const theirs = operations.flatMap((operation): Operation[] => (operation.op === 'header' ? withoutMembers(operation, members) : [operation]));
    const overtaken = overtake(theirs, waiting, (handle) => this.served.get(handle));
    this.pending = new Map(overtaken.waiting);
    this.flight?.operations.clear();
    for (const operation of operations) noteList(this.served, operation);
    for (const operation of overtaken.operations) noteList(this.lists, operation);
    return overtaken;
  }

  /**
   * Another tab's save (§5.36), after its records were applied here: its version, its cells' numbers, and its cells in the trees. Each record
   * gets its place, which a command that changes it needs; `measure` says what an entity draws now, and its box.
   */
  remote(save: RemoteSave, measure: (handle: string) => { primitives: number; box: Box | null } | null = () => null): void {
    this.version = Math.max(this.version, save.version);
    // A state without a box leaves the cell's box as it was, as the server does.
    for (const cell of save.cells) this.noteCell({ ...cell, box: cell.box ?? this.numbers.get(cell.cell)?.box ?? null });
    for (const op of save.ops) {
      if (op.op === 'head') continue;
      if (op.op === 'upsert') {
        this.onServer.add(op.handle);
        this.placeRemote(op.handle, op.cell, op.value, measure);
      } else {
        this.onServer.delete(op.handle);
      }
      if (op.cell === null) continue;
      const named = nodeOfName(op.cell);
      if (named !== null) this.placementOf(named.owner).add(named.node);
    }
    if (save.entityCount !== null) this.entities = save.entityCount;
  }

  private placeRemote(handle: string, cell: string | null, record: RecordObject, measure: (handle: string) => { primitives: number; box: Box | null } | null): void {
    const owner = referenceKey(record['owner']);
    if (cell !== null && typeof record['$k'] === 'number') {
      const { primitives, box } = measure(handle) ?? { primitives: 0, box: null };
      this.placed(handle, { cell, entity: true, primitives, box });
    } else if (cell !== null && owner !== undefined) {
      // It travels with its entity, as in `joinOwner`.
      this.placed(handle, { cell, entity: false, primitives: 0, box: null, with: this.places.get(owner)?.with ?? owner });
    } else {
      this.placed(handle, { cell, entity: false, primitives: 0, box: null });
    }
  }

  private noteCell(cell: CellNumbers): void {
    this.numbers.set(cell.cell, { ...cell, box: cell.box === null ? null : [...cell.box] });
    const named = nodeOfName(cell.cell);
    if (named !== null) this.placementOf(named.owner).add(named.node, cell.entities, cell.box);
  }

  private placementOf(owner: string): CellPlacement {
    let placement = this.placements.get(owner);
    if (placement === undefined) this.placements.set(owner, (placement = new CellPlacement([])));
    return placement;
  }
}
