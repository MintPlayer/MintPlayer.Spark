import type { Command } from './edits';
import { entryOf, entryTarget, pairsOf, withPairs } from './groups';
import { splitText } from './mercator-xdata';
import type { RecordObject, RecordValue } from './records';

// What the drawing as a whole keeps of Mercator's: an XRecord in its root (the named object) dictionary, written through the
// edit layer as M8's groups are, so it travels with a DWG or DXF. The link mode (link-mode.ts) and the codes a survey was drawn
// with (drawing-codes.ts) are stored so.

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The XRecord the root dictionary has under this name: its handle and record, or null. */
export function rootRecord(records: Iterable<readonly [string, RecordObject]>, root: string, name: string): [string, RecordObject] | null {
  const all = new Map(records);
  const dictionary = all.get(root);
  if (dictionary === undefined || dictionary.$t !== 'CadDictionary') return null;
  for (const [, entry] of pairsOf(dictionary)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || typeof entry['key'] !== 'string' || !sameName(entry['key'], name)) continue;
    const target = entryTarget(entry);
    const record = target === undefined ? undefined : all.get(target);
    if (target !== undefined && record !== undefined && record.$t === 'XRecord') return [target, record];
  }
  return null;
}

/** The values the XRecord holds under a group code, in their order. */
export function recordEntries(record: RecordObject, code: number): RecordValue[] {
  const entries = Array.isArray(record['entries']) ? record['entries'] : [];
  return entries.flatMap((entry) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || entry['code'] !== code) return [];
    const value = entry['value'];
    const tagged = value !== null && typeof value === 'object' && !Array.isArray(value) ? value['$o'] : undefined;
    return tagged !== null && typeof tagged === 'object' && !Array.isArray(tagged) && tagged['value'] !== undefined ? [tagged['value']] : [];
  });
}

/**
 * The command that gives the XRecord `key` these entries. With no XRecord yet it makes one under `handle`, owned by the root
 * dictionary, which gets its entry; with one, only its record changes. Its inverses put the old records back, or remove the new one.
 */
export function rootRecordCommand(name: string, root: readonly [string, RecordObject], existing: readonly [string, RecordObject] | null, handle: number, key: string, entries: RecordValue): Command {
  if (existing !== null) {
    return {
      name,
      operations: [{ op: 'put', handle: existing[0], record: { ...existing[1], entries } }],
      inverses: [{ op: 'put', handle: existing[0], record: existing[1] }],
    };
  }
  const made = handle.toString(16).toUpperCase();
  const record: RecordObject = { $t: 'XRecord', owner: { $h: root[0] }, name: key, entries };
  return {
    name,
    operations: [
      { op: 'put', handle: made, record },
      { op: 'put', handle: root[0], record: withPairs(root[1], [...pairsOf(root[1]), entryOf(key, made)]) },
    ],
    inverses: [
      { op: 'remove', handle: made },
      { op: 'put', handle: root[0], record: root[1] },
    ],
  };
}

/** The group code of a text: 300 to 309 hold any. */
const TEXT = 300;

/**
 * A value as the entries of an XRecord: its JSON, in pieces of 255 bytes as any DXF reader takes them. A space is written as its
 * escape, since a piece can begin or end with one and a reader may trim it.
 */
export const jsonEntries = (value: unknown): RecordValue =>
  splitText(JSON.stringify(value).replaceAll(' ', '\\u0020')).map((piece) => ({ $t: 'XRecordEntry', code: TEXT, value: { $o: { tag: 'XRecordString', value: piece } } }));

/** What `jsonEntries` wrote; undefined for anything else. */
export function jsonOf(record: RecordObject): unknown {
  try {
    return JSON.parse(recordEntries(record, TEXT).join('')) as unknown;
  } catch {
    return undefined;
  }
}
