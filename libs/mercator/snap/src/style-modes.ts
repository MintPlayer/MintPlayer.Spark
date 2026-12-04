import { Color } from '@mintplayer/mercator-cad';
import { formatColor, nearestLineWeight, parseColor, type PropertyValue } from './properties';

/**
 * The style properties that can be ByLayer or ByBlock, each shown as a mode first and then the field the mode needs
 * (docs/mercator_PRD.md §5.55, D72/D73): the properties sidebar's `MercatorShape` and the Style dialog's types name
 * their attributes after this table, and `properties-model.test.ts` holds the model to it. A mode's value is never also
 * an entry of its field.
 *
 * The modes are the lookups' keys: `MercatorColorMode` (ByLayer, ByBlock, Index, TrueColor), `MercatorStyleMode`
 * (ByLayer, ByBlock, Value) and `MercatorLineweightMode` (those and Default).
 */
export interface StyleModeGroup {
  /** The property row the group edits. */
  readonly row: 'color' | 'linetype' | 'lineweight' | 'transparency';
  /** The mode attribute, and the lookup it takes its modes from. */
  readonly mode: string;
  readonly lookup: string;
  /** The attributes a mode shows, at most one at a time. */
  readonly fields: readonly string[];
  /** A row's value as its mode and the fields' values. */
  split(value: PropertyValue): { mode: string; fields: Record<string, unknown> };
  /** The field the mode shows, or null (ByLayer, ByBlock, Default, or no mode while the selection varies). */
  shown(mode: string | null): string | null;
  /** What a field the mode shows starts from when it holds nothing: the selection's own value if it has one. */
  start(field: string, previous: PropertyValue | null): unknown;
  /** The row value the mode and its field give, or null when they give none (an empty or impossible field). */
  join(mode: string | null, fields: Readonly<Record<string, unknown>>): PropertyValue | null;
}

const BY_LAYER_COLOR = 256;
const BY_BLOCK_COLOR = 0;
/** The index a new index colour starts from: white/black, AutoCAD's own default. */
const DEFAULT_COLOR_INDEX = 7;
/** The weight a specific lineweight starts from: AutoCAD's $LWDEFAULT, 0.25 mm. */
const DEFAULT_LINEWEIGHT_MM = 0.25;

const empty = (value: unknown): boolean => value === null || value === undefined || value === '';

