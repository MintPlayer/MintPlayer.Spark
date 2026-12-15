/**
 * The block of a table (annotation PRD D4, M11): the entities of its `*T` block from the table style. Title, header and data
 * rows; borders, margins, alignment, cell text wrapped in its column, merged cells, and row heights that grow with the text.
 *
 * The table lies with its top left corner at `origin`; rows run down (y decreases).
 */
import type { AnnotColor, AnnotContext, AnnotEntity, MTextEntity, Pt3 } from './types';

export interface BorderSpec {
  visible: boolean;
  color?: AnnotColor;
  weight?: number;
}

export interface CellStyleSpec {
  textHeight: number;
  textStyle: string;
  textColor: AnnotColor;
  /** 1..9 as DXF: 1 top left, 5 middle centre, 9 bottom right. */
  alignment: number;
  /** A fill behind the cell, as a colour index. */
  background?: AnnotColor;
  marginHorizontal: number;
  marginVertical: number;
  top: BorderSpec;
  bottom: BorderSpec;
  left: BorderSpec;
  right: BorderSpec;
}

export interface TableStyleSpec {
  title: CellStyleSpec;
  header: CellStyleSpec;
  data: CellStyleSpec;
  suppressTitle: boolean;
  suppressHeader: boolean;
}

const border: BorderSpec = { visible: true, color: 0, weight: -2 };
export const defaultCellStyle: CellStyleSpec = {
  textHeight: 2.5,
  textStyle: 'Standard',
  textColor: 0,
  alignment: 4,
  marginHorizontal: 1.5,
  marginVertical: 1,
  top: border,
  bottom: border,
  left: border,
  right: border,
};
export const defaultTableStyle: TableStyleSpec = {
  title: { ...defaultCellStyle, alignment: 5, textHeight: 3.5 },
  header: { ...defaultCellStyle, alignment: 5 },
  data: defaultCellStyle,
  suppressTitle: false,
  suppressHeader: false,
};

/** A table style with every length (text height, margins) multiplied by `unit`: the style of a table whose millimetres on paper are `unit` units. */
export function scaledTableStyle(style: TableStyleSpec, unit: number): TableStyleSpec {
  const cell = (c: CellStyleSpec): CellStyleSpec => ({ ...c, textHeight: c.textHeight * unit, marginHorizontal: c.marginHorizontal * unit, marginVertical: c.marginVertical * unit });
  return { ...style, title: cell(style.title), header: cell(style.header), data: cell(style.data) };
}

export interface TableCellInput {
  text: string;
  /** Columns the cell covers, to the right. */
  spanColumns?: number;
  /** Rows the cell covers, downwards. */
  spanRows?: number;
  alignment?: number;
}

export interface TableInput {
  origin: Pt3;
  columnWidths: readonly number[];
  /** The least height of a data row; a row with more text is taller. */
  minRowHeight: number;
  title?: string;
  header?: readonly string[];
  rows: readonly (readonly (TableCellInput | string)[])[];
  style?: TableStyleSpec;
  /** A key so that the table can be made again (the table of coordinates). */
  key?: string;
}

export interface TableResult {
  entities: AnnotEntity[];
  columnWidths: readonly number[];
  /** Heights as grown by the text. */
  rowHeights: readonly number[];
  width: number;
  height: number;
}

interface Placed {
  row: number;
  col: number;
  rows: number;
  cols: number;
  text: string;
  style: CellStyleSpec;
  alignment: number;
}

const asCell = (c: TableCellInput | string): TableCellInput => (typeof c === 'string' ? { text: c } : c);

/** The height a text takes when wrapped at a width, by the host's text engine. */
function textHeightIn(ctx: AnnotContext, text: string, style: CellStyleSpec, width: number): number {
  if (text === '') return 0;
  const spec = ctx.textStyle(style.textStyle);
  const layout = ctx.text.rich({
    value: text,
    height: style.textHeight,
    boxWidth: Math.max(width, 0),
    attachment: 1,
    lineSpacing: 1,
    exactSpacing: false,
    style: spec?.info ?? { font: { name: '' }, width: 1, oblique: 0, backward: false, upsideDown: false },
  });
  return layout.height > 0 ? layout.height : style.textHeight;
}

