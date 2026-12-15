// Reads a plot back with pdf.js (its legacy Node build), as the reader the tests check the output with.

import { openPdf } from '../../../pdf/src/testing/pdfjs';
import { loadPdfJs } from '../../../pdf/src/testing/pdfjs';
import { partsToBytes, type PdfParts } from '@mintplayer/mercator-pdf';

export const MM = 25.4 / 72;

export interface ReadSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Line width in mm. */
  width: number;
  color: string;
  dash: number[];
}

export interface ReadText {
  str: string;
  /** Where the text's origin is, in mm from the page's lower left. */
  x: number;
  y: number;
  /** Height in mm. */
  height: number;
}

export async function read(parts: PdfParts): Promise<{ bytes: Uint8Array; doc: Awaited<ReturnType<typeof openPdf>> }> {
  const bytes = await partsToBytes(parts);
  return { bytes, doc: await openPdf(bytes) };
}

/** The straight pieces of paths that were stroked on a page, in mm, with the width and colour in force. Clips and fills are not listed. */
export async function strokedSegments(doc: Awaited<ReturnType<typeof openPdf>>, pageNumber: number): Promise<ReadSegment[]> {
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  const list = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  const out: ReadSegment[] = [];
  let width = 1;
  let color = '#000000';
  let dash: number[] = [];
  const stack: { width: number; color: string; dash: number[] }[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push({ width, color, dash });
    else if (fn === OPS.restore) {
      const s = stack.pop();
      if (s !== undefined) ({ width, color, dash } = s);
    } else if (fn === OPS.setLineWidth) width = args[0] as number;
    else if (fn === OPS.setStrokeRGBColor) color = String(args[0]);
    else if (fn === OPS.setDash) dash = [...(args[0] as number[])];
    else if (fn === OPS.constructPath) {
      // pdf.js 6: [paint operator, [path data], box]; the data is 0 move, 1 line, 2 curve (6 numbers), 4 close.
      const paint = args[0] as number;
      const data = Array.from(Object.values((args[1] as Record<string, number>[])[0]) as unknown as number[]);
      let at = 0;
      let sub: { x: number; y: number }[] = [];
      const subs: { x: number; y: number }[][] = [];
      while (at < data.length) {
        const op = data[at++];
        if (op === 0) {
          if (sub.length > 0) subs.push(sub);
          sub = [{ x: data[at], y: data[at + 1] }];
          at += 2;
        } else if (op === 1) {
          sub.push({ x: data[at], y: data[at + 1] });
          at += 2;
        } else if (op === 2) {
          sub.push({ x: data[at + 4], y: data[at + 5] });
          at += 6;
        } else if (op === 3) {
          sub.push({ x: data[at + 2], y: data[at + 3] });
          at += 4;
        } else if (op === 4) {
          if (sub.length > 0) sub.push({ ...sub[0] });
        } else break;
      }
      if (sub.length > 0) subs.push(sub);
      if (paint === OPS.stroke || paint === OPS.closeStroke) {
        for (const p of subs) {
          for (let k = 0; k + 1 < p.length; k++) {
            out.push({ x0: p[k].x * MM, y0: p[k].y * MM, x1: p[k + 1].x * MM, y1: p[k + 1].y * MM, width: width * MM, color, dash: dash.map((d) => d * MM) });
          }
        }
      }
    }
  }
  return out;
}

/**
 * The texts of a page with the origin of the text matrix in force when they were shown, in mm from the lower left. (pdf.js's
 * own text items move the origin by the font's ascent, which says nothing of where the writer put the text.)
 */
export async function textsOf(doc: Awaited<ReturnType<typeof openPdf>>, pageNumber: number): Promise<ReadText[]> {
  const pdfjs = await loadPdfJs();
  const page = await doc.getPage(pageNumber);
  const list = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  const out: ReadText[] = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let size = 1;
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[];
    if (fn === OPS.beginText) tm = [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.setTextMatrix) tm = Object.values(args[0] as Record<string, number>);
    else if (fn === OPS.setFont) size = (args[1] as number) ?? 1;
    else if (fn === OPS.showText) {
      const glyphs = args[0] as { unicode?: string }[];
      const str = glyphs.map((g) => g.unicode ?? '').join('');
      out.push({ str, x: tm[4] * MM, y: tm[5] * MM, height: Math.hypot(tm[2], tm[3]) * size * MM });
    }
  }
  return out;
}

export async function pageSizeMm(doc: Awaited<ReturnType<typeof openPdf>>, pageNumber: number): Promise<[number, number]> {
  const page = await doc.getPage(pageNumber);
  const v = page.getViewport({ scale: 1 });
  return [v.width * MM, v.height * MM];
}
