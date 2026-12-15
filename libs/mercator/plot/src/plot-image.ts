// A sheet as SVG or PNG (annotation PRD D16): the same drawing code as the PDF.

import { DrawContext } from '@mintplayer/mercator-render';
import { CanvasSink, type Ctx2D } from './canvas-sink';
import { pngLimits, PngEncoder, type PngSizeOptions } from './png';
import { fontRequestsOf } from './plot-pdf';
import { SvgSink } from './svg-sink';
import { defaultYield, drawOptionsOf, prepareSheet, throwIfAborted, type DrawEnv, type SheetRequest } from './sheet';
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
  const sink = new SvgSink({ ...sinkBase(source, options, notes), widthMm: sheet.widthMm, heightMm: sheet.heightMm });
  await sheet.draw(sink);
  const output = sink.finish();
  notes.replacedFonts = options.fonts === undefined ? [] : [...options.fonts.replaced];
  env.stats.paths = sink.paths;
  env.stats.glyphs = sink.glyphs;
  return { output, notes, stats: env.stats };
}

export interface PlotPngOptions extends PlotOptions, PngSizeOptions {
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

/**
 * One sheet as a PNG at `dpi`, drawn in strips of at most `maxStripPixels` (see {@link pngLimits}); throws `PlotImageTooLargeError`
 * for a sheet that is wider than a canvas can be. The sheet's drawing is read once per strip.
 */
export async function plotPng(source: PlotSource, request: SheetRequest, options: PlotPngOptions): Promise<PlotResult<PngOutput>> {
  const notes = emptyNotes();
  const strips: { done: number; of: number } = { done: 0, of: 1 };
  const env = envOf(source, options, notes, (phase, fraction) => options.onProgress?.({ phase, fraction: (strips.done + fraction) / strips.of, sheet: 0, sheets: 1 }));
  if (options.fonts !== undefined) await options.fonts.ready(fontRequestsOf(source.document));
  throwIfAborted(options.signal);
  const sheet = await prepareSheet(env, request, options.uprightPages ?? false);
  if (sheet === null) throw new Error('The sheet has no paper to plot on.');
  const limits = pngLimits(sheet.widthMm, sheet.heightMm, options);
  strips.of = limits.strips;
  const encoder = new PngEncoder(limits.widthPx, limits.heightPx);
  const make =
    options.createCanvas ??
    ((w: number, h: number) => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })));
  const k = options.dpi / 25.4;
  const base = sinkBase(source, options, notes);
  let paths = 0;
  for (let strip = 0; strip < limits.strips; strip++) {
    throwIfAborted(options.signal);
    strips.done = strip;
    const top = strip * limits.stripRows;
    const rows = Math.min(limits.stripRows, limits.heightPx - top);
    const canvas = make(limits.widthPx, rows);
    const ctx = canvas.getContext('2d') as (Ctx2D & { fillRect(x: number, y: number, w: number, h: number): void; setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void; getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } }) | null;
    if (ctx === null) throw new Error(`The canvas of ${limits.widthPx} by ${rows} pixels could not be made.`);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, limits.widthPx, rows);
    // Page millimetres, y up, to this strip's pixels.
    ctx.setTransform(k, 0, 0, -k, 0, limits.heightPx - top);
    const sink = new CanvasSink({ ...base, ctx, decode: options.decode });
    await sheet.draw(sink);
    sink.flush();
    paths += sink.paths;
    await encoder.addRows(ctx.getImageData(0, 0, limits.widthPx, rows).data);
    await env.tick();
  }
  const parts = await encoder.finish();
  notes.replacedFonts = options.fonts === undefined ? [] : [...options.fonts.replaced];
  env.stats.paths = paths;
  return { output: { parts, widthPx: limits.widthPx, heightPx: limits.heightPx, strips: limits.strips }, notes, stats: env.stats };
}
