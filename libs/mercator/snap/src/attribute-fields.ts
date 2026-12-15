import { changeKeyValues, readKeyValues, type CadObject } from '@mintplayer/mercator-cad';
import { crsName } from '@mintplayer/mercator-core';

// Attributes that fill themselves in (annotation PRD D11): a title block's scale, date, coordinate system, sheet number,
// sheet name, drawing name and number of sheets. How an attribute says so is Mercator's own xdata on its ATTDEF, in the group
// MERCATOR_FIELD (key/value pairs, as the other Mercator groups). The value of the ATTDEF and of every ATTRIB stays plain
// text, so another program shows what Mercator wrote and just doesn't update it.

/** The application id of the group: the export registers it, as it does the other Mercator groups (main PRD §5.43). */
export const FIELD_APP = 'MERCATOR_FIELD';

/** What an attribute fills itself in with. */
export type FieldKind = 'scale' | 'date' | 'coordinateSystem' | 'sheetNumber' | 'sheetName' | 'drawingName' | 'sheetCount';

export const FIELD_KINDS: readonly FieldKind[] = ['scale', 'date', 'coordinateSystem', 'sheetNumber', 'sheetName', 'drawingName', 'sheetCount'];

/** A field: its kind, and optionally how it is written (a date's pattern `dd/MM/yyyy`, a scale's `1:{n}`). */
export interface AttributeField {
  readonly kind: FieldKind;
  readonly format: string | null;
}

/** What the page knows when it fills a sheet's fields in. A value it does not know is null, and the attribute keeps its text. */
export interface FieldContext {
  /** The sheet's scale as `n` of 1:n. */
  readonly scale: number | null;
  /** The day the date fields take; null where they keep their text, as when another sheet is renamed (annotation PRD D43). */
  readonly date: Date | null;
  /** The drawing's coordinate system as the page names it (an EPSG name). */
  readonly coordinateSystem: string | null;
  /** The sheet's place among the sheets, from 1. */
  readonly sheetNumber: number | null;
  readonly sheetName: string | null;
  readonly drawingName: string | null;
  readonly sheetCount: number | null;
}

const DEFAULT_FORMAT: Partial<Record<FieldKind, string>> = { scale: '1:{n}', date: 'dd/MM/yyyy' };

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** A date as a pattern writes it: `yyyy`, `yy`, `MM`, `dd`, in UTC-free local fields of the date given. */
export function formatDate(date: Date, pattern: string): string {
  return pattern
    .replace(/yyyy/g, pad(date.getFullYear(), 4))
    .replace(/yy/g, pad(date.getFullYear() % 100))
    .replace(/MM/g, pad(date.getMonth() + 1))
    .replace(/dd/g, pad(date.getDate()));
}

/** The text of one field for a context, or null when the context does not have what it needs. */
/** A coordinate system as a plan names it: `Lambert 72 (EPSG:31370)` for one Mercator knows by name, else as it was given. */
const systemText = (code: string): string => {
  const name = crsName(code);
  return name === code ? code : `${name} (${code})`;
};

export function fieldText(field: AttributeField, context: FieldContext): string | null {
  const format = field.format ?? DEFAULT_FORMAT[field.kind] ?? null;
  switch (field.kind) {
    case 'scale':
      return context.scale === null ? null : (format ?? '1:{n}').replace('{n}', String(context.scale));
    case 'date':
      return context.date === null ? null : formatDate(context.date, format ?? 'dd/MM/yyyy');
    case 'coordinateSystem':
      return context.coordinateSystem === null ? null : systemText(context.coordinateSystem);
    case 'sheetNumber':
      return context.sheetNumber === null ? null : String(context.sheetNumber);
    case 'sheetName':
      return context.sheetName;
    case 'drawingName':
      return context.drawingName;
    case 'sheetCount':
      return context.sheetCount === null ? null : String(context.sheetCount);
  }
}

/** The field an ATTDEF (or any object) carries, or null for a plain attribute. */
export function fieldOf(object: CadObject): AttributeField | null {
  const pairs = readKeyValues(object, FIELD_APP);
  const kind = pairs.get('kind');
  if (typeof kind !== 'string' || !(FIELD_KINDS as readonly string[]).includes(kind)) return null;
  const format = pairs.get('format');
  return { kind: kind as FieldKind, format: typeof format === 'string' && format !== '' ? format : null };
}

/** Writes or, with null, takes away the field of an ATTDEF, in place. The drawing has to register `FIELD_APP`. */
export function setField(object: CadObject, field: AttributeField | null): void {
  changeKeyValues(object, FIELD_APP, { kind: field?.kind ?? null, format: field?.format ?? null });
}

/**
 * The values to write for a context (D11): for each attribute that fills itself in, by its tag (as written, matched without
 * regard to case by whoever applies them), the text for the context. An attribute whose value the context lacks is left out,
 * so it keeps the text it has. Pure: nothing is written.
 */
export function fieldValues(fields: readonly { readonly tag: string; readonly field: AttributeField | null }[], context: FieldContext): Map<string, string> {
  const values = new Map<string, string>();
  for (const { tag, field } of fields) {
    if (field === null) continue;
    const text = fieldText(field, context);
    if (text !== null) values.set(tag, text);
  }
  return values;
}
