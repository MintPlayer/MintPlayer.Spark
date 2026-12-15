import { paperSizeOf } from '@mintplayer/mercator-underlay';
import { openPdf, PdfPasswordError, type PdfFile, type PdfLayer } from '@mintplayer/mercator-underlay/pdf';
import { PDF_ASSETS } from './pdf-assets';

// What the PDF dialog shows of a file before a page is chosen (annotation PRD D26, M9): its pages with their size, its layers, and a small
// picture of a page. PAGE ONLY; pdf.js is loaded by `openPdf` when this is first called.

/** A file this large is a scan, as a rule, and pdf.js would decode all of its picture for a preview (S6: gigabytes). No preview is made then. */
export const PREVIEW_MAX_BYTES = 15 * 1024 * 1024;

export interface PdfPageSummary {
  /** 1-based. */
  readonly page: number;
  /** In page units (1/72 inch times the user unit), as the page is shown. */
  readonly width: number;
  readonly height: number;
  readonly userUnit: number;
  /** The paper it is ("A3", landscape or not), or null. */
  readonly paper: { readonly name: string; readonly landscape: boolean } | null;
}

export interface PdfSummary {
  readonly pageCount: number;
  readonly layers: readonly PdfLayer[];
  /** The first page; the others are read when the user goes to them. */
  readonly first: PdfPageSummary;
  readonly file: PdfFile;
}

/** Opens a PDF for the dialog. Throws `PdfPasswordError` when it needs a password. */
export async function summarizePdf(blob: Blob, password?: string): Promise<PdfSummary> {
  const file = await openPdf(blob, { assets: PDF_ASSETS, password });
  return { pageCount: file.pageCount, layers: file.layers, first: await pageSummary(file, 1), file };
}

export { PdfPasswordError };

/** The size of page `page` (1-based). */
export async function pageSummary(file: PdfFile, page: number): Promise<PdfPageSummary> {
  const opened = await file.openPage(page - 1);
  const { width, height, userUnit } = opened.info;
  opened.release();
  return { page, width, height, userUnit, paper: paperSizeOf(width, height, userUnit) };
}

/** A page as one bitmap of at most 512 pixels on its long side, on white paper; null when it cannot be drawn. */
export async function previewPage(file: PdfFile, page: number): Promise<ImageBitmap | null> {
  const opened = await file.openPage(page - 1);
  try {
    const tiles = opened.tiles({ resolution: 0.5, maxLevelPixels: 512, background: 'paper' });
    const last = tiles.levels[tiles.levels.length - 1];
    const bitmap = await tiles.getTile(last.level, 0, 0);
    tiles.dispose();
    return bitmap;
  } catch {
    return null;
  } finally {
    opened.release();
  }
}
