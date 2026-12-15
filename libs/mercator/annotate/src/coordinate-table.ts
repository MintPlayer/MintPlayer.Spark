/**
 * The table of coordinates and the legend (annotation PRD D8). Both follow the drawing: each has a key made of what it was
 * made from, so a stored one can be told from one that the drawing has moved on from. In Pythagoras they stay as they were
 * made (F3); a plan whose table differs from its drawing is wrong.
 */
import { formatLength } from './number-format';
import { defaultDimStyle } from './dim-style';
import { buildTable, defaultTableStyle, scaledTableStyle, type TableInput, type TableResult, type TableStyleSpec } from './table';
import type { AnnotColor, AnnotContext, AnnotEntity, Pt3 } from './types';

/** A stable hash of a string (FNV-1a, 32 bit), in hex: the key of a table made from its rows and options. */
export function stableKey(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export interface CoordinateRow {
  name: string;
  x: number;
  y: number;
  z?: number;
  code?: string;
}

export type CoordinateColumn = 'name' | 'x' | 'y' | 'z' | 'code';

export interface CoordinateTableOptions {
  columns: readonly CoordinateColumn[];
  /** Decimals per number column. */
  decimals: { x: number; y: number; z?: number };
  decimalSeparator?: string;
  /** The order of the rows: as given, or by a column. A name sorts by its number when it is one (P2 before P10). */
  order: 'input' | 'name' | 'x' | 'y';
  headers?: Partial<Record<CoordinateColumn, string>>;
  title?: string;
  origin: Pt3;
  columnWidths?: Partial<Record<CoordinateColumn, number>>;
  minRowHeight: number;
  /**
   * How many drawing units a millimetre of the table's default sizes (text 2.5, column widths 14 to 28) is: the table is drawn at its size on paper
   * (annotation PRD D1; sheets round). Without it the sizes are in drawing units, as tables first were.
   */
  unit?: number;
  style?: TableStyleSpec;
  /** The id of the table in the drawing, the first part of its key. */
  id: string;
}

const defaultHeaders: Record<CoordinateColumn, string> = { name: 'Point', x: 'X', y: 'Y', z: 'Z', code: 'Code' };
const defaultWidths: Record<CoordinateColumn, number> = { name: 14, x: 28, y: 28, z: 20, code: 18 };

const naturalCompare = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

/** The rows in the order the options ask. */
export function orderedRows(rows: readonly CoordinateRow[], order: CoordinateTableOptions['order']): CoordinateRow[] {
  const copy = [...rows];
  if (order === 'name') copy.sort((a, b) => naturalCompare(a.name, b.name));
  else if (order === 'x') copy.sort((a, b) => a.x - b.x);
  else if (order === 'y') copy.sort((a, b) => a.y - b.y);
  return copy;
}

/** What the table was made from: rows and options, as text. Equal text is an equal table. */
export function coordinateTableSource(rows: readonly CoordinateRow[], options: CoordinateTableOptions): string {
  return JSON.stringify({
    columns: options.columns,
    decimals: options.decimals,
    sep: options.decimalSeparator ?? '.',
    order: options.order,
    headers: options.headers ?? null,
    title: options.title ?? null,
    ...(options.unit === undefined ? {} : { unit: options.unit }),
    rows: orderedRows(rows, options.order).map((r) => [r.name, r.x, r.y, r.z ?? null, r.code ?? null]),
  });
}

/** The key to store with the table (xdata `tableKey`); the same rows and options give the same key. */
export const coordinateTableKey = (rows: readonly CoordinateRow[], options: CoordinateTableOptions): string =>
  `${options.id}:${stableKey(coordinateTableSource(rows, options))}`;

/** Whether a stored table (by its key) is still what the drawing's points give. */
export const coordinateTableMatches = (storedKey: string | undefined, rows: readonly CoordinateRow[], options: CoordinateTableOptions): boolean =>
  storedKey === coordinateTableKey(rows, options);

export interface CoordinateTableResult {
  readonly key: string;
  readonly table: TableInput;
  readonly built: TableResult;
}

/** The table of coordinates: the chosen columns, decimals and order, as the entities of a table block. */
export function buildCoordinateTable(rows: readonly CoordinateRow[], options: CoordinateTableOptions, ctx: AnnotContext): CoordinateTableResult {
  const sep = options.decimalSeparator ?? '.';
  const style = (decimals: number) => ({ ...defaultDimStyle, dimdec: decimals, dimdsep: sep, dimzin: 0 });
  const cell = (r: CoordinateRow, c: CoordinateColumn): string => {
    switch (c) {
      case 'name':
        return r.name;
      case 'x':
        return formatLength(r.x, style(options.decimals.x));
      case 'y':
        return formatLength(r.y, style(options.decimals.y));
      case 'z':
        return r.z === undefined ? '' : formatLength(r.z, style(options.decimals.z ?? 2));
      case 'code':
        return r.code ?? '';
    }
  };
  const headers = { ...defaultHeaders, ...options.headers };
  const table: TableInput = {
    origin: options.origin,
    columnWidths: options.columns.map((c) => (options.columnWidths?.[c] ?? defaultWidths[c]) * (options.unit ?? 1)),
    minRowHeight: options.minRowHeight,
    title: options.title,
    header: options.columns.map((c) => headers[c]),
    rows: orderedRows(rows, options.order).map((r) => options.columns.map((c) => ({ text: cell(r, c), alignment: c === 'x' || c === 'y' || c === 'z' ? 6 : 4 }))),
    style: options.style ?? (options.unit === undefined ? undefined : scaledTableStyle(defaultTableStyle, options.unit)),
    key: coordinateTableKey(rows, options),
  };
  return { key: table.key as string, table, built: buildTable(table, ctx) };
}

// ---- The legend ----

export type LegendKind = 'symbol' | 'line' | 'hatch';

export interface LegendItem {
  kind: LegendKind;
  /** The name shown beside the swatch. */
  name: string;
  /** A symbol's block, a line style's name, a hatch's pattern name. */
  ref: string;
  color?: AnnotColor;
  /**
   * A symbol's drawn box in its block's units, around its insertion point: the swatch fits it in its square. Without it the block is taken as
   * one unit across, centred on its point.
   */
  box?: readonly [number, number, number, number];
}

export interface LegendOptions {
  origin: Pt3;
  /** The size of a swatch, a square, in drawing units. */
  swatch: number;
  rowGap: number;
  textHeight: number;
  textStyle?: string;
  title?: string;
  id: string;
}

/** What the drawing uses: unique items, symbols first, then lines, then hatches, each by name. Items without a name are left out. */
export function collectLegendItems(used: readonly LegendItem[]): LegendItem[] {
  const seen = new Set<string>();
  const out: LegendItem[] = [];
  for (const item of used) {
    if (!item.name) continue;
    const k = `${item.kind}|${item.ref}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  const rank: Record<LegendKind, number> = { symbol: 0, line: 1, hatch: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

export const legendKey = (items: readonly LegendItem[], options: Pick<LegendOptions, 'id'>): string =>
  `${options.id}:${stableKey(JSON.stringify(items.map((i) => [i.kind, i.name, i.ref, i.color ?? null])))}`;

export const legendMatches = (storedKey: string | undefined, items: readonly LegendItem[], options: Pick<LegendOptions, 'id'>): boolean =>
  storedKey === legendKey(items, options);

/**
 * How a symbol fits its swatch: the scale that makes its larger side the swatch's, and the shift that puts the middle of its box on the
 * swatch's middle. A symbol of a sheet's paper (a north arrow in mm) or one drawn off its point is as large as the others then (found by hand
 * 2026-12-15: a north arrow of 30 mm drew 24 times the swatch).
 */
function symbolFit(box: LegendItem['box'], swatch: number): { scale: number; dx: number; dy: number } {
  const size = box === undefined ? 0 : Math.max(box[2] - box[0], box[3] - box[1]);
  if (box === undefined || !(size > 0)) return { scale: swatch, dx: 0, dy: 0 };
  const scale = swatch / size;
  return { scale, dx: ((box[0] + box[2]) / 2) * scale, dy: ((box[1] + box[3]) / 2) * scale };
}

/** The legend as entities: a swatch per row (the symbol, a line in its style, a hatched square) and its name beside it. */
export function buildLegend(items: readonly LegendItem[], options: LegendOptions): { key: string; entities: AnnotEntity[]; height: number } {
  const entities: AnnotEntity[] = [];
  const [ox, oy, z] = options.origin;
  const s = options.swatch;
  let y = oy;
  const key = legendKey(items, options);
  if (options.title) {
    entities.push({ kind: 'mtext', value: options.title, at: [ox, y, z], height: options.textHeight * 1.2, rotation: 0, attachment: 1, width: 0, style: options.textStyle, part: 'legend-title', key: `${key}:title` });
    y -= options.textHeight * 1.2 + options.rowGap;
  }
  items.forEach((item, i) => {
    const cy = y - s / 2;
    const rowKey = `${key}:${i}`;
    if (item.kind === 'symbol') {
      const fit = symbolFit(item.box, s);
      entities.push({ kind: 'insert', block: item.ref, at: [ox + s / 2 - fit.dx, cy - fit.dy, z], rotation: 0, scale: fit.scale, part: 'legend-swatch', key: rowKey, color: item.color });
    } else if (item.kind === 'line') {
      entities.push({ kind: 'line', a: [ox, cy, z], b: [ox + s, cy, z], part: 'legend-swatch', key: rowKey, linetype: item.ref, color: item.color });
    } else {
      entities.push({ kind: 'polyline', points: [[ox, y, z], [ox + s, y, z], [ox + s, y - s, z], [ox, y - s, z]], closed: true, part: 'legend-swatch', key: rowKey, color: item.color });
      entities.push({ kind: 'fill', points: [[ox, y, z], [ox + s, y, z], [ox + s, y - s, z], [ox, y - s, z]], part: 'legend-hatch', key: `${rowKey}:hatch`, color: item.color, linetype: item.ref });
    }
    entities.push({ kind: 'mtext', value: item.name, at: [ox + s * 1.5, cy, z], height: options.textHeight, rotation: 0, attachment: 4, width: 0, style: options.textStyle, part: 'legend-text', key: `${rowKey}:text` });
    y -= s + options.rowGap;
  });
  return { key, entities, height: oy - y };
}
