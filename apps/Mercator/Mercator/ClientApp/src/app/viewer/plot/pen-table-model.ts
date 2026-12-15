import { Color } from '@mintplayer/mercator-cad';
import { allBlackPen, colorsAsTheyArePen, greyscalePen, newPenTable, ownPenStyle, type PenEnd, type PenJoin, type PenStyle, type PenTable } from '@mintplayer/mercator-plot/settings';
import type { Rgb } from '@mintplayer/mercator-render';

// The pen table editor's model (annotation PRD D15, M13): the changes it makes to a table, with no Angular. A table is edited as a copy:
// every change gives a new table, so the editor can say "changed" and the plot dialog never sees a half-edited one. A change goes to
// every style that is selected (several at once), each style's other fields stay as they are.

/** What the editor changes of a style. A field that is not there is left alone. */
export interface PenPatch {
  /** The plot colour; null is "the object's own". */
  color?: Rgb | null;
  grayscale?: boolean;
  /** 0 to 100. */
  screening?: number;
  /** In mm; 0 is "the object's own". */
  weightMm?: number;
  end?: PenEnd;
  join?: PenJoin;
  fillStyle?: number;
}

export const PEN_ENDS: readonly PenEnd[] = ['object', 'butt', 'square', 'round', 'diamond'];
export const PEN_JOINS: readonly PenJoin[] = ['object', 'miter', 'bevel', 'round', 'diamond'];

/** The fill styles the plot knows (the object's own and solid); a file's other numbers are kept as they are. */
export const FILL_OBJECT = 73;
export const FILL_SOLID = 64;

export const MAX_PEN_WEIGHT_MM = 10;

export const cloneTable = (table: PenTable): PenTable => structuredClone(table);

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** A patch with every number in its range: a screening is a whole number of per cent, a weight has no more than 3 decimals. */
export function cleanPatch(patch: PenPatch): PenPatch {
  const out: PenPatch = { ...patch };
  if (out.screening !== undefined) out.screening = Math.round(clamp(Number.isFinite(out.screening) ? out.screening : 100, 0, 100));
  if (out.weightMm !== undefined) out.weightMm = Math.round(clamp(Number.isFinite(out.weightMm) ? out.weightMm : 0, 0, MAX_PEN_WEIGHT_MM) * 1000) / 1000;
  if (out.color) out.color = [clamp(Math.round(out.color[0]), 0, 255), clamp(Math.round(out.color[1]), 0, 255), clamp(Math.round(out.color[2]), 0, 255)];
  return out;
}

/** The table with the patch applied to the styles at `indices`. The original is not touched; styles that are not named are shared. */
export function patchStyles(table: PenTable, indices: Iterable<number>, patch: PenPatch): PenTable {
  const clean = cleanPatch(patch);
  const chosen = new Set(indices);
  const styles = table.styles.map((style, index): PenStyle => {
    if (!chosen.has(index)) return style;
    const next: PenStyle = { ...style, raw: undefined };
    if (clean.color !== undefined) next.color = clean.color;
    if (clean.grayscale !== undefined) next.grayscale = clean.grayscale;
    if (clean.screening !== undefined) next.screening = clean.screening;
    if (clean.weightMm !== undefined) next.weightMm = clean.weightMm;
    if (clean.end !== undefined) next.end = clean.end;
    if (clean.join !== undefined) next.join = clean.join;
    if (clean.fillStyle !== undefined) next.fillStyle = clean.fillStyle;
    return next;
  });
  return { ...table, styles };
}

/** The colour a CTB style stands for: AutoCAD colour number `index + 1`. */
export function swatchOf(index: number): Rgb {
  const color = Color.fromIndex(index + 1);
  return [color.rgbAt(0), color.rgbAt(1), color.rgbAt(2)];
}

export const cssColor = (rgb: Rgb): string => `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;

export const rgbToHex = (rgb: Rgb): string => `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;

/** A colour from `#rrggbb`; null when the text is not one. */
export function rgbFromHex(text: string): Rgb | null {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());
  return match === null ? null : [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
}

/** Whether a style changes anything of the object it is applied to. */
export function changesSomething(style: PenStyle): boolean {
  const own = ownPenStyle(style.name);
  return (
    style.color !== null ||
    style.grayscale ||
    style.screening < 100 ||
    style.weightMm > 0 ||
    style.end !== own.end ||
    style.join !== own.join ||
    style.fillStyle !== own.fillStyle ||
    style.linetype !== own.linetype
  );
}

/** The positions of the styles that change something: what "show only the changed" lists. */
export const changedIndices = (table: PenTable): number[] => table.styles.flatMap((style, index) => (changesSomething(style) ? [index] : []));

