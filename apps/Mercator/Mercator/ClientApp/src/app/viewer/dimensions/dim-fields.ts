import { arrowBlockName, arrowKindOf, defaultDimStyle, type ArrowKind, type DimStyle } from '@mintplayer/mercator-annotate';
import { paperMmOf, storedOfPaperMm, type DimStyleField } from '@mintplayer/mercator-snap';

// The fields of a dimension style as a form sees them (annotation PRD D4, D5, M10): in groups with plain names, sizes in mm on paper
// (D1), and the reading and writing of one field's value. Pure functions; the components only show what these give.

/** The groups of the form, in the order they are shown. The library's `units` is split in two: how a number is written, and what it is measured in. */
export type DimFieldGroup = 'lines' | 'arrows' | 'text' | 'fit' | 'numbers' | 'units';

export const DIM_FIELD_GROUPS: readonly DimFieldGroup[] = ['lines', 'arrows', 'text', 'fit', 'numbers', 'units'];

/** The group a field is shown in. */
export function groupOf(field: DimStyleField): DimFieldGroup {
  if (field.group !== 'units') return field.group;
  return field.key === 'dimlfac' || field.key === 'dimpost' ? 'units' : 'numbers';
}

/** The fields of one group, in the order the library lists them. */
export const fieldsOfGroup = (fields: readonly DimStyleField[], group: DimFieldGroup): DimStyleField[] => fields.filter((f) => groupOf(f) === group);

/** The key of a field's name, `app.dimField_<variable>`. The page owns the words. */
export const fieldLabelKey = (field: DimStyleField): string => `app.dimField_${field.key}`;
export const groupLabelKey = (group: DimFieldGroup): string => `app.dimGroup_${group}`;
export const choiceLabelKey = (field: DimStyleField, choice: string | number): string => `app.dim_${field.key}_${choice}`;

/** What a field shows: a number (mm on paper for a size), a switch, or a text. */
export type FieldValue = number | boolean | string;

const round = (value: number): number => Math.round(value * 1e6) / 1e6;

/**
 * The value a field shows for a style. A size is in mm on paper at the drawing's scale 1:`scale` (`paperMmOf`): with its DIMSCALE, so a style
 * of another program shows what it draws.
 */
export function fieldValue(style: DimStyle, field: DimStyleField, unitsPerMetre: number, scale: number | null = null): FieldValue {
  const raw = style[field.key] as FieldValue;
  return field.kind === 'paperMm' ? round(paperMmOf(raw as number, style, unitsPerMetre, scale)) : raw;
}

/**
 * The change in the style when a field is given a value, as the style holds it; null for a value the field cannot take. `style` and `scale`
 * are what a size in mm is turned back with (`storedOfPaperMm`).
 */
export function fieldPatch(field: DimStyleField, value: FieldValue, unitsPerMetre: number, style: DimStyle = defaultDimStyle, scale: number | null = null): Partial<DimStyle> | null {
  switch (field.kind) {
    case 'bool':
      return typeof value === 'boolean' ? ({ [field.key]: value } as Partial<DimStyle>) : null;
    case 'text':
    case 'arrow':
      return typeof value === 'string' ? ({ [field.key]: value } as Partial<DimStyle>) : null;
    case 'choice': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) && (field.choices ?? []).includes(n) ? ({ [field.key]: n } as Partial<DimStyle>) : null;
    }
    case 'int': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 16 ? ({ [field.key]: n } as Partial<DimStyle>) : null;
    }
    case 'paperMm': {
      const n = typeof value === 'number' ? value : Number(value);
      return Number.isFinite(n) && n >= 0 ? ({ [field.key]: storedOfPaperMm(n, style, unitsPerMetre, scale) } as Partial<DimStyle>) : null;
    }
    case 'number': {
      const n = typeof value === 'number' ? value : Number(value);
      // A scale and a factor are never zero or negative; a rounding of 0 means none.
      const zeroAllowed = field.key === 'dimrnd';
      return Number.isFinite(n) && (zeroAllowed ? n >= 0 : n > 0) ? ({ [field.key]: n } as Partial<DimStyle>) : null;
    }
  }
}

/** A number as typed by a Belgian surveyor: a comma or a point for the decimals. NaN when it is none. */
export function parseNumber(text: string): number {
  const clean = text.trim().replace(',', '.');
  return clean === '' ? Number.NaN : Number(clean);
}

/** The fields whose value differs between two styles (the overrides of one dimension against its style). */
export function differingKeys(fields: readonly DimStyleField[], style: DimStyle, other: Partial<DimStyle>): ReadonlySet<keyof DimStyle> {
  const keys = new Set<keyof DimStyle>();
  for (const field of fields) {
    const value = other[field.key];
    if (value !== undefined && value !== style[field.key]) keys.add(field.key);
  }
  return keys;
}

/** The arrows the form offers, with the block name each is stored under ('' for the closed filled one). */
export const ARROW_CHOICES: readonly { readonly kind: Exclude<ArrowKind, 'user'>; readonly block: string }[] = (
  ['closed-filled', 'closed', 'closed-blank', 'open', 'open30', 'oblique', 'arch-tick', 'dot', 'dot-small', 'none'] as const
).map((kind) => ({ kind, block: arrowBlockName(kind) }));

/** The key of an arrow's name. */
export const arrowLabelKey = (kind: ArrowKind): string => `app.dimArrow_${kind}`;

/** The choice an arrow's block name stands for; a name of the drawing's own block is shown as it is, never replaced. */
export const arrowChoiceOf = (block: string): Exclude<ArrowKind, 'user'> | null => {
  const kind = arrowKindOf(block);
  return kind === 'user' ? null : ARROW_CHOICES.some((c) => c.kind === kind) ? kind : null;
};

/** A style a new style starts from when the drawing has none. */
export const startStyle: DimStyle = { ...defaultDimStyle };

/** A name for a copy: `Name (2)`, the first that no style has. */
export function copyName(base: string, taken: ReadonlySet<string>): string {
  const lower = new Set([...taken].map((n) => n.toLowerCase()));
  for (let i = 2; ; i++) {
    const name = `${base} (${i})`;
    if (!lower.has(name.toLowerCase())) return name;
  }
}
