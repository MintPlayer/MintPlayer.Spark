import { partsToBlob, PdfWriter, type OutlineItem, type PdfFont, type PdfPage } from '@mintplayer/mercator-pdf';
import type { Report, ReportTable } from './report';

// A report as a PDF (docs/mercator_field_notes_PRD.md D52): the same `Report` as the text and the HTML, on A4 pages in a font that is given,
// with a bookmark per table. A table's columns get the width their texts need; a table too wide for the page is written smaller, down to
// a size that can still be read, and a text that still doesn't fit is cut with an ellipsis. A table that goes on to the next page takes
// its column heads along.
//
// @mintplayer/mercator-survey/pdf is an entry point of its own, outside the package's index, as @mintplayer/mercator-plot/settings is (annotation
// PRD D31): through the index the page reached the PDF writer, whose `addPdfPage` imports @cantoo/pdf-lib dynamically, and the production
// build lost scripts the worker's copy imports (found by `production-build.test.mjs`, 2026-12-22). The view worker writes the report.

/** The two faces of the font the report is written in: TrueType, as `PdfWriter` embeds them. */
export interface ReportPdfFonts {
  readonly regular: Uint8Array;
  readonly bold: Uint8Array;
}

export interface ReportPdfOptions {
  /** A page's number in the footer: `3 / 7` unless given. */
  readonly pageOf?: (page: number, pages: number) => string;
  readonly author?: string;
  readonly creationDate?: Date;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 42;
const WIDTH = PAGE_WIDTH - 2 * MARGIN;
const TITLE = 16;
const HEADING = 11;
const BODY = 9;
const SMALLEST = 6;
const FOOTER = 7.5;
/** Between two columns of a table, and between a fact's name and its value. */
const GAP = 8;
const LEADING = 1.3;
const RULE = 0.6;

type Item =
  | { readonly kind: 'text'; readonly text: string; readonly x: number; readonly y: number; readonly size: number; readonly bold: boolean }
  | { readonly kind: 'rule'; readonly x: number; readonly y: number; readonly width: number };

interface Faces {
  readonly regular: PdfFont;
  readonly bold: PdfFont;
}

/** The report as a PDF file. */
export async function reportPdf(report: Report, fonts: ReportPdfFonts, options: ReportPdfOptions = {}): Promise<Blob> {
  const writer = new PdfWriter({ title: report.title, author: options.author, creator: 'Mercator', creationDate: options.creationDate, modificationDate: options.creationDate });
  const faces: Faces = { regular: writer.embedFont(fonts.regular), bold: writer.embedFont(fonts.bold) };
  const { pages, outline } = layOut(report, faces);
  const pageOf = options.pageOf ?? ((page: number, count: number) => `${page} / ${count}`);
  for (const [i, items] of pages.entries()) {
    const page = writer.beginPage({ width: PAGE_WIDTH, height: PAGE_HEIGHT });
    for (const item of items) draw(page, faces, item);
    const footer = MARGIN / 2;
    draw(page, faces, { kind: 'text', text: fitted(faces.regular, FOOTER, report.title, WIDTH * 0.7), x: MARGIN, y: footer, size: FOOTER, bold: false });
    const number = pageOf(i + 1, pages.length);
    draw(page, faces, { kind: 'text', text: number, x: PAGE_WIDTH - MARGIN - faces.regular.textWidth(number, FOOTER), y: footer, size: FOOTER, bold: false });
    await page.end();
  }
  writer.setOutline(outline);
  return partsToBlob(await writer.finish());
}

function draw(page: PdfPage, faces: Faces, item: Item): void {
  if (item.kind === 'text') {
    page.text(item.bold ? faces.bold : faces.regular, item.size, item.text, { matrix: [1, 0, 0, 1, item.x, item.y] });
    return;
  }
  page.setStrokeColor(0.6);
  page.setLineWidth(RULE);
  page.moveTo(item.x, item.y);
  page.lineTo(item.x + item.width, item.y);
  page.stroke();
}

/** Where everything stands, page by page, and the bookmarks. */
function layOut({ title, facts, tables, remarks }: Report, faces: Faces): { pages: Item[][]; outline: OutlineItem[] } {
  const pages: Item[][] = [[]];
  const outline: OutlineItem[] = [];
  let y = PAGE_HEIGHT - MARGIN;
  const items = (): Item[] => pages[pages.length - 1];
  const newPage = (): void => {
    pages.push([]);
    y = PAGE_HEIGHT - MARGIN;
  };
  /** Room for `height` more on this page, else the next. */
  const room = (height: number): void => {
    if (y - height < MARGIN) newPage();
  };
  const line = (text: string, x: number, size: number, bold: boolean): void => {
    items().push({ kind: 'text', text, x, y: y - size, size, bold });
  };

  for (const text of wrapped(faces.bold, TITLE, title, WIDTH)) {
    line(text, MARGIN, TITLE, true);
    y -= TITLE * LEADING;
  }
  y -= BODY;

  // The facts: each name in a column of its own, its value beside it, on as many lines as it takes.
  const names = Math.min(WIDTH * 0.4, Math.max(0, ...facts.map(([name]) => faces.bold.textWidth(name, BODY))));
  for (const [name, value] of facts) {
    const lines = wrapped(faces.regular, BODY, value, WIDTH - names - GAP);
    room(lines.length * BODY * LEADING);
    line(fitted(faces.bold, BODY, name, names), MARGIN, BODY, true);
    for (const text of lines) {
      line(text, MARGIN + names + GAP, BODY, false);
      y -= BODY * LEADING;
    }
  }

  for (const table of tables) {
    const { size, widths } = columnsOf(table, faces);
    const row = size * LEADING;
    // The heading stays with the column heads and the first row.
    y -= HEADING;
    room(HEADING * LEADING + 3 * row);
    outline.push({ title: table.title, page: pages.length - 1, left: MARGIN, top: y });
    line(fitted(faces.bold, HEADING, table.title, WIDTH), MARGIN, HEADING, true);
    y -= HEADING * LEADING;
    const cells = (texts: readonly string[], bold: boolean): void => {
      let x = MARGIN;
      for (const [i, column] of table.columns.entries()) {
        const face = bold ? faces.bold : faces.regular;
        const text = fitted(face, size, texts[i] ?? '', widths[i]);
        line(text, column.right === true ? x + widths[i] - face.textWidth(text, size) : x, size, bold);
        x += widths[i] + GAP;
      }
      y -= row;
    };
    const heads = (): void => {
      cells(
        table.columns.map((column) => column.label),
        true,
      );
      // Below the heads' descenders: the row's foot.
      items().push({ kind: 'rule', x: MARGIN, y, width: WIDTH });
    };
    heads();
    for (const texts of table.rows) {
      if (y - row < MARGIN) {
        newPage();
        heads();
      }
      cells(texts, false);
    }
  }

  if (remarks.length > 0) y -= HEADING;
  for (const remark of remarks) {
    for (const text of wrapped(faces.regular, BODY, remark, WIDTH)) {
      room(BODY * LEADING);
      line(text, MARGIN, BODY, false);
      y -= BODY * LEADING;
    }
    y -= BODY * 0.5;
  }
  return { pages, outline };
}

/**
 * The size a table is written in, and each column's width: what its widest text needs at the body's size. A table wider than the page is
 * written smaller, down to `SMALLEST`; if it still doesn't fit, each column gives up a part of what it needs, the widest the most.
 */
function columnsOf({ columns, rows }: ReportTable, faces: Faces): { size: number; widths: number[] } {
  // A job has thousands of points: no spread of the rows into one call.
  const at = (size: number): number[] =>
    columns.map((column, i) => rows.reduce((widest, row) => Math.max(widest, faces.regular.textWidth(row[i] ?? '', size)), faces.bold.textWidth(column.label, size)));
  const room = WIDTH - GAP * Math.max(0, columns.length - 1);
  const needed = at(BODY);
  const total = needed.reduce((sum, width) => sum + width, 0);
  if (total <= room) return { size: BODY, widths: needed };
  const size = Math.max(SMALLEST, Math.floor(((BODY * room) / total) * 10) / 10);
  const widths = at(size);
  const sum = widths.reduce((all, width) => all + width, 0);
  return { size, widths: sum <= room ? widths : shrunk(widths, room) };
}

/** Widths that add up to `room`: a column narrower than an even share keeps its width, the others share what is left. */
function shrunk(widths: readonly number[], room: number): number[] {
  const out = [...widths];
  let left = room;
  let open = out.map((_, i) => i);
  for (;;) {
    const share = left / open.length;
    const narrow = open.filter((i) => out[i] <= share);
    if (narrow.length === 0) {
      for (const i of open) out[i] = share;
      return out;
    }
    for (const i of narrow) left -= out[i];
    open = open.filter((i) => out[i] > share);
    if (open.length === 0) return out;
  }
}

/** `text` cut with an ellipsis to fit `width`; whole when it fits. */
export function fitted(face: PdfFont, size: number, text: string, width: number): string {
  if (face.textWidth(text, size) <= width) return text;
  const characters = [...text];
  while (characters.length > 0 && face.textWidth(`${characters.join('')}…`, size) > width) characters.pop();
  return characters.length === 0 ? '' : `${characters.join('').trimEnd()}…`;
}

/** `text` on lines no wider than `width`, broken between words; a word wider than a line is cut. */
export function wrapped(face: PdfFont, size: number, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n|\n|\r/u)) {
    let current = '';
    for (const word of paragraph.split(/ +/u)) {
      const next = current === '' ? word : `${current} ${word}`;
      if (current !== '' && face.textWidth(next, size) > width) {
        lines.push(current);
        current = word;
      } else current = next;
    }
    lines.push(fitted(face, size, current, width));
  }
  return lines;
}
