import type { Command } from './edits';
import type { RecordObject, RecordValue } from './records';
import { recordEntries, rootRecord, rootRecordCommand } from './root-records';

// The drawing's LINK mode as records of the head (docs/mercator_PRD.md D11, §5.42), written through the edit layer as M8's
// groups are: an XRecord named MERCATOR in the root (the named object) dictionary holds the mode as one bool, group code
// 290, so it travels with the file; and the application id MERCATOR is registered in the APPID table, so the xdata that
// carries the links is valid in a DWG or DXF.

/** The name of the XRecord, and of the application id. */
export const LINK_RECORD = 'MERCATOR';

const sameName = (a: string, b: string): boolean => a.toUpperCase() === b.toUpperCase();

/** The XRecord the root dictionary names MERCATOR: its handle and record, or null. */
export const linkModeRecord = (records: Iterable<readonly [string, RecordObject]>, root: string): [string, RecordObject] | null => rootRecord(records, root, LINK_RECORD);

/** The mode the drawing stores, or null when it stores none (the user's default then applies). */
export function linkModeOf(records: Iterable<readonly [string, RecordObject]>, root: string): boolean | null {
  const found = linkModeRecord(records, root);
  if (found === null) return null;
  return recordEntries(found[1], 290).find((value) => typeof value === 'boolean') ?? null;
}

const modeEntries = (linked: boolean): RecordValue => [{ $t: 'XRecordEntry', code: 290, value: { $o: { tag: 'XRecordBool', value: linked } } }];

/**
 * The command that sets the mode. With no XRecord yet it makes one, owned by the root dictionary, which gets its entry;
 * with one, only its record changes. Its inverses put the old records back, or remove the new one.
 */
export const linkModeCommand = (name: string, root: readonly [string, RecordObject], existing: readonly [string, RecordObject] | null, handle: number, linked: boolean): Command =>
  rootRecordCommand(name, root, existing, handle, LINK_RECORD, modeEntries(linked));

/**
 * The command that registers an application id in the APPID table (MERCATOR, the node links', unless `app` names one of the
 * other MERCATOR_* ids of mercator-xdata.ts): its record, owned by the table, and the table's record with the entry. Null
 * when the table has it already.
 */
export function appIdCommand(name: string, table: readonly [string, RecordObject], handle: number, app: string = LINK_RECORD): Command | null {
  const byName = table[1]['byName'];
  const pairs = byName !== null && typeof byName === 'object' && !Array.isArray(byName) && Array.isArray(byName['$m']) ? (byName['$m'] as [string, RecordValue][]) : [];
  if (pairs.some(([key]) => typeof key === 'string' && sameName(key, app))) return null;
  const items = Array.isArray(table[1]['items']) ? (table[1]['items'] as RecordValue[]) : [];
  const key = handle.toString(16).toUpperCase();
  const changed: RecordObject = {
    ...table[1],
    byName: { $m: [...pairs, [app, items.length]] },
    items: [...items, { $h: key }],
  };
  return {
    name,
    operations: [
      { op: 'put', handle: key, record: { $t: 'AppId', owner: { $h: table[0] }, name: app } },
      { op: 'put', handle: table[0], record: changed },
    ],
    inverses: [
      { op: 'remove', handle: key },
      { op: 'put', handle: table[0], record: table[1] },
    ],
  };
}
