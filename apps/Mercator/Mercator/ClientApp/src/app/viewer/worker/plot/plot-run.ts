import type { BlockRecord, CadDocument, Layout } from '@mintplayer/mercator-cad';
import { partsToBlob } from '@mintplayer/mercator-pdf';
import {
  PenTableError,
  PlotImageTooLargeError,
  plotPdf,
  plotPng,
  plotSvg,
  sheetGeometry,
  type PlotNotes,
  type PlotOptions,
  type SheetRequest,
} from '@mintplayer/mercator-plot';
import { sheetsOf, unitsPerMetreOfDocument } from '@mintplayer/mercator-snap';
import type { FontSet } from '@mintplayer/mercator-text';
import { workerFonts } from '../../fonts/drawing-fonts';
import { mmPerUnitOf, previewDpi } from '../../plot/plot-settings';
import type { PlotDrawingInfo, PlotFailure, PlotFile, PlotJob, PlotJobSheet, PlotSheetInfo } from '../../plot/plot-types';
import { plotFiles, type PlotFiles } from './plot-files';
import { pensOf } from './plot-pens';
import { blockKey, openForPlot, type PlotHost } from './plot-source';

// The plot's work in the drawing's worker, in steps (annotation PRD D13 to D16, M7, M13): from the job's choices to a file. The plot
// library yields to the event loop every 2,000 entities, so the drawing's worker keeps answering while a plot runs, and an
// `AbortSignal` stops it between two of them. Nothing here is sent to a server.

/** A plot that cannot be made, with the reason the page words. */
export class PlotJobError extends Error {
  constructor(
    readonly reason: PlotFailure,
    message: string,
  ) {
    super(message);
    this.name = 'PlotJobError';
  }
}

export interface PlotHooks {
  readonly signal: AbortSignal;
  progress?(progress: { fraction: number; phase: string; sheet: number; sheets: number }): void;
  /** The drawing's files (tests give their own). */
  readonly files?: PlotFiles;
  /** The fonts the texts are laid out in: the worker's own unless a test gives others. */
  readonly fonts?: FontSet;
  /** The PDF's creation date: now unless a test fixes it. */
  readonly now?: Date;
}

/**
 * A sheet is plotted as the screen shows it, upright: a landscape sheet is a landscape page (annotation PRD D10). Its page setup stores the
 * paper upright and a quarter turn (AutoCAD's "landscape" on 297 by 420 mm), and the page as it comes out of a printer was a portrait page
 * with the drawing on its side, which the dialog called portrait (found by hand 2026-12-15). A PDF is read on a screen first, and a printer
 * turns a page to its paper.
 */
const UPRIGHT = true;

/** The sheets of the drawing in the order of its tabs, with the page setup the dialog shows. */
export function drawingInfoOf(document: CadDocument, drawingScale: number): PlotDrawingInfo {
  const sheets: PlotSheetInfo[] = [];
  for (const layout of sheetsOf(document)) {
    const geometry = sheetGeometry(layout, UPRIGHT);
    if (geometry === null) continue;
    sheets.push({
      name: layout.name,
      widthMm: Math.round(geometry.widthMm * 10) / 10,
      heightMm: Math.round(geometry.heightMm * 10) / 10,
      rotation: geometry.sheet.rotation,
      penTableName: layout.styleSheet.trim() === '' ? null : layout.styleSheet.trim(),
    });
  }
  return { sheets, unitsPerMetre: unitsPerMetreOfDocument(document), drawingScale };
}

function layoutNamed(document: CadDocument, name: string): Layout {
  const layout = sheetsOf(document).find((own) => own.name === name);
  if (layout === undefined) throw new PlotJobError('noSheet', `The sheet ${name} is not in the drawing.`);
  return layout;
}

function spaceOf(document: CadDocument, owner: string): BlockRecord {
  const space = document.blockRecords.entries().find((block) => blockKey(block) === owner);
  if (space === undefined) throw new PlotJobError('noSheet', 'The board is not in the drawing.');
  return space;
}

