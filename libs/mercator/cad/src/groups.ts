import type { Command, Operation } from './edits';
import { referenceKey, type RecordObject, type RecordValue } from './records';

// Groups and draw order as records (docs/mercator_PRD.md §5.41). A group is DWG's GROUP object, a record of the head:
// its members are references to entities, which may be stored in cells the page has not loaded, so each names its class
// (D33). The groups live in the named object dictionary ACAD_GROUP, whose record lists them by name.

/** A group as the page reads it: its record's handle, its settings, and its members' handles. */
export interface GroupInfo {
  readonly handle: string;
  readonly name: string;
  readonly description: string;
  readonly selectable: boolean;
  readonly members: string[];
}

/** An entity to add to a group: its handle, and the class it is stored as, which a reference to it names. */
export interface GroupMember {
  readonly handle: string;
  readonly className: string;
}

/** The dictionary of the groups. */
export const GROUP_DICTIONARY = 'ACAD_GROUP';

type Pairs = [string, RecordValue][];

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The groups of a drawing's head, in the records' order; a member whose record is gone stays, as a reference does. */
export function groupsOf(records: Iterable<readonly [string, RecordObject]>): GroupInfo[] {
  const groups: GroupInfo[] = [];
  for (const [handle, record] of records) {
    if (record.$t !== 'Group') continue;
    const entities = Array.isArray(record['entities']) ? record['entities'] : [];
    groups.push({
      handle,
      name: typeof record['name'] === 'string' ? record['name'] : '',
      description: typeof record['description'] === 'string' ? record['description'] : '',
      selectable: record['selectable'] !== false,
      members: entities.map((entity) => referenceKey(entity)).filter((key): key is string => key !== undefined),
    });
  }
  return groups;
}

/** The record of the group dictionary: found by its name, or by the entry that names it in another dictionary. */
export function groupDictionary(records: Iterable<readonly [string, RecordObject]>): [string, RecordObject] | null {
  const all = [...records];
  const named = all.find(([, record]) => record.$t === 'CadDictionary' && typeof record['name'] === 'string' && sameName(record['name'], GROUP_DICTIONARY));
  if (named !== undefined) return [named[0], named[1]];
  for (const [, record] of all) {
    if (record.$t !== 'CadDictionary') continue;
    for (const [, entry] of pairsOf(record)) {
      const target = entryTarget(entry);
      if (target !== undefined && entry !== null && typeof entry === 'object' && !Array.isArray(entry) && typeof entry['key'] === 'string' && sameName(entry['key'], GROUP_DICTIONARY)) {
        const found = all.find(([handle]) => handle === target);
        if (found !== undefined) return [found[0], found[1]];
      }
    }
  }
  return null;
}

/** The first free name for an unnamed group: `*A1`, `*A2`, ... as AutoCAD names them. */
export function uniqueGroupName(taken: Iterable<string>): string {
  const names = new Set([...taken].map((name) => name.toUpperCase()));
  for (let i = 1; ; i++) if (!names.has(`*A${i}`)) return `*A${i}`;
}

/** A sorter an entity holds (`$d`): its position in the draw order's list, and its sort handle. */
export type EntitySorter = readonly [position: number, sortHandle: number];

/** Whether a block record (its handle) has a draw order: a SORTENTSTABLE among the head's records whose block it is. */
export function hasDrawOrder(headRecords: Iterable<[string, RecordObject]>, owner: string): boolean {
  for (const [, record] of headRecords) if (record.$t === 'SortEntitiesTable' && referenceKey(record['blockOwner']) === owner) return true;
  return false;
}

/** The key an entity is drawn by (render/draw-order.ts): the sort handle of its sorter, else its own handle. */
export function drawKeyOf(handle: string, record: RecordObject): number {
  const sorter = record['$d'];
  return Array.isArray(sorter) && typeof sorter[1] === 'number' ? sorter[1] : parseInt(handle, 16);
}

/**
 * The sorters DRAWORDER gives the moving entities of a block that has a draw order (§5.41; the places alone are not seen there, since
 * an entity is drawn by its key first and its place only breaks a tie). Above or under the reference an entity takes the reference's
 * key, and the place it was given (just after or just before the reference's, orderPlaces) decides the tie. The front takes
 * `frontKey`, a fresh handle above every other, and the back takes 0, below every handle. An entity keeps its position in the list.
 */
