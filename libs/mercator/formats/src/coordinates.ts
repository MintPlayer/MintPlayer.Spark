import type { PointEntity } from '@mintplayer/mercator-core';

export type CoordinateColumn = 'number' | 'x' | 'y' | 'z' | 'code' | 'skip';

export interface CoordinateRow {
  number: string;
  x: number;
  y: number;
  z?: number;
  code?: string;
  /** The 1-based line of the file the row came from. */
  line: number;
}

export interface CoordinateListResult {
  rows: CoordinateRow[];
  errors: { line: number; message: string }[];
  delimiter: string;
  decimal: '.' | ',';
}

export interface CoordinateListOptions {
  /** The columns in order; by default number, x, y, z, code (the order total stations and Pythagoras export). */
  columns?: readonly CoordinateColumn[];
  /** Forced delimiter; by default the first of tab, semicolon, comma or runs of spaces that splits the first rows. */
  delimiter?: string;
}

const DEFAULT_COLUMNS: readonly CoordinateColumn[] = ['number', 'x', 'y', 'z', 'code'];

/**
 * Reads a coordinate list (CSV, TXT): one point per line, as total stations, GNSS controllers and other CAD programs
 * write them. The delimiter is detected; with a semicolon, a tab or spaces between the fields the decimal separator may
 * be a comma, as Belgian locales write it. A first line that is not numeric where a coordinate belongs is a header.
 * Rows that cannot be read are reported with their line, never dropped silently.
 */
export function parseCoordinateList(text: string, options: CoordinateListOptions = {}): CoordinateListResult {
  const columns = options.columns ?? DEFAULT_COLUMNS;
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const sample = lines.filter((l) => l.trim() && !l.trimStart().startsWith('#')).slice(0, 10);
  const delimiter = options.delimiter ?? detectDelimiter(sample);
  const decimal: '.' | ',' = delimiter !== ',' && sample.some((l) => /\d,\d/.test(l)) ? ',' : '.';
  const result: CoordinateListResult = { rows: [], errors: [], delimiter, decimal };
  let first = true;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const fields = split(line, delimiter);
    const value = (column: CoordinateColumn): string | undefined => {
      const at = columns.indexOf(column);
      return at < 0 ? undefined : fields[at]?.trim();
    };
    const number = (column: CoordinateColumn): number | undefined => {
      const v = value(column);
      if (v === undefined || v === '') return undefined;
      const n = Number(decimal === ',' ? v.replace(',', '.') : v);
      return Number.isFinite(n) ? n : NaN;
    };
    const x = number('x');
    const y = number('y');
    const isHeader = first && (x === undefined || Number.isNaN(x) || y === undefined || Number.isNaN(y));
    first = false;
    if (isHeader) return;
    if (x === undefined || y === undefined || Number.isNaN(x) || Number.isNaN(y)) {
      result.errors.push({ line: i + 1, message: `No coordinates in "${line}"` });
      return;
    }
    const z = number('z');
    if (Number.isNaN(z)) {
      result.errors.push({ line: i + 1, message: `The height in "${line}" is not a number` });
      return;
    }
    const row: CoordinateRow = { number: value('number') ?? String(result.rows.length + 1), x, y, line: i + 1 };
    if (z !== undefined) row.z = z;
    const code = value('code');
    if (code) row.code = code;
    result.rows.push(row);
  });
  return result;
}

/** Points on a layer from coordinate rows: the number and the code go with them, the height as the third ordinate. */
export function toPointEntities(rows: readonly CoordinateRow[], layer = 'PUNTEN'): PointEntity[] {
  return rows.map((r) => ({
    type: 'point',
    layer,
    at: r.z === undefined ? [r.x, r.y] : [r.x, r.y, r.z],
    number: r.number,
    ...(r.code ? { code: r.code } : {}),
  }));
}

function detectDelimiter(sample: readonly string[]): string {
  for (const candidate of ['\t', ';', ',']) {
    if (sample.length && sample.every((l) => l.includes(candidate))) return candidate;
  }
  return ' ';
}

function split(line: string, delimiter: string): string[] {
  if (delimiter === ' ') return line.split(/\s+/);
  return line.split(delimiter);
}
