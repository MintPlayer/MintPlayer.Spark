import type { Operation } from './edits';
import { referenceKey, type RecordObject, type RecordValue } from './records';

// The records that list others: the tables (layers, styles, blocks) and the dictionaries. Two tabs that work on one drawing both add to
// them (docs/mercator_multi_board_PRD.md D40, §8.2 item 4), and each states the whole list. So a list is never taken as it is written: what
// one tab added and took out is done again on the list as the other left it. Everything else in a drawing belongs to one tab at a time.

type Pairs = readonly (readonly [string, RecordValue])[];

/** Whether a record is a table or a dictionary. */
export const isSharedList = (record: RecordObject): boolean => record.$t === 'Table' || record.$t === 'CadDictionary' || record.$t === 'CadDictionaryWithDefault';

/** Whether a record refers to one of these: its owner, its block, its layer, or anything else. */
export function refersTo(value: RecordValue | undefined, handles: ReadonlySet<string>): boolean {
  if (value === null || value === undefined || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => refersTo(item, handles));
  const key = referenceKey(value);
  return key === undefined ? Object.values(value).some((member) => refersTo(member, handles)) : handles.has(key);
}

/** Whether operations put something that refers to one of these. A list does not count: two tabs' lists are joined. */
export function putsOn(operations: Iterable<Operation>, handles: ReadonlySet<string>): boolean {
  if (handles.size === 0) return false;
  for (const operation of operations) if (operation.op === 'put' && !isSharedList(operation.record) && refersTo(operation.record, handles)) return true;
  return false;
}

/** The records that operations take away. */
export const removedBy = (operations: Iterable<Operation>): Set<string> => new Set([...operations].flatMap((operation) => (operation.op === 'remove' ? [operation.handle] : [])));