/** The plot library's request for each sheet of the job. A sheet without paper is refused here, before any work is done. */
export function requestsOf(job: PlotJob, document: CadDocument): SheetRequest[] {
  const unitsPerMetre = unitsPerMetreOfDocument(document);
  return job.sheets.map((sheet: PlotJobSheet): SheetRequest => {
    if (sheet.kind === 'layout') {
      const layout = layoutNamed(document, sheet.name);
      if (sheetGeometry(layout, UPRIGHT) === null) throw new PlotJobError('noPaper', `The sheet ${sheet.name} has no paper size.`);
      return { kind: 'layout', layout, name: sheet.name };
    }
    return {
      kind: 'model',
      name: 'Model',
      sheet: {
        widthMm: sheet.widthMm,
        heightMm: sheet.heightMm,
        marginMm: sheet.marginMm,
        area: sheet.window === null ? { kind: 'extents' } : { kind: 'window', box: sheet.window },
        scale: sheet.denominator === null ? { kind: 'fit' } : { kind: 'ratio', mmPerUnit: mmPerUnitOf(sheet.denominator, unitsPerMetre) },
        ...(sheet.owner === undefined ? {} : { space: spaceOf(document, sheet.owner) }),
      },
    };
  });
}

/** The page of a request, in millimetres. */
function pageOf(request: SheetRequest): { widthMm: number; heightMm: number } {
  if (request.kind === 'model') return { widthMm: request.sheet.widthMm, heightMm: request.sheet.heightMm };
  // An image zone is made by the image export (docs/mercator_image_icon_export_PRD.md D4), not by a plot job; its page is the frame itself.
  if (request.kind === 'zone') return { widthMm: request.zone.width, heightMm: request.zone.height };
  const geometry = sheetGeometry(request.layout, UPRIGHT);
  if (geometry === null) throw new PlotJobError('noPaper', `The sheet ${request.name ?? request.layout.name} has no paper size.`);
  return { widthMm: geometry.widthMm, heightMm: geometry.heightMm };
}

async function optionsOf(job: PlotJob, hooks: PlotHooks, files: PlotFiles, report: PlotOptions['onProgress']): Promise<PlotOptions> {
  let pens;
  try {
    pens = await pensOf(job.penBytes, job.color);
  } catch (error) {
    if (error instanceof PenTableError) throw new PlotJobError('penTable', error.message);
    throw error;
  }
  return {
    pens,
    lineweights: job.lineweights,
    fonts: hooks.fonts ?? workerFonts().set,
    signal: hooks.signal,
    onProgress: report,
    title: job.title,
    creationDate: hooks.now ?? new Date(),
    pixels: files.pixels,
    uprightPages: UPRIGHT,
  };
}

/** Words a failure for the page: the reason code and the library's own message. */
export function failureOf(error: unknown, signal?: AbortSignal): { cancelled: boolean; reason: PlotFailure; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return { cancelled: true, reason: 'other', message };
  if (error instanceof PlotJobError) return { cancelled: false, reason: error.reason, message };
  if (error instanceof PlotImageTooLargeError) return { cancelled: false, reason: 'tooLarge', message };
  if (error instanceof PenTableError) return { cancelled: false, reason: 'penTable', message };
  if (/no paper/i.test(message)) return { cancelled: false, reason: 'noPaper', message };
  return { cancelled: false, reason: 'other', message };
}

/** A small picture of one sheet, by the same drawing code as the plot (the PNG sink, in at most 900 pixels). */
export async function previewSheet(
  host: PlotHost,
  job: PlotJob,
  index: number,
  hooks: PlotHooks,
): Promise<{ picture: Blob; widthPx: number; heightPx: number; notes: PlotNotes }> {
  const opened = openForPlot(host);
  const files = hooks.files ?? plotFiles(host.key);
  const requests = requestsOf(job, opened.document);
  const request = requests[index];
  if (request === undefined) throw new PlotJobError('noSheet', 'There is no such sheet.');
  const page = pageOf(request);
  const options = await optionsOf(job, hooks, files, (p) => hooks.progress?.({ ...p }));
  const source = opened.source({ drawingScale: host.drawingScale(), image: files.image, underlayFile: files.underlayFile });
  const dpi = previewDpi(page.widthMm, page.heightMm);
  const result = await plotPng(source, request, { ...options, dpi });
  return {
    picture: new Blob(result.output.parts as BlobPart[], { type: 'image/png' }),
    widthPx: result.output.widthPx,
    heightPx: result.output.heightPx,
    notes: result.notes,
  };
}

