import {
  MText,
  readKeyValues,
  STYLE_APP,
  TextEntity,
  headerCommand,
  entryDeleteCommand,
  entryCommand,
  writeKeyValues,
  type Command,
  type RecordObject,
  type RecordValue,
} from '@mintplayer/mercator-cad';
import { layerNameRefusal, type LayerNameRefusal } from '@mintplayer/mercator-cad';
import { entryRenameCommand } from './entry-rename';

// Text styles (annotation PRD D1, D2, F1): making, renaming, changing and removing the drawing's styles and setting the current one,
// as plans over the stored records (the way the cad library adds a layer or a linetype), and a text's size on paper.

/** What a text style holds as plain data: the dialog's form and the commands' answers. Angles are radians. */
export interface TextStyleSpec {
  readonly name: string;
  /** The font file: `arial.ttf`, `txt.shx`. A drawing keeps the name it had (D2); the page finds the font. */
  readonly font: string;
  readonly bigFont: string;
  /** A TrueType font's typeface (family) name, kept as AutoCAD keeps it; null for a style that has none. */
  readonly typeface: string | null;
  readonly bold: boolean;
  readonly italic: boolean;
  /** 0 leaves the height to every text; above 0 fixes it, and TEXT does not ask for one. */
  readonly fixedHeight: number;
  readonly widthFactor: number;
  readonly oblique: number;
  readonly backwards: boolean;
  readonly upsideDown: boolean;
}

/** A style with AutoCAD's defaults (Standard: `txt`, no fixed height, width 1). */
export const textStyleSpec = (over: Partial<TextStyleSpec> = {}): TextStyleSpec => ({
  name: 'Standard',
  font: 'txt.shx',
  bigFont: '',
  typeface: null,
  bold: false,
  italic: false,
  fixedHeight: 0,
  widthFactor: 1,
  oblique: 0,
  backwards: false,
  upsideDown: false,
  ...over,
});

/** What a command needs to know of a style: its name, and whether it fixes the height (then TEXT does not ask for one). */
export interface TextStyleInfo {
  readonly name: string;
  readonly fixedHeight: number;
}

/** What the text style dialog and the commands ask the worker to do. */
export type TextStyleOp =
  | { readonly op: 'create'; readonly spec: TextStyleSpec }
  | { readonly op: 'change'; readonly name: string; readonly changes: Partial<Omit<TextStyleSpec, 'name'>> }
  | { readonly op: 'rename'; readonly name: string; readonly to: string }
  /** Removes a style nothing uses; the worker checks the uses it can see (texts and dimension styles in all cells). */
  | { readonly op: 'remove'; readonly name: string }
  | { readonly op: 'current'; readonly name: string };

// ---- Records ----

const ACAD_APP = 'ACAD';
/** AutoCAD's typeface flags (DXF 1071 of the style's ACAD data): italic, bold, and the charset in the low byte. */
const ITALIC_BIT = 0x1000000;
const BOLD_BIT = 0x2000000;
/** Pitch and family: variable pitch, swiss; what AutoCAD writes for a TrueType style. */
const PITCH_FAMILY = 0x2200;

const isObject = (value: RecordValue | undefined): value is { [key: string]: RecordValue } => value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);

function groupOf(record: RecordObject, appIds: ReadonlyMap<string, string>): { [key: string]: RecordValue } | undefined {
  const groups = Array.isArray(record['extendedData']) ? record['extendedData'] : [];
  return groups.find((candidate): candidate is { [key: string]: RecordValue } => {
    if (!isObject(candidate)) return false;
    const app = candidate['appId'];
    if (!isObject(app)) return false;
    return app['name'] === ACAD_APP || (typeof app['$h'] === 'string' && appIds.get(app['$h']) === ACAD_APP);
  });
}

/** The typeface, bold and italic of a style record's ACAD data. */
export function typefaceOf(record: RecordObject, appIds: ReadonlyMap<string, string> = new Map()): { typeface: string | null; bold: boolean; italic: boolean } {
  const records = groupOf(record, appIds)?.['records'];
  const values = (Array.isArray(records) ? records : []).map((value) => (isObject(value) && isObject(value['$o']) ? (value['$o'] as { tag?: RecordValue; value?: RecordValue }) : {}));
  const name = values.find((value) => value.tag === 'ExtendedDataString')?.value;
  const flags = values.find((value) => value.tag === 'ExtendedDataInteger32')?.value;
  const bits = typeof flags === 'number' ? flags : 0;
  return { typeface: typeof name === 'string' && name !== '' ? name : null, bold: (bits & BOLD_BIT) !== 0, italic: (bits & ITALIC_BIT) !== 0 };
}

