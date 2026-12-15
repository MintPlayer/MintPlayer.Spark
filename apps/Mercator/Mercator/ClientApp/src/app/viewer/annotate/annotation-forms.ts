import type { AttributeField, AttributeSpec, FieldKind, TextStyleOp, TextStyleSpec } from '@mintplayer/mercator-snap';

// What the dialogs of attributes and text styles hold between opening and answering (annotation PRD M2, M6), as plain functions.

/** A number as a surveyor types it: a decimal comma too; null for anything else. */
export function typedNumber(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(value) ? value : null;
}

/** The kinds a field can have, and 'none' for an attribute that is plain text. */
export const FIELD_CHOICES: readonly (FieldKind | 'none')[] = ['none', 'scale', 'date', 'coordinateSystem', 'sheetNumber', 'sheetName', 'drawingName', 'sheetCount'];

/** The attribute definition's form. The height is typed as text, as the page's fields are. */
export interface AttributeForm {
  tag: string;
  prompt: string;
  value: string;
  style: string | null;
  height: string;
  invisible: boolean;
  constant: boolean;
  verify: boolean;
  preset: boolean;
  multiline: boolean;
  field: FieldKind | 'none';
}

export const formOfAttribute = (spec: AttributeSpec): AttributeForm => ({
  tag: spec.tag,
  prompt: spec.prompt,
  value: spec.value,
  style: spec.style,
  height: String(spec.height),
  invisible: spec.invisible,
  constant: spec.constant,
  verify: spec.verify,
  preset: spec.preset,
  multiline: spec.multiline,
  field: spec.field?.kind ?? 'none',
});

/** Whether the form can be answered: a tag without spaces, and a height above 0. */
export const attributeFormProblem = (form: AttributeForm): 'tag' | 'height' | null => {
  if (form.tag.trim() === '' || /\s/.test(form.tag.trim())) return 'tag';
  const height = typedNumber(form.height);
  return height === null || height <= 0 ? 'height' : null;
};

/** The spec the form makes, from the one it started from. */
export function specOfForm(base: AttributeSpec, form: AttributeForm): AttributeSpec {
  const field: AttributeField | null = form.field === 'none' ? null : { kind: form.field, format: base.field?.kind === form.field ? base.field.format : null };
  return {
    ...base,
    tag: form.tag.trim(),
    prompt: form.prompt,
    value: form.value,
    style: form.style,
    height: typedNumber(form.height) ?? base.height,
    invisible: form.invisible,
    constant: form.constant,
    verify: form.verify,
    preset: form.preset,
    multiline: form.multiline,
    field,
  };
}

/** What differs between two specs: the changes of an edit of an existing definition. */
export function specChanges(base: AttributeSpec, next: AttributeSpec): Partial<AttributeSpec> {
  const changes: { -readonly [K in keyof AttributeSpec]?: AttributeSpec[K] } = {};
  for (const key of Object.keys(next) as (keyof AttributeSpec)[]) {
    if (JSON.stringify(base[key]) !== JSON.stringify(next[key])) (changes as Record<string, unknown>)[key] = next[key];
  }
  return changes;
}

// ---- Text styles ----

/** One row of the text styles' form: the style as it was (null for a new one), as it is now, and whether it goes. */
export interface StyleEntry {
  readonly id: number;
  readonly original: TextStyleSpec | null;
  spec: TextStyleSpec;
  removed: boolean;
}

export const entriesOf = (styles: readonly TextStyleSpec[]): StyleEntry[] => styles.map((spec, id) => ({ id, original: spec, spec, removed: false }));

/** A new style, named after the template's, with a number that no style has. */
export function newEntry(entries: readonly StyleEntry[], template: TextStyleSpec): StyleEntry {
  const names = new Set(entries.filter((entry) => !entry.removed).map((entry) => entry.spec.name.toUpperCase()));
  let n = 1;
  while (names.has(`STYLE${n}`)) n++;
  return { id: Math.max(-1, ...entries.map((entry) => entry.id)) + 1, original: null, spec: { ...template, name: `Style${n}` }, removed: false };
}

const sameStyle = (a: TextStyleSpec, b: TextStyleSpec): boolean => (Object.keys(a) as (keyof TextStyleSpec)[]).every((key) => key === 'name' || a[key] === b[key]);

/**
 * The ops the form answers with: what goes first, then the new names, the new styles, the changes, and the current style last.
 * A style that is new and removed in the same form is no op at all.
 */
export function styleOps(entries: readonly StyleEntry[], current: { readonly was: string | null; readonly now: string | null }): TextStyleOp[] {
  const ops: TextStyleOp[] = [];
  for (const entry of entries) if (entry.removed && entry.original !== null) ops.push({ op: 'remove', name: entry.original.name });
  const kept = entries.filter((entry) => !entry.removed);
  for (const entry of kept) if (entry.original !== null && entry.original.name !== entry.spec.name) ops.push({ op: 'rename', name: entry.original.name, to: entry.spec.name });
  for (const entry of kept) if (entry.original === null) ops.push({ op: 'create', spec: entry.spec });
  for (const entry of kept) {
    if (entry.original === null || sameStyle(entry.original, entry.spec)) continue;
    const { name: _, ...changes } = entry.spec;
    ops.push({ op: 'change', name: entry.spec.name, changes });
  }
  if (current.now !== null && current.now !== current.was) ops.push({ op: 'current', name: current.now });
  return ops;
}
