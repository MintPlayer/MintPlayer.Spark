import { CadDictionary } from './generated/cadobject';
import type { CadObject } from './generated/cadobject';
import { XRecord } from './generated/objects/xrecord';
import type { XRecordValue } from './generated/objects/xrecord';
import { splitText } from './mercator-xdata';

// Mercator's own members in a DXF or DWG (the animation of #850, the PCB data of #851): the generated writers write only members with a
// DXF code, so each member travels as JSON text in an XRecord, which needs no application id and has no size cap, unlike xdata.

/** The group code of a text: 300 to 309 hold any. */
const TEXT = 300;

/** An XRecord holding `json` as text. A space is written as its escape: a piece can begin or end with one, and a reader may trim it. */
export function textRecord(json: unknown): XRecord {
  const record = new XRecord();
  for (const piece of splitText(JSON.stringify(json).replaceAll(' ', '\\u0020'))) {
    record.createEntry(TEXT, { tag: 'XRecordString', value: piece } as XRecordValue);
  }
  return record;
}

/** The JSON a {@link textRecord} holds; undefined when its text is not JSON. */
export function jsonOf(record: XRecord): unknown {
  const text = record.entries.flatMap((entry) => (entry.code === TEXT && entry.value.tag === 'XRecordString' ? [entry.value.value] : [])).join('');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Puts `record` in the extension dictionary of `owner` under `key`, which the owner gets when it has none. Handles come from `allocate`. */
export function attachRecord(owner: CadObject, key: string, record: XRecord, allocate: () => number): void {
  let dictionary = owner.xDictionary;
  if (dictionary === null) {
    dictionary = new CadDictionary();
    dictionary.handle = allocate();
    dictionary.owner = owner;
    owner.xDictionary = dictionary;
  }
  dictionary.remove(key);
  record.handle = allocate();
  dictionary.add(key, record);
}

/** The XRecord a dictionary holds under `key`, or null. */
export const recordIn = (dictionary: CadDictionary | null, key: string): XRecord | null => {
  const found = dictionary?.get(key) ?? null;
  return found instanceof XRecord ? found : null;
};

/** Takes the record out of its owner's extension dictionary, and the dictionary when it is empty. */
export function detachRecord(owner: CadObject, key: string): XRecord | null {
  const dictionary = owner.xDictionary;
  const record = recordIn(dictionary, key);
  if (dictionary === null || record === null) return null;
  dictionary.remove(key);
  if (dictionary.count === 0) owner.xDictionary = null;
  return record;
}