export const mergeNotes = (into: PlotNotes, from: PlotNotes): PlotNotes => ({
  replacedFonts: [...new Map([...into.replacedFonts, ...from.replacedFonts].map((f) => [`${f.asked}|${f.used}`, f])).values()],
  fontsNotEmbedded: [...new Set([...into.fontsNotEmbedded, ...from.fontsNotEmbedded])],
  missingImages: [...new Set([...into.missingImages, ...from.missingImages])],
  missingUnderlays: [...new Set([...into.missingUnderlays, ...from.missingUnderlays])],
  missingReferences: [...new Set([...into.missingReferences, ...from.missingReferences])],
  viewsWithoutScale: [...into.viewsWithoutScale, ...from.viewsWithoutScale],
  skipped: {
    notPlotted: into.skipped.notPlotted + from.skipped.notPlotted,
    invisible: into.skipped.invisible + from.skipped.invisible,
    viewportsOff: into.skipped.viewportsOff + from.skipped.viewportsOff,
    viewportFrames: into.skipped.viewportFrames + from.skipped.viewportFrames,
  },
  unsupported: [...new Set([...into.unsupported, ...from.unsupported])],
});

/**
 * Plots the job: one PDF with a page per sheet, or an SVG or a PNG per sheet. The files are named by their sheet (a PDF by the title);
 * the page gives them their file names. Throws `PlotJobError`, the library's errors and an AbortError.
 */
export async function runPlot(host: PlotHost, job: PlotJob, hooks: PlotHooks): Promise<{ files: PlotFile[]; notes: PlotNotes; entities: number }> {
  const opened = openForPlot(host);
  const files = hooks.files ?? plotFiles(host.key);
  const requests = requestsOf(job, opened.document);
  if (requests.length === 0) throw new PlotJobError('noSheet', 'No sheet was chosen.');
  const source = opened.source({ drawingScale: host.drawingScale(), image: files.image, underlayFile: files.underlayFile });
  const total = requests.length;
  const report = (done: number) => (p: { phase: string; fraction: number; sheet: number; sheets: number }) =>
    hooks.progress?.({ fraction: job.format === 'pdf' ? p.fraction : (done + p.fraction) / total, phase: p.phase, sheet: job.format === 'pdf' ? p.sheet : done, sheets: total });
  if (job.format === 'pdf') {
    const result = await plotPdf(source, requests, await optionsOf(job, hooks, files, report(0)));
    return { files: [{ name: job.title, blob: partsToBlob(result.output) }], notes: result.notes, entities: result.stats.entities };
  }
  let notes: PlotNotes | null = null;
  let entities = 0;
  const made: PlotFile[] = [];
  for (let i = 0; i < requests.length; i++) {
    const request = requests[i];
    const name = request.name ?? (request.kind === 'layout' ? request.layout.name : 'Model');
    const options = await optionsOf(job, hooks, files, report(i));
    if (job.format === 'svg') {
      const result = await plotSvg(source, request, options);
      made.push({ name, blob: new Blob(result.output, { type: 'image/svg+xml' }) });
      notes = notes === null ? result.notes : mergeNotes(notes, result.notes);
      entities += result.stats.entities;
    } else {
      const result = await plotPng(source, request, { ...options, dpi: job.dpi });
      made.push({ name, blob: new Blob(result.output.parts as BlobPart[], { type: 'image/png' }) });
      notes = notes === null ? result.notes : mergeNotes(notes, result.notes);
      entities += result.stats.entities;
    }
  }
  hooks.progress?.({ fraction: 1, phase: 'writing', sheet: total, sheets: total });
  return { files: made, notes: notes!, entities };
}