/** The record with its ACAD typeface data replaced; no typeface takes the group away. The record is not changed. */
export function withTypeface(record: RecordObject, typeface: string | null, bold: boolean, italic: boolean, appIds: ReadonlyMap<string, string> = new Map()): RecordObject {
  const existing = groupOf(record, appIds);
  const groups = (Array.isArray(record['extendedData']) ? record['extendedData'] : []).filter((group) => group !== existing);
  const changed: RecordObject = { ...record };
  if (typeface !== null && typeface !== '') {
    const flags = PITCH_FAMILY | (bold ? BOLD_BIT : 0) | (italic ? ITALIC_BIT : 0);
    const handle = [...appIds].find(([, known]) => known === ACAD_APP)?.[0];
    const appId = existing !== undefined && existing['appId'] !== undefined ? existing['appId'] : handle !== undefined ? { $h: handle } : { $t: 'AppId', name: ACAD_APP };
    groups.push({
      $t: 'ExtendedData',
      appId,
      records: [{ $o: { tag: 'ExtendedDataString', value: typeface } }, { $o: { tag: 'ExtendedDataInteger32', value: flags } }],
    });
  }
  if (groups.length === 0) delete changed['extendedData'];
  else changed['extendedData'] = groups;
  return changed;
}

const MIRROR_BACKWARD = 2;
const MIRROR_UPSIDE_DOWN = 4;

/** The spec of a style record. */
export function textStyleSpecOf(record: RecordObject, appIds: ReadonlyMap<string, string> = new Map()): TextStyleSpec {
  const number = (key: string, otherwise: number): number => (typeof record[key] === 'number' ? (record[key] as number) : otherwise);
  const text = (key: string): string => (typeof record[key] === 'string' ? (record[key] as string) : '');
  const mirror = number('mirrorFlag', 0);
  return {
    name: text('name'),
    font: text('filename'),
    bigFont: text('bigFontFilename'),
    ...typefaceOf(record, appIds),
    fixedHeight: number('height', 0),
    widthFactor: number('width', 1),
    oblique: number('obliqueAngle', 0),
    backwards: (mirror & MIRROR_BACKWARD) !== 0,
    upsideDown: (mirror & MIRROR_UPSIDE_DOWN) !== 0,
  };
}

/** The record of a spec: `base` (the table's first style, say) gives the members the spec does not hold; the table is the owner. */
export function textStyleRecord(spec: TextStyleSpec, table: string, base: RecordObject | null = null, appIds: ReadonlyMap<string, string> = new Map()): RecordObject {
  const record: RecordObject = { ...(base ?? { $t: 'TextStyle' }) };
  delete record['xDictionary'];
  delete record['reactors'];
  record['name'] = spec.name;
  record['owner'] = { $h: table };
  return applySpec(record, spec, appIds);
}

function applySpec(record: RecordObject, spec: TextStyleSpec, appIds: ReadonlyMap<string, string>): RecordObject {
  const changed: RecordObject = { ...record, filename: spec.font, bigFontFilename: spec.bigFont, height: spec.fixedHeight, width: spec.widthFactor, obliqueAngle: spec.oblique };
  changed['mirrorFlag'] = (spec.backwards ? MIRROR_BACKWARD : 0) | (spec.upsideDown ? MIRROR_UPSIDE_DOWN : 0);
  return withTypeface(changed, spec.typeface, spec.bold, spec.italic, appIds);
}

/** Why a style cannot be removed. */
export type StyleRefusal = LayerNameRefusal | 'unknown' | 'standard' | 'current' | 'inUse';

/** The command that makes a style (refused for a name a style cannot have, or that the table has). */
export function textStyleCreateCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  spec: TextStyleSpec,
  handle: number,
  template: RecordObject | null = null,
  appIds: ReadonlyMap<string, string> = new Map(),
): Command | { readonly refused: LayerNameRefusal } {
  // Not textStyleAddCommand, which drops the extended data of the record it copies: the typeface is in it.
  return entryCommand(commandName, table, textStyleRecord(spec, table[0], template, appIds), handle);
}

/** The command that changes a style's font, shape and height. Every text that uses the style follows. */
export function textStyleChangeCommand(
  commandName: string,
  current: readonly [string, RecordObject],
  changes: Partial<Omit<TextStyleSpec, 'name'>>,
  appIds: ReadonlyMap<string, string> = new Map(),
): Command {
  const spec = { ...textStyleSpecOf(current[1], appIds), ...changes };
  return {
    name: commandName,
    operations: [{ op: 'put', handle: current[0], record: applySpec(current[1], spec, appIds) }],
    inverses: [{ op: 'put', handle: current[0], record: current[1] }],
  };
}

