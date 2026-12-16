// Sheets as one PDF file (annotation PRD D13, D14, D16): one page per layout, with bookmarks and page labels, the layers shared between
// the pages by name, and fonts and images written once.

import type { CadDocument, Layout } from '@mintplayer/mercator-cad';
import { PdfWriter, type PdfParts } from '@mintplayer/mercator-pdf';
import { DrawContext, type TextMode } from '@mintplayer/mercator-render';
import type { FontRequest } from '@mintplayer/mercator-text';
import { newShared, PdfSink, PT_PER_MM } from './pdf-sink';
import {
  defaultYield, drawLayout, drawModel, drawOptionsOf, drawZone, modelGeometry, sheetGeometry, throwIfAborted, zoneGeometry,
  type DrawEnv, type SheetRequest,
} from './sheet';
import { emptyNotes, type PlotOptions, type PlotResult, type PlotSource } from './types';

/** Every font a drawing's text styles ask for, in the four faces, so that a text with bold or italic codes finds its file loaded. */
export function fontRequestsOf(document: CadDocument): FontRequest[] {
  const out: FontRequest[] = [];
  for (const style of document.textStyles.entries()) {
    const name = style.filename;
    const bigFont = style.bigFontFilename || undefined;
    for (const bold of [false, true]) for (const italic of [false, true]) out.push({ name, bigFont, bold, italic });
  }
  out.push({ name: 'Arial' }, { name: 'Arial', bold: true }, { name: 'Arial', italic: true });
  return out;
}

/**
 * Plots sheets into one PDF. Returns the file as parts (`partsToBlob`, `partsToBytes` of the pdf library) and what the plot left out
 * or replaced, as data (D12, D21, D23).
 */
export async function plotPdf(source: PlotSource, requests: readonly SheetRequest[], options: PlotOptions = {}): Promise<PlotResult<PdfParts>> {
  const notes = emptyNotes();
  const stats = { entities: 0, paths: 0, glyphs: 0 };
  const document = source.document;
  const writer = new PdfWriter({
    title: options.title,
    author: options.author,
    subject: options.subject,
    creator: 'Mercator',
    creationDate: options.creationDate,
    modificationDate: options.creationDate,
  });
  const shared = newShared(writer);
  const yielder = options.yieldToOthers ?? defaultYield;
  const sheets = requests.length;
  let sheetIndex = 0;
  const report = (phase: 'fonts' | 'images' | 'viewports' | 'paper' | 'model' | 'writing', inner: number): void => {
    options.onProgress?.({ phase, fraction: Math.min(1, (sheetIndex + inner) / Math.max(1, sheets)), sheet: sheetIndex, sheets });
  };
  const env: DrawEnv = {
    source,
    options,
    notes,
    stats,
    async tick() {
      throwIfAborted(options.signal);
      await yielder();
    },
    progress: (phase, fraction) => report(phase, fraction),
  };

  if (options.fonts !== undefined) {
    report('fonts', 0);
    await options.fonts.ready(fontRequestsOf(document));
  }
  throwIfAborted(options.signal);
  // The layers in the order of the drawing's table, so the layers panel reads as the drawing's list does.
  for (const layer of document.layers.entries()) if (layer.plotFlag) shared.layers.of(layer);

  const names: string[] = [];
  for (; sheetIndex < sheets; sheetIndex++) {
    const request = requests[sheetIndex];
    throwIfAborted(options.signal);
    const sinkContext = new DrawContext(document, drawOptionsOf(options));
    const common = { context: sinkContext, pens: options.pens ?? null, lineweights: options.lineweights ?? true, hairlineMm: options.hairlineMm ?? 0.05, hatchAsLines: options.hatchAsLines ?? false, notes, shared, pixels: options.pixels };
    if (request.kind === 'layout') {
      const geometry = sheetGeometry(request.layout, options.uprightPages ?? false);
      if (geometry === null) continue;
      const page = writer.beginPage({ width: geometry.widthMm * PT_PER_MM, height: geometry.heightMm * PT_PER_MM });
      const sink = new PdfSink({ ...common, canvas: page, userUnit: page.userUnit });
      await drawLayout(env, request.layout, sink, geometry);
      sink.flush();
      stats.paths += sink.paths;
      stats.glyphs += sink.glyphs;
      await page.end();
      names.push(request.name ?? request.layout.name);
    } else if (request.kind === 'zone') {
      const geometry = zoneGeometry(request.zone);
      if (geometry === null) continue;
      const page = writer.beginPage({ width: geometry.widthMm * PT_PER_MM, height: geometry.heightMm * PT_PER_MM });
      const sink = new PdfSink({ ...common, canvas: page, userUnit: page.userUnit });
      await drawZone(env, sink, geometry);
      sink.flush();
      stats.paths += sink.paths;
      stats.glyphs += sink.glyphs;
      await page.end();
      names.push(request.name ?? 'Zone');
    } else {
      const geometry = await modelGeometry(env, request.sheet);
      if (geometry === null) continue;
      const page = writer.beginPage({ width: request.sheet.widthMm * PT_PER_MM, height: request.sheet.heightMm * PT_PER_MM });
      const sink = new PdfSink({ ...common, canvas: page, userUnit: page.userUnit });
      await drawModel(env, sink, geometry, request.sheet);
      sink.flush();
      stats.paths += sink.paths;
      stats.glyphs += sink.glyphs;
      await page.end();
      names.push(request.name ?? 'Model');
    }
  }
  sheetIndex = sheets;
  if (names.length > 0) {
    writer.setOutline(names.map((title, index) => ({ title, page: { index } })));
    writer.setPageLabels(names.map((name, index) => ({ fromPage: index, style: 'none' as const, prefix: name })));
  }
  report('writing', 1);
  const parts = await writer.finish();
  notes.replacedFonts = options.fonts === undefined ? [] : [...options.fonts.replaced];
  notes.fontsNotEmbedded = [...new Set(notes.fontsNotEmbedded)];
  return { output: parts, notes, stats };
}

export type { SheetRequest, TextMode };
