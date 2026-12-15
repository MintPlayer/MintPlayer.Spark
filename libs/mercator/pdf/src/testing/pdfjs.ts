// pdf.js (Apache-2.0) through its legacy Node build, as the reader that a test checks the output with (annotation PRD F4).

import type { PDFDocumentProxy } from 'pdfjs-dist';

type PdfJs = typeof import('pdfjs-dist');

let loaded: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  loaded ??= (import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<PdfJs>);
  return loaded;
}

/** Opens bytes with pdf.js. Warnings are silenced; a damaged file rejects. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    password,
    verbosity: 0,
    useSystemFonts: false,
  });
  return task.promise;
}

/** All text of a page, in reading order, with its items. */
export async function pageText(doc: PDFDocumentProxy, pageNumber: number): Promise<string[]> {
  const page = await doc.getPage(pageNumber);
  const content = await page.getTextContent();
  return content.items.map((item) => ('str' in item ? item.str : ''));
}

/** How many times each operator name appears in a page's operator list. */
export async function operatorCounts(doc: PDFDocumentProxy, pageNumber: number): Promise<Record<string, number>> {
  const pdfjs = await loadPdfJs();
  const names = new Map<number, string>();
  for (const [name, code] of Object.entries(pdfjs.OPS)) {
    names.set(code as number, name);
  }
  const page = await doc.getPage(pageNumber);
  const list = await page.getOperatorList();
  const counts: Record<string, number> = {};
  for (const fn of list.fnArray) {
    const name = names.get(fn) ?? String(fn);
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}