export function reorderSorters(
  moving: readonly { readonly handle: string; readonly record: RecordObject }[],
  mode: 'front' | 'back' | 'above' | 'under',
  reference: { readonly handle: string; readonly record: RecordObject } | null,
  frontKey: number,
): Map<string, EntitySorter> {
  const key = mode === 'front' ? frontKey : mode === 'back' ? 0 : reference === null ? null : drawKeyOf(reference.handle, reference.record);
  const sorters = new Map<string, EntitySorter>();
  if (key === null) return sorters;
  for (const { handle, record } of moving) {
    const own = record['$d'];
    sorters.set(handle, [Array.isArray(own) && typeof own[0] === 'number' ? own[0] : 1e9, key]);
  }
  return sorters;
}

/**
 * The command that gives entities new places (DRAWORDER, §5.41): each move is an entity's own record as it stands and
 * the place it takes in its block, and with a `sorter`, the sorter it holds from now on. Its inverses put the old records back.
 */
export function reorderCommand(
  name: string,
  moves: readonly { readonly handle: string; readonly record: RecordObject; readonly place: number; readonly sorter?: EntitySorter }[],
): Command {
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const { handle, record, place, sorter } of moves) {
    if (typeof record['$k'] !== 'number') throw new Error(`The record ${handle} is no entity at a place.`);
    operations.push({ op: 'put', handle, record: sorter === undefined ? { ...record, $k: place } : { ...record, $k: place, $d: [...sorter] } });
    inverses.push({ op: 'put', handle, record });
  }
  return { name, operations, inverses };
}

/** A new group: its name (`*A…` when unnamed), description, whether a pick of a member takes all, and its members. */
export interface NewGroup {
  readonly name: string;
  readonly description: string;
  readonly selectable: boolean;
  readonly members: readonly GroupMember[];
}

/**
 * The command that makes a group (GROUP): its record, owned by the group dictionary, and the dictionary's record with
 * the entry. Its inverses remove the group and put the dictionary back.
 */
export function groupCommand(name: string, dictionary: readonly [string, RecordObject], handle: number, group: NewGroup): Command {
  const key = handle.toString(16).toUpperCase();
  const record: RecordObject = { $t: 'Group', owner: { $h: dictionary[0] } };
  if (group.name !== '') record['name'] = group.name;
  if (group.description !== '') record['description'] = group.description;
  if (!group.selectable) record['selectable'] = false;
  if (group.members.length > 0) record['entities'] = group.members.map(referenceOf);
  const changed = withPairs(dictionary[1], [...pairsOf(dictionary[1]), entryOf(group.name, key)]);
  return {
    name,
    operations: [
      { op: 'put', handle: key, record },
      { op: 'put', handle: dictionary[0], record: changed },
    ],
    inverses: [
      { op: 'remove', handle: key },
      { op: 'put', handle: dictionary[0], record: dictionary[1] },
    ],
  };
}

/**
 * The first group of a drawing without `ACAD_GROUP` (§5.45): the group, the dictionary (a head record named ACAD_GROUP,
 * owned by the root dictionary, put once with the group's entry in it) and the root's record with its entry, in one
 * command, so one undo takes all three back.
 */
export function firstGroupCommand(name: string, root: readonly [string, RecordObject], dictionaryHandle: number, groupHandle: number, group: NewGroup): Command {
  const key = dictionaryHandle.toString(16).toUpperCase();
  const empty: RecordObject = { $t: 'CadDictionary', owner: { $h: root[0] }, name: GROUP_DICTIONARY };
  const made = groupCommand(name, [key, empty], groupHandle, group);
  return {
    name,
    operations: [...made.operations, { op: 'put', handle: root[0], record: withPairs(root[1], [...pairsOf(root[1]), entryOf(GROUP_DICTIONARY, key)]) }],
    inverses: [{ op: 'put', handle: root[0], record: root[1] }, { op: 'remove', handle: key }, made.inverses[0]],
  };
}

/**
 * The puts that take erased entities out of the groups that hold them (§5.45), and their inverses: a command that
 * removes entities adds them, so one undo restores both. A group left with none keeps its record.
 */
export function dropMembers(
  records: Iterable<readonly [string, RecordObject]>,
  removed: ReadonlySet<string>,
): { readonly operations: Operation[]; readonly inverses: Operation[] } {
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  for (const [handle, record] of records) {
    if (record.$t !== 'Group' || !Array.isArray(record['entities'])) continue;
    const kept = record['entities'].filter((entity) => !removed.has(referenceKey(entity) ?? ''));
    if (kept.length === record['entities'].length) continue;
    const changed: RecordObject = { ...record };
    if (kept.length === 0) delete changed['entities'];
    else changed['entities'] = kept;
    operations.push({ op: 'put', handle, record: changed });
    inverses.push({ op: 'put', handle, record });
  }
  return { operations, inverses };
}