/** The positions from `a` to `b`, either way round: a shift-click's range. */
export function rangeOf(a: number, b: number): number[] {
  const [from, to] = a <= b ? [a, b] : [b, a];
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/**
 * What the selected styles have in common, field by field: a value when all agree, `'mixed'` when they differ. The editor shows `mixed`
 * and leaves such a field alone until the user sets it.
 */
export type Common<T> = T | 'mixed';

export interface CommonStyle {
  color: Common<Rgb | null>;
  grayscale: Common<boolean>;
  screening: Common<number>;
  weightMm: Common<number>;
  end: Common<PenEnd>;
  join: Common<PenJoin>;
  fillStyle: Common<number>;
}

const sameColor = (a: Rgb | null, b: Rgb | null): boolean => (a === null || b === null ? a === b : a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);

export function commonOf(table: PenTable, indices: readonly number[]): CommonStyle | null {
  const styles = indices.flatMap((i) => (table.styles[i] === undefined ? [] : [table.styles[i]]));
  if (styles.length === 0) return null;
  const agree = <T>(read: (s: PenStyle) => T, same: (a: T, b: T) => boolean = (a, b) => a === b): Common<T> => {
    const first = read(styles[0]);
    return styles.every((s) => same(read(s), first)) ? first : 'mixed';
  };
  return {
    color: agree((s) => s.color, sameColor),
    grayscale: agree((s) => s.grayscale),
    screening: agree((s) => s.screening),
    weightMm: agree((s) => s.weightMm),
    end: agree((s) => s.end),
    join: agree((s) => s.join),
    fillStyle: agree((s) => s.fillStyle),
  };
}

// ------------------------------------------------------------------------------------------------ named styles (STB)

/** A table with one more named style (STB only). The name is made unique by a number. */
export function addNamedStyle(table: PenTable, name: string): { table: PenTable; index: number } {
  const taken = new Set(table.styles.map((s) => s.name.toLowerCase()));
  let candidate = name.trim() === '' ? 'Style' : name.trim();
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name.trim() || 'Style'} ${n}`;
  return { table: { ...table, styles: [...table.styles, ownPenStyle(candidate)] }, index: table.styles.length };
}

/** A table without the named style at `index` (`Normal`, the first, stays). */
export function removeNamedStyle(table: PenTable, index: number): PenTable {
  return index <= 0 || index >= table.styles.length ? table : { ...table, styles: table.styles.filter((_, i) => i !== index) };
}

/** A table whose style at `index` has another name; a name another style has is refused (the table is returned as it was). */
export function renameNamedStyle(table: PenTable, index: number, name: string): PenTable {
  const clean = name.trim();
  if (clean === '' || index <= 0 || table.styles.some((s, i) => i !== index && s.name.toLowerCase() === clean.toLowerCase())) return table;
  return { ...table, styles: table.styles.map((s, i) => (i === index ? { ...s, name: clean, localizedName: clean, raw: undefined } : s)) };
}

// ------------------------------------------------------------------------------------------------ names of files

/** The file name of a table: the name the user gave, with the extension of its kind. */
export function penFileName(name: string, kind: PenTable['kind']): string {
  const base = name
    .trim()
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\.(ctb|stb)$/i, '')
    .trim();
  return `${base === '' ? 'pen-table' : base.slice(0, 80)}.${kind}`;
}

/** Whether the account already has a table of this name (the extension and the capitals do not count). */
export function nameTaken(name: string, kind: PenTable['kind'], existing: readonly { name: string; kind: string }[]): boolean {
  const wanted = penFileName(name, kind).toLowerCase();
  return existing.some((e) => penFileName(e.name, e.kind as PenTable['kind']).toLowerCase() === wanted);
}

/** A name that is free: `Plan`, then `Plan (2)`, `Plan (3)`. */
export function freeName(name: string, kind: PenTable['kind'], existing: readonly { name: string; kind: string }[]): string {
  const base = penFileName(name, kind).replace(/\.(ctb|stb)$/i, '');
  let candidate = base;
  for (let n = 2; nameTaken(candidate, kind, existing); n++) candidate = `${base} (${n})`;
  return candidate;
}

// ------------------------------------------------------------------------------------------------ the ready-made tables

export type ReadyMadeId = 'colors' | 'black' | 'grey' | 'ctb' | 'stb';

/** A ready-made table by id; the editor starts from one when no table is opened. */
export function readyMade(id: ReadyMadeId): PenTable {
  switch (id) {
    case 'black':
      return allBlackPen();
    case 'grey':
      return greyscalePen();
    case 'stb':
      return newPenTable('stb');
    default:
      return colorsAsTheyArePen();
  }
}

/** How a table is told apart in a list: by what it changes (the number of styles that do). */
export const changedCount = (table: PenTable): number => changedIndices(table).length;