/** A colour's RGB as #rrggbb: what an index colour looks like, for a true colour started from it. */
function hexOf(value: number): string {
  const color = new Color(value);
  return `#${[color.r, color.g, color.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** The colour mode of a stored colour (#753, D14). */
function colorModeOf(value: number): 'ByLayer' | 'ByBlock' | 'Index' | 'TrueColor' {
  if (value === BY_LAYER_COLOR) return 'ByLayer';
  if (value === BY_BLOCK_COLOR) return 'ByBlock';
  return new Color(value).isTrueColor ? 'TrueColor' : 'Index';
}

const colorGroup: StyleModeGroup = {
  row: 'color',
  mode: 'ColorMode',
  lookup: 'MercatorColorMode',
  fields: ['ColorIndex', 'TrueColor'],
  split: (value) => {
    const mode = colorModeOf(value as number);
    return { mode, fields: { ColorIndex: mode === 'Index' ? value : null, TrueColor: mode === 'TrueColor' ? formatColor(value as number) : null } };
  },
  shown: (mode) => (mode === 'Index' ? 'ColorIndex' : mode === 'TrueColor' ? 'TrueColor' : null),
  start: (field, previous) => {
    const known = typeof previous === 'number' ? previous : null;
    if (field === 'ColorIndex') return known !== null && colorModeOf(known) === 'Index' ? known : DEFAULT_COLOR_INDEX;
    return known !== null && known !== BY_LAYER_COLOR && known !== BY_BLOCK_COLOR ? hexOf(known) : '#ffffff';
  },
  join: (mode, fields) => {
    switch (mode) {
      case 'ByLayer':
        return BY_LAYER_COLOR;
      case 'ByBlock':
        return BY_BLOCK_COLOR;
      case 'Index': {
        const n = Number(fields['ColorIndex']);
        return !empty(fields['ColorIndex']) && Number.isInteger(n) && n >= 1 && n <= 255 ? n : null;
      }
      case 'TrueColor':
        return typeof fields['TrueColor'] === 'string' ? parseColor(fields['TrueColor']) : null;
      default:
        return null;
    }
  },
};

/** Whether a linetype name is the drawing's ByLayer or ByBlock record. */
const isByName = (name: unknown, by: 'ByLayer' | 'ByBlock'): boolean => typeof name === 'string' && name.toLowerCase() === by.toLowerCase();

const linetypeGroup: StyleModeGroup = {
  row: 'linetype',
  mode: 'LinetypeMode',
  lookup: 'MercatorStyleMode',
  fields: ['Linetype'],
  split: (value) => {
    if (isByName(value, 'ByLayer')) return { mode: 'ByLayer', fields: { Linetype: null } };
    if (isByName(value, 'ByBlock')) return { mode: 'ByBlock', fields: { Linetype: null } };
    return { mode: 'Value', fields: { Linetype: value } };
  },
  shown: (mode) => (mode === 'Value' ? 'Linetype' : null),
  start: (_, previous) => (typeof previous === 'string' && !isByName(previous, 'ByLayer') && !isByName(previous, 'ByBlock') ? previous : 'Continuous'),
  join: (mode, fields) => {
    if (mode === 'ByLayer' || mode === 'ByBlock') return mode;
    const name = fields['Linetype'];
    return mode === 'Value' && typeof name === 'string' && name !== '' && !isByName(name, 'ByLayer') && !isByName(name, 'ByBlock') ? name : null;
  },
};

const LINEWEIGHT_MODES: Readonly<Record<number, string>> = { [-1]: 'ByLayer', [-2]: 'ByBlock', [-3]: 'Default' };

const lineweightGroup: StyleModeGroup = {
  row: 'lineweight',
  mode: 'LineweightMode',
  lookup: 'MercatorLineweightMode',
  fields: ['Lineweight'],
  split: (value) => {
    const n = value as number;
    return n < 0 ? { mode: LINEWEIGHT_MODES[n] ?? 'Default', fields: { Lineweight: null } } : { mode: 'Value', fields: { Lineweight: n / 100 } };
  },
  shown: (mode) => (mode === 'Value' ? 'Lineweight' : null),
  start: (_, previous) => (typeof previous === 'number' && previous >= 0 ? previous / 100 : DEFAULT_LINEWEIGHT_MM),
  join: (mode, fields) => {
    if (mode === 'ByLayer') return -1;
    if (mode === 'ByBlock') return -2;
    if (mode === 'Default') return -3;
    const mm = Number(fields['Lineweight']);
    // Millimetres, rounded to the nearest supported weight (D74).
    return mode === 'Value' && !empty(fields['Lineweight']) && Number.isFinite(mm) && mm >= 0 ? nearestLineWeight(mm * 100) : null;
  },
};

const transparencyGroup: StyleModeGroup = {
  row: 'transparency',
  mode: 'TransparencyMode',
  lookup: 'MercatorStyleMode',
  fields: ['Transparency'],
  split: (value) => {
    if (value === -1) return { mode: 'ByLayer', fields: { Transparency: null } };
    if (value === 100) return { mode: 'ByBlock', fields: { Transparency: null } };
    return { mode: 'Value', fields: { Transparency: value } };
  },
  shown: (mode) => (mode === 'Value' ? 'Transparency' : null),
  start: (_, previous) => (typeof previous === 'number' && previous >= 0 && previous <= 90 ? previous : 0),
  join: (mode, fields) => {
    if (mode === 'ByLayer') return -1;
    if (mode === 'ByBlock') return 100;
    const percent = Number(fields['Transparency']);
    // A whole percent, as the drawing stores it (color.pg's Transparency): 0 to 90.
    return mode === 'Value' && !empty(fields['Transparency']) && Number.isFinite(percent) && percent >= 0 && percent <= 90 ? Math.round(percent) : null;
  },
};

/** Every style mode group, in the sidebar's order. */
export const STYLE_MODE_GROUPS: readonly StyleModeGroup[] = [colorGroup, linetypeGroup, lineweightGroup, transparencyGroup];

/** The group a row key belongs to, if it is one of them. */
export function styleModeGroupOfRow(row: string): StyleModeGroup | undefined {
  return STYLE_MODE_GROUPS.find((group) => group.row === row);
}

/** The group an attribute belongs to, its mode or one of its fields, named with `prefix` (the Style dialog's Fill, Border). */
export function styleModeGroupOf(name: string, prefix = ''): StyleModeGroup | undefined {
  if (!name.startsWith(prefix)) return undefined;
  const bare = name.slice(prefix.length);
  return STYLE_MODE_GROUPS.find((group) => group.mode === bare || group.fields.includes(bare));
}
