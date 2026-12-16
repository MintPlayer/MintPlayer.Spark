// A sheet as SVG or PNG (annotation PRD D16): the same drawing code as the PDF.

import { DrawContext } from '@mintplayer/mercator-render';
import { CanvasSink, type Ctx2D } from './canvas-sink';
import { exactPngLimits, pngLimits, PngEncoder, type PngLimits, type PngSizeOptions } from './png';
import { fontRequestsOf } from './plot-pdf';
import { SvgSink } from './svg-sink';
import { defaultYield, drawOptionsOf, prepareSheet, throwIfAborted, type DrawEnv, type SheetRequest, type ZoneSheet } from './sheet';
import { emptyNotes, type PlotNotes, type PlotOptions, type PlotResult, type PlotSource } from './types';

function envOf(source: PlotSource, options: PlotOptions, notes: PlotNotes, report: DrawEnv['progress']): DrawEnv {
  const yielder = options.yieldToOthers ?? defaultYield;
  return {
    source,
    options,
    notes,
    stats: { entities: 0, paths: 0, glyphs: 0 },
    async tick() {
      throwIfAborted(options.signal);
      await yielder();
    },
    progress: report,
  };
}

const sinkBase = (source: PlotSource, options: PlotOptions, notes: PlotNotes) => ({
  context: new DrawContext(source.document, drawOptionsOf(options)),
  pens: options.pens ?? null,
  lineweights: options.lineweights ?? true,
  hairlineMm: options.hairlineMm ?? 0.05,
  entityGroups: options.entityGroups ?? false,
  hatchAsLines: options.hatchAsLines ?? false,
  notes,
});

/** One sheet as an SVG document: parts of text, in millimetres, layers as groups. */
export async function plotSvg(source: PlotSource, request: SheetRequest, options: PlotOptions = {}): Promise<PlotResult<string[]>> {
  const notes = emptyNotes();
  const env = envOf(source, options, notes, (phase, fraction) => options.onProgress?.({ phase, fraction, sheet: 0, sheets: 1 }));
  if (options.fonts !== undefined) await options.fonts.ready(fontRequestsOf(source.document));
  throwIfAborted(options.signal);
  const sheet = await prepareSheet(env, request, options.uprightPages ?? false);
  if (sheet === null) throw new Error('The sheet has no paper to plot on.');
  const sink = new SvgSink({ ...sinkBase(source, options, notes), widthMm: sheet.widthMm, heightMm: sheet.heightMm, background: options.background });
  await sheet.draw(sink);
  const output = sink.finish();
  notes.replacedFonts = options.fonts === undefined ? [] : [...options.fonts.replaced];
  env.stats.paths = sink.paths;
  env.stats.glyphs = sink.glyphs;
  return { output, notes, stats: env.stats };
}

export interface PlotPngOptions extends PlotOptions, Omit<PngSizeOptions, 'dpi'> {
  /** Pixels per inch: the picture's size follows the sheet's (print sizes). Give this or `sizePx`. */
  dpi?: number;
  /**
   * An exact size in pixels (icons and cursors, D5): the page is scaled to fill exactly these pixels, with no rounding drift, so
   * a 32 mm page is 16 pixels wide at 0.5 px per mm. Wins over `dpi`. A page of another shape than this is stretched to it, so
   * give a square zone a square size.
   */
  sizePx?: { width: number; height: number };
  /**
   * The least width of a line, a hatch line and a point symbol in pixels (D6). Off by default, so a print keeps its weights; at an
   * image size a 0.2 mm line on a 100 mm page would be a third of a pixel at 16 px, and this keeps it a pixel. Wider lines keep their
   * share of the page.
   */
  minLinePx?: number;
  /** Makes the canvas of a strip. Default: an `OffscreenCanvas`, else a `canvas` element. */
  createCanvas?(width: number, height: number): { getContext(kind: '2d'): unknown };
  /** Reads a strip's pixels. Default: `getImageData`. */
  decode?(bytes: Uint8Array, type: string): Promise<unknown>;
}

export interface PngOutput {
  /** The file as chunks in order. */
  parts: Uint8Array[];
  widthPx: number;
  heightPx: number;
  strips: number;
}

/** A picture's pixels, 8 bits per channel, rows from the top, alpha last: what the ICO, CUR, ANI, GIF, APNG and WebP writers take. */
export interface RgbaPixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