/** Renames a style; every text that names it by its record keeps it. `Standard` cannot be renamed, as in AutoCAD. */
export function textStyleRenameCommand(
  commandName: string,
  table: readonly [string, RecordObject],
  current: readonly [string, RecordObject],
  newName: string,
): Command | { readonly refused: LayerNameRefusal | 'standard' } {
  if (String(current[1]['name'] ?? '').toUpperCase() === 'STANDARD') return { refused: 'standard' };
  return entryRenameCommand(commandName, table, current, newName, layerNameRefusal);
}

/**
 * Removes a style when nothing uses it: not `Standard`, not the current one, and `uses` (the page's count of texts, attributes and
 * dimension styles that name it; null when it cannot tell, which the worker then checks) is not above 0.
 */
export function textStyleRemovePlan(
  commandName: string,
  table: readonly [string, RecordObject],
  current: readonly [string, RecordObject],
  currentName: string,
  uses: number | null,
): Command | { readonly refused: StyleRefusal } {
  const name = String(current[1]['name'] ?? '').toUpperCase();
  if (name === 'STANDARD') return { refused: 'standard' };
  if (name === currentName.toUpperCase()) return { refused: 'current' };
  if (uses !== null && uses > 0) return { refused: 'inUse' };
  return entryDeleteCommand(commandName, table, current[0], current[1]);
}

/** Sets the current style (TEXTSTYLE): a member of the header. */
export const currentTextStyleCommand = (commandName: string, header: RecordObject | undefined, name: string): Command => headerCommand(commandName, header, { currentTextStyleName: name }, []);

// ---- Size on paper (D1) ----

/** A text's size on paper, in mm, and the drawing's scale n of 1:n it was written at. */
export interface PaperHeight {
  readonly mm: number;
  readonly scale: number;
}

/**
 * The height in drawing units of `mm` on paper at 1:`scale`, as a print-size symbol's size is (styles PRD D4, D29: n/1000 metres). `unitsPerMetre`
 * is the drawing's own (`unitsPerMetreOf`, drawing-units.ts): 1 for metres and for a drawing without a unit, 1000 for millimetres.
 */
export const paperToWorld = (mm: number, scale: number, unitsPerMetre = 1): number => (mm * scale * unitsPerMetre) / 1000;

/** The size on paper of a drawing-unit height at 1:`scale`. */
export const worldToPaper = (height: number, scale: number, unitsPerMetre = 1): number => (height * 1000) / (scale * unitsPerMetre);

type PaperText = TextEntity | MText;

/** The size on paper the text is kept in (STYLE_APP `size` = `print`, `paperHeight`, `printScale`); null for a text in metres. */
export function paperHeightOf(text: TextEntity | MText): PaperHeight | null {
  const marks = readKeyValues(text, STYLE_APP);
  const [mm, scale] = [marks.get('paperHeight'), marks.get('printScale')];
  return marks.get('size') === 'print' && typeof mm === 'number' && typeof scale === 'number' ? { mm, scale } : null;
}

/**
 * Gives a text a height of `mm` on paper at 1:`scale`, kept as such: its height becomes the drawing-unit height, and its marks say
 * it follows the scale when that changes (`rescalePaperText`). The drawing has to register STYLE_APP.
 */
export function setPaperHeight(text: TextEntity | MText, mm: number, scale: number, unitsPerMetre = 1): void {
  text.height = paperToWorld(mm, scale, unitsPerMetre);
  const marks = readKeyValues(text, STYLE_APP);
  marks.set('size', 'print');
  marks.set('printScale', scale);
  marks.set('paperHeight', mm);
  writeKeyValues(text, STYLE_APP, marks);
}

/** A height in drawing units given by hand: the text no longer follows the scale. */
export function clearPaperHeight(text: TextEntity | MText): void {
  const marks = readKeyValues(text, STYLE_APP);
  if (marks.get('size') !== 'print') return;
  for (const key of ['size', 'printScale', 'paperHeight']) marks.delete(key);
  writeKeyValues(text, STYLE_APP, marks);
}

/**
 * The drawing's scale became 1:`scale` (D1): a text kept on paper takes the height `mm` has there; an MTEXT's box widens by the
 * same ratio, so its lines break where they did. Returns whether it changed the text. Pass a detached copy.
 */
export function rescalePaperText(text: TextEntity | MText, scale: number, unitsPerMetre = 1): boolean {
  const paper = paperHeightOf(text);
  if (paper === null || paper.scale === scale) return false;
  const ratio = scale / paper.scale;
  text.height = paperToWorld(paper.mm, scale, unitsPerMetre);
  if (text instanceof MText) text.rectangleWidth *= ratio;
  const marks = readKeyValues(text, STYLE_APP);
  marks.set('printScale', scale);
  writeKeyValues(text, STYLE_APP, marks);
  return true;
}

/** Whether an entity can be given a size on paper. */
export const isPaperText = (entity: unknown): entity is PaperText => entity instanceof TextEntity || entity instanceof MText;
