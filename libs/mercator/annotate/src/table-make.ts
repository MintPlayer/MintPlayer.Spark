/**
 * Makes a TABLE entity with its style from rows of strings (annotation PRD M11). The one place of this library that builds
 * CAD objects: the block of the table is `buildTable`'s, this is the object that holds the cells.
 */
import {
  CadValueType,
  CellType,
  TableCellContent,
  TableCellContentType,
  TableColumn,
  TableEntity,
  TableRow,
  TableStyle,
  XYZ,
  TableCell,
  TableCellRange,
} from '@mintplayer/mercator-cad';

export interface MakeTableOptions {
  origin?: readonly [number, number, number];
  /** The width of every column, or one per column. */
  columnWidth: number | readonly number[];
  rowHeight: number;
  title?: string;
  /** The first row holds the column names. */
  header?: boolean;
  /** The text height of the style's cells. */
  textHeight?: number;
  styleName?: string;
}

function textCell(text: string): TableCell {
  const cell = new TableCell();
  cell.type = CellType.Text;
  const content = new TableCellContent();
  content.contentType = TableCellContentType.Value;
  content.cadValue.valueType = CadValueType.String;
  content.cadValue.value = { tag: 'CadValueString', value: text };
  content.cadValue.formattedValue = text;
  cell.contents.push(content);
  return cell;
}

/**
 * A TABLE with a title row (when given), the rows as cells of text, and a table style named `styleName` whose cells have the
 * given text height. The first of `rows` is the header row when `header` is set.
 */
export function makeTableEntity(rows: readonly (readonly string[])[], options: MakeTableOptions): TableEntity {
  const columns = Math.max(1, ...rows.map((r) => r.length), 1);
  const widths = typeof options.columnWidth === 'number' ? Array.from({ length: columns }, () => options.columnWidth as number) : [...options.columnWidth];
  const table = new TableEntity();
  const [x, y, z] = options.origin ?? [0, 0, 0];
  table.insertPoint = new XYZ(x, y, z);
  const style = new TableStyle();
  style.name = options.styleName ?? 'Standard';
  const height = options.textHeight ?? 2.5;
  for (const s of [style.titleCellStyle, style.headerCellStyle, style.dataCellStyle]) s.textHeight = height;
  style.suppressTitle = options.title === undefined;
  style.suppressHeaderRow = options.header !== true;
  table.content.style = style;
  for (let c = 0; c < columns; c++) {
    const column = new TableColumn();
    column.width = widths[c] ?? widths[widths.length - 1] ?? 1;
    table.content.columns.push(column);
  }
  const all: string[][] = [];
  if (options.title !== undefined) all.push([options.title, ...Array.from({ length: columns - 1 }, () => '')]);
  for (const r of rows) all.push([...r, ...Array.from({ length: columns - r.length }, () => '')]);
  for (const r of all) {
    const row = new TableRow();
    row.height = options.rowHeight;
    for (const text of r) row.cells.push(textCell(text));
    table.content.rows.push(row);
  }
  if (options.title !== undefined && columns > 1) {
    // The title spans the whole first row.
    const range = new TableCellRange();
    range.topRowIndex = 0;
    range.bottomRowIndex = 0;
    range.leftColumnIndex = 0;
    range.rightColumnIndex = columns - 1;
    table.content.mergedCellRanges.push(range);
  }
  return table;
}