type StripCtx = Ctx2D & {
  fillRect(x: number, y: number, w: number, h: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
};

/**
 * Draws a sheet strip by strip on canvases and hands each strip's pixels to `take`. The sheet's drawing is read once per strip. The page
 * is scaled by the unrounded pixels per millimetre of each axis, so an exact `sizePx` is filled to its last pixel.
 */
async function drawStrips(
  source: PlotSource,
  request: SheetRequest,
  options: PlotPngOptions,
  take: (width: number, rows: number, data: Uint8ClampedArray) => Promise<void> | void,
  start: (widthPx: number, heightPx: number) => void,
): Promise<{ widthPx: number; heightPx: number; strips: number; notes: PlotNotes; stats: PlotResult<unknown>['stats'] }> {
  const notes = emptyNotes();
  const strips: { done: number; of: number } = { done: 0, of: 1 };
  const env = envOf(source, options, notes, (phase, fraction) => options.onProgress?.({ phase, fraction: (strips.done + fraction) / strips.of, sheet: 0, sheets: 1 }));
  if (options.fonts !== undefined) await options.fonts.ready(fontRequestsOf(source.document));
  throwIfAborted(options.signal);
  const sheet = await prepareSheet(env, request, options.uprightPages ?? false);
  if (sheet === null) throw new Error('The sheet has no paper to plot on.');
  let limits: PngLimits;
  let kx: number;
  let ky: number;
  if (options.sizePx !== undefined) {
    limits = exactPngLimits(options.sizePx.width, options.sizePx.height, options);
    kx = limits.widthPx / sheet.widthMm;
    ky = limits.heightPx / sheet.heightMm;
  } else {
    if (options.dpi === undefined) throw new Error('A PNG needs a dpi or a size in pixels.');
    limits = pngLimits(sheet.widthMm, sheet.heightMm, { ...options, dpi: options.dpi });
    kx = options.dpi / 25.4;
    ky = kx;
  }
  strips.of = limits.strips;
  start(limits.widthPx, limits.heightPx);
  const transparent = options.background === 'transparent';
  const make =
    options.createCanvas ??
    ((w: number, h: number) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })));
  // The floor in millimetres of the page, from the axis that has the fewest pixels per millimetre.
  const minLineMm = options.minLinePx !== undefined && options.minLinePx > 0 ? options.minLinePx / Math.min(kx, ky) : 0;
  const base = { ...sinkBase(source, options, notes), minLineMm };
  let paths = 0;
  for (let strip = 0; strip < limits.strips; strip++) {
    throwIfAborted(options.signal);
    strips.done = strip;
    const top = strip * limits.stripRows;
    const rows = Math.min(limits.stripRows, limits.heightPx - top);
    const canvas = make(limits.widthPx, rows);
    const ctx = canvas.getContext('2d') as StripCtx | null;
    if (ctx === null) throw new Error(`The canvas of ${limits.widthPx} by ${rows} pixels could not be made.`);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // A new canvas is transparent: a transparent picture paints nothing behind the drawing, a plot paints the paper.
    if (!transparent) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, limits.widthPx, rows);
    }
    // Page millimetres, y up, to this strip's pixels.
    ctx.setTransform(kx, 0, 0, -ky, 0, limits.heightPx - top);
    const sink = new CanvasSink({ ...base, ctx, decode: options.decode });
    await sheet.draw(sink);
    sink.flush();
    paths += sink.paths;
    await take(limits.widthPx, rows, ctx.getImageData(0, 0, limits.widthPx, rows).data);
    await env.tick();
  }
  notes.replacedFonts = options.fonts === undefined ? [] : [...options.fonts.replaced];
  env.stats.paths = paths;
  return { widthPx: limits.widthPx, heightPx: limits.heightPx, strips: limits.strips, notes, stats: env.stats };
}

/**
 * One sheet as a PNG at `dpi` or at an exact `sizePx`, drawn in strips of at most `maxStripPixels` (see {@link pngLimits}); throws
 * `PlotImageTooLargeError` for a sheet that is wider than a canvas can be. With `background: 'transparent'` the file is RGBA (colour
 * type 6); otherwise it is RGB on white paper, as before.
 */
export async function plotPng(source: PlotSource, request: SheetRequest, options: PlotPngOptions): Promise<PlotResult<PngOutput>> {
  const held: { encoder: PngEncoder | null } = { encoder: null };
  const done = await drawStrips(
    source,
    request,
    options,
    (_width, _rows, data) => held.encoder!.addRows(data),
    (w, h) => {
      held.encoder = new PngEncoder(w, h, options.background === 'transparent');
    },
  );
  const parts = await held.encoder!.finish();
  return { output: { parts, widthPx: done.widthPx, heightPx: done.heightPx, strips: done.strips }, notes: done.notes, stats: done.stats };
}

/** One sheet's RGBA pixels, not encoded, for the writers of other formats. Holds the whole picture, so it is for image sizes. */
export async function plotPixels(source: PlotSource, request: SheetRequest, options: PlotPngOptions): Promise<PlotResult<RgbaPixels>> {
  let data = new Uint8ClampedArray(0);
  let at = 0;
  const done = await drawStrips(
    source,
    request,
    options,
    (_width, _rows, strip) => {
      data.set(strip, at);
      at += strip.length;
    },
    (w, h) => {
      data = new Uint8ClampedArray(w * h * 4);
    },
  );
  return { output: { width: done.widthPx, height: done.heightPx, data }, notes: done.notes, stats: done.stats };
}

/**
 * A square the size of an icon holds a zone that is not square (D4): a zone centred on a square page of the longer side, at an exact
 * size. The same as `plotPixels` with the zone's `square` set and a square `sizePx`.
 */
export function plotZonePixels(source: PlotSource, zone: ZoneSheet, sidePx: number, options: Omit<PlotPngOptions, 'sizePx'> = {}): Promise<PlotResult<RgbaPixels>> {
  return plotPixels(source, { kind: 'zone', zone: { ...zone, square: true } }, { background: 'transparent', ...options, sizePx: { width: sidePx, height: sidePx } });
}

