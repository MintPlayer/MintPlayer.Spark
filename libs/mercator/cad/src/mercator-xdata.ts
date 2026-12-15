import { AppId, ExtendedData, type CadObject, type ExtendedDataRecord } from './generated/cadobject';

// Mercator's own data on a DWG or DXF object (docs/mercator_styles_symbols_PRD.md §3), as extended data, which a DWG and
// a DXF both carry and other programs keep. The node links have the application id MERCATOR (snap/src/nodes.ts, read as
// triples); every other concern has an application id of its own, so that each reader parses one shape only:
//
// - MERCATOR_STYLE: key/value pairs. A style drawing's item settings on its LAYER (D23: kind, size, display, rotatable,
//   north), a hotspot's or snap point's role on its POINT (D23), and a copied item's source on its BLOCK or LTYPE (D25).
// - MERCATOR_LAYER: key/value pairs on a LAYER record: `noSnap` for the Frozen state (D43).
// - MERCATOR_VIEW: key/value pairs on a VIEWPORT: `correction`, the factor for texts and line weights, a real above 0 (annotation
//   and plotting PRD D22).
// - MERCATOR_FIELD: key/value pairs on an ATTDEF and its ATTRIBs: the field a value was made from (annotation PRD D21).
// - MERCATOR_COMMENT: a shape's comment (D42), as strings of at most 255 bytes of UTF-8, joined when read.
// - MERCATOR_SURVEY: key/value pairs on a survey point: how well it was measured, the survey it belongs to and the code its
//   lines were drawn with; and on a line drawn from codes: its code and its form then (docs/mercator_surveying_PRD.md D17, D30).
// - MERCATOR_ANNOT: key/value pairs of the annotation (annotation PRD D7, D8, D23): which line a label belongs to, what a table, a
//   legend, a north arrow or a scale bar was made with (on its INSERT), and that a typed number is meant.
//
// A key is a string record; its value is the next record: a string, a real for a number, or a 16-bit integer for a
// boolean. The export registers each application id (§5.43 of docs/mercator_PRD.md).

/** Key/value pairs: a style drawing's item, a hotspot's role, a copied item's source (styles PRD D23, D25). */
export const STYLE_APP = 'MERCATOR_STYLE';
/** Key/value pairs on a LAYER record: `noSnap` (styles PRD D43). */
export const LAYER_APP = 'MERCATOR_LAYER';
/** Key/value pairs on a viewport: `correction` (annotation and plotting PRD D22). */
export const VIEW_APP = 'MERCATOR_VIEW';
/** Key/value pairs on an ATTDEF and its ATTRIBs: the field of a value (annotation and plotting PRD D21). */
export const FIELD_APP = 'MERCATOR_FIELD';
/** Key/value pairs of labels, tables and dimensions (annotation and plotting PRD D7, D8, D23). */
export const ANNOT_APP = 'MERCATOR_ANNOT';
/** On the INSERT of a table, a legend, a north arrow or a scale bar: which one it is. */
export const TABLE_ID = 'tableId';
/** What the `tableId` of a north arrow starts with; the view it follows comes after it. */
export const NORTH_TABLE = 'north:';
/** A shape's comment (styles PRD D42). */
export const COMMENT_APP = 'MERCATOR_COMMENT';
/** Key/value pairs on a survey point and on a line drawn from codes (docs/mercator_surveying_PRD.md D17, D30). */
export const SURVEY_APP = 'MERCATOR_SURVEY';

/** A value of a key/value pair: a string, a number (a real) or a boolean (a 16-bit integer). */
export type XDataValue = string | number | boolean;

/** The most bytes of UTF-8 one string record holds in a DXF (group 1000). */
export const XDATA_STRING_BYTES = 255;

const groupOf = (object: CadObject, app: string): ExtendedData | undefined =>
  (object.extendedData ?? []).find((data) => data.appId.name === app);

/** Replaces the object's group of `app` by `records`; no records takes the group away. Other applications' stay. */
function setGroup(object: CadObject, app: string, records: ExtendedDataRecord[]): void {
  const had = groupOf(object, app);
  const kept = (object.extendedData ?? []).filter((data) => data.appId.name !== app);
  if (records.length > 0) kept.push(new ExtendedData(had?.appId ?? new AppId(app), records));
  object.extendedData = kept.length === 0 ? null : kept;
}

/** The key/value pairs of the object's group of `app`; empty when it has none. A key without a readable value is skipped. */
export function readKeyValues(object: CadObject, app: string): Map<string, XDataValue> {
  const values = new Map<string, XDataValue>();
  const records = groupOf(object, app)?.records ?? [];
  for (let i = 0; i + 1 < records.length; i += 2) {
    const [key, value] = [records[i], records[i + 1]];
    if (key.tag !== 'ExtendedDataString') continue;
    if (value.tag === 'ExtendedDataString') values.set(key.value, value.value);
    else if (value.tag === 'ExtendedDataReal') values.set(key.value, value.value);
    else if (value.tag === 'ExtendedDataInteger16') values.set(key.value, value.value !== 0);
  }
  return values;
}

/** Whether an insert is one of Mercator's north arrows. */
export function isNorthArrow(insert: CadObject): boolean {
  const id = readKeyValues(insert, ANNOT_APP).get(TABLE_ID);
  return typeof id === 'string' && id.startsWith(NORTH_TABLE);
}

/** Sets these pairs among those of the object's group of `app`; null takes a pair away. */
export function changeKeyValues(object: CadObject, app: string, change: Readonly<Record<string, XDataValue | null>>): void {
  const values = readKeyValues(object, app);
  for (const [key, value] of Object.entries(change)) {
    if (value === null) values.delete(key);
    else values.set(key, value);
  }
  writeKeyValues(object, app, values);
}

/** Replaces the object's group of `app` by these pairs, in their order; none takes the group away. */
export function writeKeyValues(object: CadObject, app: string, values: ReadonlyMap<string, XDataValue> | Readonly<Record<string, XDataValue>>): void {
  const pairs = values instanceof Map ? [...values] : Object.entries(values);
  const records: ExtendedDataRecord[] = [];
  for (const [key, value] of pairs) {
    records.push({ tag: 'ExtendedDataString', value: key });
    if (typeof value === 'string') records.push({ tag: 'ExtendedDataString', value });
    else if (typeof value === 'number') records.push({ tag: 'ExtendedDataReal', value });
    else records.push({ tag: 'ExtendedDataInteger16', value: value ? 1 : 0 });
  }
  setGroup(object, app, records);
}

/** The text of the object's group of `app`: its string records, joined; empty when it has none. */
export function readText(object: CadObject, app: string): string {
  return (groupOf(object, app)?.records ?? []).map((record) => (record.tag === 'ExtendedDataString' ? record.value : '')).join('');
}

/** Splits text into pieces of at most `XDATA_STRING_BYTES` bytes of UTF-8, never inside a character. */
export function splitText(text: string): string[] {
  const encoder = new TextEncoder();
  const pieces: string[] = [];
  let piece = '';
  let bytes = 0;
  for (const character of text) {
    const size = encoder.encode(character).length;
    if (bytes + size > XDATA_STRING_BYTES) {
      pieces.push(piece);
      piece = '';
      bytes = 0;
    }
    piece += character;
    bytes += size;
  }
  if (piece.length > 0) pieces.push(piece);
  return pieces;
}

/** Replaces the object's group of `app` by the text, split into string records; empty text takes the group away. */
export function writeText(object: CadObject, app: string, text: string): void {
  setGroup(
    object,
    app,
    splitText(text).map((value): ExtendedDataRecord => ({ tag: 'ExtendedDataString', value })),
  );
}
