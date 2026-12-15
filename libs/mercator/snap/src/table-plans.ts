import {
  coordinateTableMatches,
  legendMatches,
  orderedRows,
  type BoundaryLine,
  type CoordinateColumn,
  type CoordinateRow,
  type CoordinateTableOptions,
  type LegendItem,
  type NorthArrowOptions,
  type ScaleBarOptions,
} from '@mintplayer/mercator-annotate';

// The table of coordinates, the legend, the north arrow and the scale bar (annotation PRD D8): each follows the drawing. The key
// of what was made is stored with it; when the key of what the drawing holds now differs, the table is made again, in its place.

/** The rows of a table of coordinates from the corners of a boundary: its corner names (or numbers) and places. */
export function rowsOfBoundary(line: BoundaryLine, z?: (index: number) => number | undefined): CoordinateRow[] {
  return line.vertices.map((v, i) => {
    const height = z?.(i);
    return { name: v.name ?? String(i + 1), x: v.at[0], y: v.at[1], ...(height === undefined ? {} : { z: height }) };
  });
}

/** The decimal separator and the column separator of a CSV: a decimal comma needs a semicolon, as Excel's Belgian settings do. */
export function csvSeparator(decimalSeparator: string): string {
  return decimalSeparator === ',' ? ';' : ',';
}