/** The command that dissolves groups (UNGROUP): their records go, and the dictionary loses their entries. */
export function ungroupCommand(name: string, dictionary: readonly [string, RecordObject], groups: readonly (readonly [string, RecordObject])[]): Command {
  const gone = new Set(groups.map(([handle]) => handle));
  const changed = withPairs(
    dictionary[1],
    pairsOf(dictionary[1]).filter(([, entry]) => !gone.has(entryTarget(entry) ?? '')),
  );
  return {
    name,
    operations: [...groups.map(([handle]): Operation => ({ op: 'remove', handle })), { op: 'put', handle: dictionary[0], record: changed }],
    inverses: [...groups.map(([handle, record]): Operation => ({ op: 'put', handle, record })), { op: 'put', handle: dictionary[0], record: dictionary[1] }],
  };
}

/** What GROUPEDIT changes: members to add and to remove (by handle), the name, the description, the selectable flag. */
export interface GroupChange {
  readonly add?: readonly GroupMember[];
  readonly remove?: readonly string[];
  readonly name?: string;
  readonly description?: string;
  readonly selectable?: boolean;
}

/**
 * The command that edits a group (GROUPEDIT). A rename changes the dictionary's entry too, so the record of the
 * dictionary is put only then. Its inverses put the old records back.
 */
export function editGroupCommand(name: string, dictionary: readonly [string, RecordObject], group: readonly [string, RecordObject], change: GroupChange): Command {
  const [handle, old] = group;
  const record: RecordObject = { ...old };
  if (change.add !== undefined || change.remove !== undefined) {
    const entities = (Array.isArray(old['entities']) ? old['entities'] : []).filter((entity) => !(change.remove ?? []).includes(referenceKey(entity) ?? ''));
    const present = new Set(entities.map((entity) => referenceKey(entity)));
    for (const member of change.add ?? []) {
      if (present.has(member.handle)) continue;
      present.add(member.handle);
      entities.push(referenceOf(member));
    }
    if (entities.length === 0) delete record['entities'];
    else record['entities'] = entities;
  }
  if (change.description !== undefined) {
    if (change.description === '') delete record['description'];
    else record['description'] = change.description;
  }
  if (change.selectable !== undefined) {
    if (change.selectable) delete record['selectable'];
    else record['selectable'] = false;
  }
  const operations: Operation[] = [];
  const inverses: Operation[] = [];
  if (change.name !== undefined) {
    if (change.name === '') delete record['name'];
    else record['name'] = change.name;
  }
  operations.push({ op: 'put', handle, record });
  inverses.push({ op: 'put', handle, record: old });
  if (change.name !== undefined) {
    const renamed = pairsOf(dictionary[1]).map((pair): [string, RecordValue] => (entryTarget(pair[1]) === handle ? entryOf(change.name!, handle) : pair));
    operations.push({ op: 'put', handle: dictionary[0], record: withPairs(dictionary[1], renamed) });
    inverses.push({ op: 'put', handle: dictionary[0], record: dictionary[1] });
  }
  return { name, operations, inverses };
}

const referenceOf = ({ handle, className }: GroupMember): RecordValue => ({ $h: handle, $t: className });

// A dictionary entry as the records store it: keyed by its name in capitals, the entry holding the name as typed.
export const entryOf = (key: string, target: string): [string, RecordValue] => [key.toUpperCase(), { $t: 'CadDictionaryEntry', key, value: { $h: target } }];

/** The handle an entry points at. */
export function entryTarget(entry: RecordValue): string | undefined {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
  return referenceKey(entry['value']);
}

export function pairsOf(dictionary: RecordObject): Pairs {
  const byName = dictionary['byName'];
  if (byName === null || typeof byName !== 'object' || Array.isArray(byName)) return [];
  const pairs = byName['$m'];
  return Array.isArray(pairs) ? (pairs as Pairs) : [];
}

// The dictionary's record with other entries; a dictionary of none leaves the member out, as a default is.
export function withPairs(dictionary: RecordObject, pairs: Pairs): RecordObject {
  const record: RecordObject = { ...dictionary };
  if (pairs.length === 0) delete record['byName'];
  else record['byName'] = { $m: pairs };
  return record;
}