export function buildTable(table: TableInput, ctx: AnnotContext): TableResult {
  const style = table.style ?? defaultTableStyle;
  const cols = table.columnWidths.length;
  const placed: Placed[] = [];
  const rowStyles: CellStyleSpec[] = [];
  let r = 0;
  if (table.title !== undefined && !style.suppressTitle) {
    placed.push({ row: r, col: 0, rows: 1, cols, text: table.title, style: style.title, alignment: style.title.alignment });
    rowStyles.push(style.title);
    r++;
  }
  if (table.header && !style.suppressHeader) {
    table.header.forEach((h, c) => placed.push({ row: r, col: c, rows: 1, cols: 1, text: h, style: style.header, alignment: style.header.alignment }));
    rowStyles.push(style.header);
    r++;
  }
  const firstData = r;
  // Merged cells claim their squares; the next cell of a row goes to the next free one.
  const taken = new Set<string>();
  table.rows.forEach((row, ri) => {
    let c = 0;
    for (const raw of row) {
      const cell = asCell(raw);
      while (taken.has(`${firstData + ri},${c}`)) c++;
      if (c >= cols) break;
      const span = Math.max(1, Math.min(cell.spanColumns ?? 1, cols - c));
      const down = Math.max(1, cell.spanRows ?? 1);
      for (let dr = 0; dr < down; dr++) for (let dc = 0; dc < span; dc++) taken.add(`${firstData + ri + dr},${c + dc}`);
      placed.push({ row: firstData + ri, col: c, rows: down, cols: span, text: cell.text, style: style.data, alignment: cell.alignment ?? style.data.alignment });
      c += span;
    }
    rowStyles.push(style.data);
  });
  const rowCount = rowStyles.length;
  // Row heights grow with the text of the cells that end in the row (a cell over several rows shares its height).
  const heights: number[] = rowStyles.map((s) => Math.max(table.minRowHeight, s.textHeight + 2 * s.marginVertical));
  const colX: number[] = [0];
  for (const w of table.columnWidths) colX.push(colX[colX.length - 1] + w);
  for (const p of placed) {
    const width = colX[p.col + p.cols] - colX[p.col] - 2 * p.style.marginHorizontal;
    const need = textHeightIn(ctx, p.text, p.style, width) + 2 * p.style.marginVertical;
    const last = Math.min(rowCount - 1, p.row + p.rows - 1);
    let have = 0;
    for (let i = p.row; i <= last; i++) have += heights[i];
    if (need > have) heights[last] += need - have;
  }
  const rowY: number[] = [0];
  for (const h of heights) rowY.push(rowY[rowY.length - 1] - h);
  const [ox, oy, oz] = table.origin;
  const entities: AnnotEntity[] = [];
  const key = table.key;
  for (const p of placed) {
    const x0 = ox + colX[p.col];
    const x1 = ox + colX[p.col + p.cols];
    const y0 = oy + rowY[p.row];
    const y1 = oy + rowY[Math.min(rowCount, p.row + p.rows)];
    const s = p.style;
    if (s.background !== undefined) {
      entities.push({ kind: 'fill', points: [[x0, y0, oz], [x1, y0, oz], [x1, y1, oz], [x0, y1, oz]], part: 'cell-fill', color: s.background });
    }
    if (p.text !== '') {
      const row = Math.floor((p.alignment - 1) / 3);
      const col = (p.alignment - 1) % 3;
      const tx = col === 0 ? x0 + s.marginHorizontal : col === 2 ? x1 - s.marginHorizontal : (x0 + x1) / 2;
      const ty = row === 0 ? y0 - s.marginVertical : row === 2 ? y1 + s.marginVertical : (y0 + y1) / 2;
      const text: MTextEntity = {
        kind: 'mtext',
        value: p.text,
        at: [tx, ty, oz],
        height: s.textHeight,
        rotation: 0,
        attachment: p.alignment,
        width: Math.max(0, x1 - x0 - 2 * s.marginHorizontal),
        style: s.textStyle,
        part: 'cell-text',
        color: s.textColor,
        ...(key ? { key: `${key}:${p.row}:${p.col}` } : {}),
      };
      entities.push(text);
    }
    const edge = (b: BorderSpec, a: [number, number], c: [number, number], part: string): void => {
      if (!b.visible) return;
      entities.push({ kind: 'line', a: [a[0], a[1], oz], b: [c[0], c[1], oz], part, color: b.color ?? 0, weight: b.weight ?? -2 });
    };
    edge(s.top, [x0, y0], [x1, y0], 'border-top');
    edge(s.bottom, [x0, y1], [x1, y1], 'border-bottom');
    edge(s.left, [x0, y0], [x0, y1], 'border-left');
    edge(s.right, [x1, y0], [x1, y1], 'border-right');
  }
  return {
    entities,
    columnWidths: table.columnWidths,
    rowHeights: heights,
    width: colX[colX.length - 1],
    height: -rowY[rowY.length - 1],
  };
}