const same = (a: RecordValue | undefined, b: RecordValue | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const pairsOf = (record: RecordObject | undefined, member: string): Pairs => {
  const map = record?.[member];
  return map !== null && typeof map === 'object' && !Array.isArray(map) && Array.isArray(map['$m']) ? (map['$m'] as unknown as Pairs) : [];
};

function setPairs(record: RecordObject, member: string, pairs: Pairs): void {
  // A member with nothing in it is left out, as a default is.
  if (pairs.length === 0) delete record[member];
  else record[member] = { $m: pairs as unknown as RecordValue[] };
}

/** `theirs` with what differs between `before` and `mine`, by name. */
function mergedPairs(theirs: Pairs, before: Pairs, mine: Pairs): Pairs {
  const [was, now, merged] = [new Map(before), new Map(mine), new Map(theirs)];
  for (const [name, value] of now) if (!same(value, was.get(name))) merged.set(name, value);
  for (const name of was.keys()) if (!now.has(name)) merged.delete(name);
  return [...merged];
}

/** A table's entries in their order, and the name of each in its index. */
interface Entries {
  readonly handles: string[];
  readonly names: Map<string, string>;
}

function entriesOf(table: RecordObject | undefined): Entries {
  const handles = (Array.isArray(table?.['items']) ? table['items'] : []).map((item) => referenceKey(item) ?? '');
  return { handles, names: new Map(pairsOf(table, 'byName').map(([name, at]) => [handles[at as number], name])) };
}

function withEntries(table: RecordObject, { handles, names }: Entries): RecordObject {
  const record: RecordObject = { ...table };
  if (handles.length === 0) delete record['items'];
  else record['items'] = handles.map((handle) => ({ $h: handle }));
  const index = new Map<string, number>();
  handles.forEach((handle, at) => {
    const name = names.get(handle);
    // Of two entries with one name the first has it.
    if (name !== undefined && !index.has(name)) index.set(name, at);
  });
  setPairs(record, 'byName', [...index]);
  return record;
}

const LIST_MEMBERS: ReadonlySet<string> = new Set(['items', 'byName', 'madeNames']);

/**
 * A list as another tab left it (`theirs`), with what this tab did to it: the difference between the list `before` this tab's change and
 * `mine`. An entry the other took out stays out, unless this tab has it changed (`changed`): its record is put again, so it is listed again.
 */
export function mergedList(theirs: RecordObject, before: RecordObject | undefined, mine: RecordObject, changed: (handle: string) => boolean = () => false): RecordObject {
  const merged: RecordObject = { ...theirs };
  for (const member of new Set([...Object.keys(mine), ...Object.keys(before ?? {})])) {
    if (LIST_MEMBERS.has(member) || same(mine[member], before?.[member])) continue;
    if (member in mine) merged[member] = mine[member];
    else delete merged[member];
  }
  if (mine.$t !== 'Table') {
    setPairs(merged, 'byName', mergedPairs(pairsOf(theirs, 'byName'), pairsOf(before, 'byName'), pairsOf(mine, 'byName')));
    return merged;
  }
  setPairs(merged, 'madeNames', mergedPairs(pairsOf(theirs, 'madeNames'), pairsOf(before, 'madeNames'), pairsOf(mine, 'madeNames')));
  const [there, was, now] = [entriesOf(theirs), entriesOf(before), entriesOf(mine)];
  const [inTheirs, inMine, inBefore] = [new Set(there.handles), new Set(now.handles), new Set(was.handles)];
  const handles = [
    ...there.handles.filter((handle) => inMine.has(handle) || !inBefore.has(handle)),
    ...now.handles.filter((handle) => !inTheirs.has(handle) && (!inBefore.has(handle) || changed(handle))),
  ];
  const names = new Map<string, string>();
  for (const handle of handles) {
    const own = now.names.get(handle);
    const name = own !== undefined && own !== was.names.get(handle) ? own : (there.names.get(handle) ?? own);
    if (name !== undefined) names.set(handle, name);
  }
  return withEntries(merged, { handles, names });
}

/**
 * The operations of an undo or a redo on lists that another tab changed since: each does what the command did to the list, on the list as it
 * is now. `opposite` are the operations that the undo (or redo) takes back, and `listOf` gives a list as it stands.
 */
export function rebasedLists(operations: readonly Operation[], opposite: readonly Operation[], listOf: (handle: string) => RecordObject | undefined): readonly Operation[] {
  const left = new Map<string, RecordObject>();
  for (const operation of opposite) if (operation.op === 'put' && isSharedList(operation.record)) left.set(operation.handle, operation.record);
  return operations.map((operation): Operation => {
    if (operation.op === 'header') return operation;
    const [before, now] = [left.get(operation.handle), listOf(operation.handle)];
    if (before === undefined || now === undefined || same(before, now)) return operation;
    if (operation.op === 'put') return { ...operation, record: mergedList(now, before, operation.record) };
    // The list came with the command, and the other tab has put something in it: only the command's own goes.
    const { items: _, byName: __, madeNames: ___, ...empty } = before;
    const rest = mergedList(now, before, empty as RecordObject);
    return entryCount(rest) === 0 ? operation : { op: 'put', handle: operation.handle, record: rest };
  });
}

const entryCount = (list: RecordObject): number => pairsOf(list, 'byName').length;

/**
 * An undo or a redo that takes an entry out of a table (a layer, a style, a block with its shapes) leaves that one when it `mayBeUsed`: another tab
 * may have put something on it by now. `opposite` are the operations it takes back. A block that Mercator numbers itself goes: it is of one thing.
 */
export function keepingEntries(operations: readonly Operation[], opposite: readonly Operation[], mayBeUsed: (handle: string) => boolean): readonly Operation[] {
  const had = new Map<string, RecordObject>();
  for (const operation of opposite) if (operation.op === 'put') had.set(operation.handle, operation.record);
  const goes = removedBy(operations);
  const ownerOf = (handle: string): string | undefined => referenceKey(had.get(handle)?.['owner']);
  const tableOf = (handle: string): string | null => {
    const owner = ownerOf(handle);
    return owner !== undefined && !goes.has(owner) && had.get(owner)?.$t === 'Table' ? owner : null;
  };
  const entries = [...goes].filter((handle) => tableOf(handle) !== null && !String(had.get(handle)!['name'] ?? '').startsWith('*') && mayBeUsed(handle));
  if (entries.length === 0) return operations;
  // With what is in them, and in that.
  const kept = new Set(entries);
  for (let size = 0; size < kept.size; ) {
    size = kept.size;
    for (const handle of goes) if (kept.has(ownerOf(handle) ?? '')) kept.add(handle);
  }
  return operations.flatMap((operation): Operation[] => {
    if (operation.op === 'remove') return kept.has(operation.handle) ? [] : [operation];
    if (operation.op !== 'put') return [operation];
    const own = new Set(entries.filter((handle) => tableOf(handle) === operation.handle));
    if (own.size === 0) return [operation];
    const [before, after] = [had.get(operation.handle)!, entriesOf(operation.record)];
    // In the order they stood in.
    const { handles, names } = entriesOf(before);
    const back = handles.filter((handle) => own.has(handle) && !after.handles.includes(handle));
    const record = withEntries(operation.record, { handles: [...after.handles, ...back], names: new Map([...after.names, ...back.map((handle) => [handle, names.get(handle)!] as const)]) });
    const backNames = new Set(back.map((handle) => names.get(handle)));
    setPairs(record, 'madeNames', [...new Map([...pairsOf(before, 'madeNames').filter(([name]) => backNames.has(name)), ...pairsOf(operation.record, 'madeNames')])]);
    return [{ ...operation, record }];
  });
}

/** What another tab's save does here, and what of this tab still waits to be saved after it. */
export interface Overtaken {
  readonly operations: readonly Operation[];
  readonly waiting: ReadonlyMap<string, Operation>;
  /** Both tabs gave something new the same name, and this tab's made way: what was done before knows it by the old one. */
  readonly renamed: boolean;
}

/**
 * Another tab's operations as this tab takes them, while its own (`waiting`) are not saved yet. A list gets the entries of both. Any other record
 * that waits here stays as it is here: it is saved after the other's. `served` gives a list as the server had it before this save.
 *
 * Both may have made something new of one name. A layer, a style or a block of a name is the same thing to its user: this tab then uses the
 * other's. A block that Mercator numbers itself (`*D12`) gets the next free number.
 */
export function overtake(theirs: readonly Operation[], waiting: ReadonlyMap<string, Operation>, served: (handle: string) => RecordObject | undefined): Overtaken {
  const own = new Map(waiting);
  const operations: Operation[] = [];
  const merged: string[] = [];
  for (const operation of theirs) {
    const held = operation.op === 'header' ? undefined : own.get(operation.handle);
    if (operation.op === 'header' || held === undefined) {
      operations.push(operation);
      continue;
    }
    if (operation.op !== 'put' || held.op !== 'put' || !isSharedList(held.record)) continue;
    const record = mergedList(operation.record, served(operation.handle), held.record, (handle) => own.get(handle)?.op === 'put');
    own.set(operation.handle, { op: 'put', handle: operation.handle, record });
    merged.push(operation.handle);
  }

  const renames = new Renames(own, theirs);
  for (const handle of merged) renames.settle(handle);
  const lists = merged.flatMap((handle) => own.get(handle) ?? []);
  return { operations: [...operations, ...renames.operations(new Set(merged)), ...lists], waiting: own, renamed: renames.any };
}

/** The entries of this tab's that have to make way for one of the same name. */
class Renames {
  private readonly touched = new Set<string>();
  private readonly gone = new Set<string>();

  constructor(
    private readonly own: Map<string, Operation>,
    private readonly theirs: readonly Operation[],
  ) {}

  get any(): boolean {
    return this.touched.size + this.gone.size > 0;
  }

  /** What this does to the records here, but for the lists themselves. */
  operations(lists: ReadonlySet<string>): Operation[] {
    return [...[...this.touched].filter((handle) => !lists.has(handle)).flatMap((handle) => this.own.get(handle) ?? []), ...[...this.gone].map((handle): Operation => ({ op: 'remove', handle }))];
  }

  settle(list: string): void {
    const table = (this.own.get(list) as Extract<Operation, { op: 'put' }>).record;
    if (table.$t !== 'Table') return;
    const { handles, names } = entriesOf(table);
    // The index has one entry per name, so one without a name in it has lost its name to another.
    const recordNames = new Map(handles.map((handle) => [handle, names.get(handle) ?? this.nameOf(handle)]));
    const taken = new Set(names.values());
    // A drawing may have several windows of one name (`*Active`).
    const nameless = handles.filter((handle) => !names.has(handle) && recordNames.get(handle) !== undefined && recordNames.get(handle) !== '*ACTIVE');
    if (nameless.length === 0) return;
    const kept = new Set(handles);
    for (const handle of nameless) {
      const name = recordNames.get(handle)!;
      const other = handles.find((candidate) => names.get(candidate) === name)!;
      const isNew = this.own.get(handle)?.op === 'put' && !this.theirs.some((operation) => operation.handle === handle);
      if (isNew && !name.startsWith('*')) {
        this.replace(handle, other);
        kept.delete(handle);
        continue;
      }
      const free = freeName(name, taken);
      taken.add(free);
      names.set(handle, free);
      this.rename(handle, free);
    }
    const record = withEntries((this.own.get(list) as Extract<Operation, { op: 'put' }>).record, { handles: handles.filter((handle) => kept.has(handle)), names });
    this.own.set(list, { op: 'put', handle: list, record });
  }

  private nameOf(handle: string): string | undefined {
    const operation = this.own.get(handle) ?? this.theirs.find((candidate) => candidate.handle === handle);
    const name = operation?.op === 'put' ? operation.record['name'] : undefined;
    return typeof name === 'string' ? name.toUpperCase() : undefined;
  }

  private rename(handle: string, name: string): void {
    const operation = this.own.get(handle);
    if (operation?.op !== 'put') return;
    // The index has names in capitals, and the record as they were written.
    const written = String(operation.record['name']);
    this.own.set(handle, { ...operation, record: { ...operation.record, name: name.startsWith(written.toUpperCase()) ? written + name.slice(written.length) : name } });
    this.touched.add(handle);
  }

  /** This tab's own record `handle` goes, with all it owns, and what refers to it refers to `other`. */
  private replace(handle: string, other: string): void {
    const leaving = new Set([handle]);
    for (let size = 0; size !== leaving.size; ) {
      size = leaving.size;
      for (const [key, operation] of this.own) if (operation.op === 'put' && leaving.has(referenceKey(operation.record['owner']) ?? '')) leaving.add(key);
    }
    for (const key of leaving) {
      this.own.delete(key);
      this.touched.delete(key);
      this.gone.add(key);
    }
    const [from, to] = [`{"$h":"${handle}"}`, `{"$h":"${other}"}`];
    for (const [key, operation] of this.own) {
      if (operation.op !== 'put' || isSharedList(operation.record)) continue;
      const text = JSON.stringify(operation.record);
      if (!text.includes(from)) continue;
      this.own.set(key, { ...operation, record: JSON.parse(text.replaceAll(from, to)) as RecordObject });
      this.touched.add(key);
    }
  }
}

/** The next name that is free: the next number of a block Mercator numbers (`*D12`), else the name with a number after it. */
function freeName(name: string, taken: ReadonlySet<string>): string {
  const numbered = /^(\*[A-Z]+)(\d+)$/.exec(name);
  for (let n = numbered === null ? 2 : Number(numbered[2]) + 1; ; n++) {
    const free = numbered === null ? `${name} (${n})` : `${numbered[1]}${n}`;
    if (!taken.has(free)) return free;
  }
}