const quoted = (text: string, separator: string): string => (text.includes(separator) || text.includes('"') || /[\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);

/**
 * The table of coordinates as CSV (surveying PRD F5: the plan goes in with a text file of coordinates). The header line has the
 * column names; numbers are written with the table's decimals and separator. Lines end with CRLF.
 */
export function coordinatesCsv(rows: readonly CoordinateRow[], options: Pick<CoordinateTableOptions, 'columns' | 'decimals' | 'decimalSeparator' | 'order' | 'headers'>): string {
  const separator = csvSeparator(options.decimalSeparator ?? '.');
  const point = options.decimalSeparator ?? '.';
  const number = (value: number, decimals: number): string => value.toFixed(decimals).replace('.', point);
  const names: Record<CoordinateColumn, string> = { name: 'Point', x: 'X', y: 'Y', z: 'Z', code: 'Code', ...options.headers };
  const cell = (row: CoordinateRow, column: CoordinateColumn): string => {
    switch (column) {
      case 'name':
        return row.name;
      case 'x':
        return number(row.x, options.decimals.x);
      case 'y':
        return number(row.y, options.decimals.y);
      case 'z':
        return row.z === undefined ? '' : number(row.z, options.decimals.z ?? 2);
      case 'code':
        return row.code ?? '';
    }
  };
  const lines = [options.columns.map((c) => quoted(names[c], separator)).join(separator)];
  for (const row of orderedRows(rows, options.order)) lines.push(options.columns.map((c) => quoted(cell(row, c), separator)).join(separator));
  return lines.join('\r\n') + '\r\n';
}

/** The xdata key (application `MERCATOR_ANNOT`) on a table, legend, north arrow or scale bar that keeps what it was made from, as JSON. */
export const TABLE_OPTIONS_KEY = 'tableOptions';

/** What a table of coordinates keeps: its options and where its rows come from, so it can be made again as it was. */
export interface KeptCoordinates {
  readonly kind: 'coordinates';
  readonly options: CoordinateTableOptions;
  readonly source: { readonly kind: 'points'; readonly handles: readonly string[] } | { readonly kind: 'boundary'; readonly handle: string };
}

/** What a legend keeps: where it stands and how it is written. Its items are what the drawing uses now, never kept. */
export interface KeptLegend {
  readonly kind: 'legend';
  readonly id: string;
  readonly at: readonly [number, number];
  readonly textHeightMm: number;
  readonly title: string;
}

export type KeptTable = KeptCoordinates | KeptLegend | { readonly kind: 'north'; readonly options: NorthArrowOptions; readonly followView: string | null } | { readonly kind: 'scaleBar'; readonly options: ScaleBarOptions; readonly followView: string | null };

export const tableOptionsToXData = (kept: KeptTable): string => JSON.stringify(kept);

/** What a table kept, or null when it kept nothing readable. */
export function tableOptionsFromXData(text: string | undefined): KeptTable | null {
  if (text === undefined || text === '') return null;
  try {
    const value: unknown = JSON.parse(text);
    const kind = typeof value === 'object' && value !== null ? (value as { kind?: unknown }).kind : undefined;
    return kind === 'coordinates' || kind === 'legend' || kind === 'north' || kind === 'scaleBar' ? (value as KeptTable) : null;
  } catch {
    return null;
  }
}

/** What a table, legend, north arrow or scale bar of the drawing is, as the worker reads it from its record. */
export type StoredTable =
  | { readonly kind: 'coordinates'; readonly id: string; readonly key: string; readonly options: CoordinateTableOptions; readonly rows: readonly CoordinateRow[] }
  | { readonly kind: 'legend'; readonly id: string; readonly key: string; readonly items: readonly LegendItem[] }
  | { readonly kind: 'north'; readonly id: string; readonly options: NorthArrowOptions; readonly followView: string | null }
  | { readonly kind: 'scaleBar'; readonly id: string; readonly options: ScaleBarOptions; readonly followView: string | null };

/** What the drawing holds now: the rows each table's source gives, the legend's items, and the views. */
export interface TableSources {
  /** The rows of a coordinates table's source, by the table's id; undefined where the source is gone. */
  readonly rows: (id: string) => readonly CoordinateRow[] | undefined;
  readonly legend: readonly LegendItem[];
  /** The view by its handle: its scale n, the turn of north and, on a sheet, the units per metre of its paper units (null for a view that is gone). */
  readonly view: (id: string | null) => { readonly scale: number; readonly north: number; readonly unitsPerMetre?: number } | null;
}

export type TableRefresh =
  | { readonly kind: 'coordinates'; readonly id: string; readonly rows: readonly CoordinateRow[] }
  | { readonly kind: 'legend'; readonly id: string; readonly items: readonly LegendItem[] }
  | { readonly kind: 'north'; readonly id: string; readonly options: NorthArrowOptions }
  | { readonly kind: 'scaleBar'; readonly id: string; readonly options: ScaleBarOptions };

/** What a view says of itself to the arrow and the bar that belong to it: its scale, and on a sheet the units per metre its paper units make. */
type ViewSizes = { readonly scale: number; readonly unitsPerMetre?: number };

const sizesOfView = (view: ViewSizes): ViewSizes => ({ scale: view.scale, ...(view.unitsPerMetre === undefined ? {} : { unitsPerMetre: view.unitsPerMetre }) });

/** Whether an arrow's or a bar's own sizes are not the view's any more (a view that changed its scale, or a sheet whose paper unit changed). */
function differsFromView(options: { readonly scale: number; readonly unitsPerMetre?: number }, view: ViewSizes): boolean {
  if (Math.abs(options.scale - view.scale) > 1e-9 * Math.max(1, view.scale)) return true;
  return view.unitsPerMetre !== undefined && Math.abs((options.unitsPerMetre ?? 1) - view.unitsPerMetre) > 1e-9 * Math.max(1, view.unitsPerMetre);
}

/**
 * The tables that no longer match their source, to be made again where they stand (D8): a table of coordinates whose rows or
 * options hash to another key, a legend whose items changed, a north arrow whose view turned, a scale bar whose view's scale
 * changed. A table whose source is gone is left as it is.
 */
export function staleTables(stored: readonly StoredTable[], sources: TableSources): TableRefresh[] {
  const out: TableRefresh[] = [];
  for (const table of stored) {
    switch (table.kind) {
      case 'coordinates': {
        const rows = sources.rows(table.id);
        if (rows !== undefined && !coordinateTableMatches(table.key, rows, table.options)) out.push({ kind: 'coordinates', id: table.id, rows });
        break;
      }
      case 'legend':
        if (!legendMatches(table.key, sources.legend, { id: table.id })) out.push({ kind: 'legend', id: table.id, items: sources.legend });
        break;
      case 'north': {
        const view = sources.view(table.followView);
        if (view !== null && (Math.abs((table.options.rotation ?? 0) - view.north) > 1e-9 || differsFromView(table.options, view))) out.push({ kind: 'north', id: table.id, options: { ...table.options, rotation: view.north, ...sizesOfView(view) } });
        break;
      }
      case 'scaleBar': {
        const view = sources.view(table.followView);
        if (view !== null && differsFromView(table.options, view)) out.push({ kind: 'scaleBar', id: table.id, options: { ...table.options, ...sizesOfView(view) } });
        break;
      }
    }
  }
  return out;
}

/** A north arrow that follows a view takes the view's scale and its turn. */
export function northForView(options: NorthArrowOptions, view: { readonly scale: number; readonly north: number } | null): NorthArrowOptions {
  return view === null ? options : { ...options, scale: view.scale, rotation: view.north };
}

/** A scale bar that follows a view takes the view's scale. */
export function scaleBarForView(options: ScaleBarOptions, view: { readonly scale: number; readonly north: number } | null): ScaleBarOptions {
  return view === null ? options : { ...options, scale: view.scale };
}

/** What the table of coordinates dialog gives back: the columns, decimals and order of the table. */
export interface CoordinateDialogAnswer {
  /** The column names, translated by the page. Kept with the table in its options, so a refresh keeps them. */
  readonly headers?: Partial<Record<CoordinateColumn, string>>;
  readonly columns: readonly CoordinateColumn[];
  readonly decimals: { readonly x: number; readonly y: number; readonly z?: number };
  readonly decimalSeparator: string;
  readonly order: CoordinateTableOptions['order'];
  readonly title: string;
  readonly textHeightMm: number;
}
