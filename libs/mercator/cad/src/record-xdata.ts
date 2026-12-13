import type { RecordObject, RecordValue } from './records';
import type { XDataValue } from './mercator-xdata';

// Mercator's key/value xdata (mercator-xdata.ts) read and written on a STORED record, for the commands that edit a head
// record (a layer, a linetype, a block record) without decoding it. The records' format is the library's own: a record's
// `extendedData` is a list of groups, each `{ $t: 'ExtendedData', appId, records }`, whose records are tagged values
// (`{ $o: { tag, value } }`). The group's application id is a reference to the APPID table's record when the file had
// one, which only the table's names resolve (`appIds`: the table's handles and names). A group this code writes refers to
// the table's record when `appIds` has the application id (`appIdCommand` registers it: a file drops xdata of an
// application id its APPID table lacks, and a DWG writes the id by its handle), else it holds an inline AppId.

type Group = { [key: string]: RecordValue };

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);

const groupsOf = (record: RecordObject): RecordValue[] => (Array.isArray(record['extendedData']) ? record['extendedData'] : []);

function appNameOf(group: RecordValue, appIds: ReadonlyMap<string, string>): string | undefined {
  if (!isObject(group)) return undefined;
  const app = group['appId'];
  if (!isObject(app)) return undefined;
  if (typeof app['name'] === 'string') return app['name'];
  return typeof app['$h'] === 'string' ? appIds.get(app['$h']) : undefined;
}

const taggedOf = (value: RecordValue | undefined): { tag: string; value: RecordValue } | undefined => {
  const body = isObject(value) ? value['$o'] : undefined;
  return isObject(body) && typeof body['tag'] === 'string' ? { tag: body['tag'], value: body['value'] } : undefined;
};

/** What the record's group of `app` holds, each value with its tag; empty when it has none. */
export function recordGroup(record: RecordObject, app: string, appIds: ReadonlyMap<string, string> = new Map()): { readonly [member: string]: RecordValue }[] {
  const group = groupsOf(record).find((candidate) => appNameOf(candidate, appIds) === app);
  const records = isObject(group) && Array.isArray(group['records']) ? group['records'] : [];
  return records.map((value) => (isObject(value) && isObject(value['$o']) ? value['$o'] : {}));
}

/** The handles of the APPID table's records with their names, for `recordKeyValues` and the commands that read xdata. */
export function appIdNamesOf(records: Iterable<readonly [string, RecordObject]>): Map<string, string> {
  const names = new Map<string, string>();
  for (const [handle, record] of records) if (record.$t === 'AppId' && typeof record['name'] === 'string') names.set(handle, record['name']);
  return names;
}

/**
 * The key/value pairs of the record's group of `app`, as `readKeyValues` reads a decoded object's; empty when it has
 * none. `appIds` maps the handles of the APPID table's records to their names, for a group that refers to its
 * application id.
 */
export function recordKeyValues(record: RecordObject, app: string, appIds: ReadonlyMap<string, string> = new Map()): Map<string, XDataValue> {
  const values = new Map<string, XDataValue>();
  const group = groupsOf(record).find((candidate) => appNameOf(candidate, appIds) === app);
  const records = isObject(group) && Array.isArray(group['records']) ? group['records'] : [];
  for (let i = 0; i + 1 < records.length; i += 2) {
    const key = taggedOf(records[i]);
    const value = taggedOf(records[i + 1]);
    if (key?.tag !== 'ExtendedDataString' || typeof key.value !== 'string' || value === undefined) continue;
    if (value.tag === 'ExtendedDataString' && typeof value.value === 'string') values.set(key.value, value.value);
    else if (value.tag === 'ExtendedDataReal' && typeof value.value === 'number') values.set(key.value, value.value);
    else if (value.tag === 'ExtendedDataInteger16' && typeof value.value === 'number') values.set(key.value, value.value !== 0);
  }
  return values;
}

/**
 * The record with its group of `app` replaced by these pairs, in their order, as `writeKeyValues` writes a decoded
 * object's; no pairs takes the group away. Other applications' groups stay. The record is not changed.
 */
export function withRecordKeyValues(
  record: RecordObject,
  app: string,
  values: ReadonlyMap<string, XDataValue> | Readonly<Record<string, XDataValue>>,
  appIds: ReadonlyMap<string, string> = new Map(),
): RecordObject {
  const pairs = values instanceof Map ? [...values] : Object.entries(values);
  const tagged = (tag: string, value: RecordValue): RecordValue => ({ $o: { tag, value } });
  const records: RecordValue[] = [];
  for (const [key, value] of pairs) {
    records.push(tagged('ExtendedDataString', key));
    if (typeof value === 'string') records.push(tagged('ExtendedDataString', value));
    else if (typeof value === 'number') records.push(tagged('ExtendedDataReal', value));
    else records.push(tagged('ExtendedDataInteger16', value ? 1 : 0));
  }
  const existing = groupsOf(record).find((candidate) => appNameOf(candidate, appIds) === app);
  const kept = groupsOf(record).filter((candidate) => candidate !== existing);
  if (records.length > 0) {
    // A DWG writes the application id by its handle: a group that holds the table's record is kept, an inline one is lost there.
    const handle = [...appIds].find(([, known]) => known === app)?.[0];
    const appId = isObject(existing) && existing['appId'] !== undefined ? existing['appId'] : handle !== undefined ? { $h: handle } : { $t: 'AppId', name: app };
    kept.push({ $t: 'ExtendedData', appId, records } satisfies Group);
  }
  const changed: RecordObject = { ...record };
  if (kept.length === 0) delete changed['extendedData'];
  else changed['extendedData'] = kept;
  return changed;
}
