import {
  encodeAni,
  encodeAnimatedWebp,
  encodeApng,
  encodeGif,
  encodeIcon,
  encodePng,
  type IconEntry,
  type Rgba,
  type WebpStillEncoder,
} from '@mintplayer/image-formats';
import { emptyNotes, PlotImageTooLargeError, plotSvg, plotZonePixels, type PlotNotes, type PlotOptions, type PlotPngOptions, type PlotSource, type ZoneSheet } from '@mintplayer/mercator-plot';
import type { FontSet } from '@mintplayer/mercator-text';
import { workerFonts } from '../../fonts/drawing-fonts';
import { animateSvg } from '../../images/svg-animation';
import { clipFramesOf, clipsOf, type ClipFrames } from '../../images/clip-frames';
import {
  bySize,
  DEFAULT_FPS,
  delayMsOf,
  exportFileNames,
  exportProblems,
  frameTimes,
  hotspotPx,
  jiffiesOf,
  maskableZone,
  needsClip,
  rowImageFormat,
  safeStem,
  WEB_ICO_SIZES,
  WEB_SET_FILES,
  webManifest,
  webSetZone,
  webSnippet,
  zoneSheetOf,
} from '../../images/image-export-plan';
import type { ImageExportFailure, ImageExportFile, ImageExportJob, ImagePreviewRow } from '../../images/image-export-types';
import { type ImageExport, type ImageExportRow, type ImagePoint, type ImageZone } from '../../images/image-setup';
import { chooseWebpEncoder } from '../../images/webp-encoders';
import { mergeNotes } from './plot-run';
import { plotFiles, type PlotFiles } from './plot-files';
import { openForPlot, type OpenedPlot, type PlotHost } from './plot-source';

// The image export's work in the drawing's worker (docs/mercator_image_icon_export_PRD.md D3, D5, D6, D7, D11, D12, D18): each row's zone drawn
// at its own size on a transparent page with a floor of one pixel for a line, then the writers of `@mintplayer/image-formats`. A clip is drawn
// frame by frame at i / fps, every frame from the rest pose. Nothing here is sent to a server.

/** An export that cannot be made, with the reason the page words. */
export class ImageJobError extends Error {
  constructor(
    readonly reason: ImageExportFailure,
    message: string,
  ) {
    super(message);
    this.name = 'ImageJobError';
  }
}

export interface ImageExportHooks {
  readonly signal: AbortSignal;
  progress?(progress: { fraction: number; done: number; total: number }): void;
  readonly files?: PlotFiles;
  readonly fonts?: FontSet;
  /** The WebP encoder: the browser's or libwebp's unless a test gives its own. */
  readonly webp?: WebpStillEncoder;
  /** Makes the canvas a picture is drawn on: the worker's own `OffscreenCanvas` unless a test gives another. */
  readonly createCanvas?: PlotPngOptions['createCanvas'];
}

/** The most memory the frames of one animated image may take: a clip of a minute at 60 fps in 1024 pixels would not fit. */
export const MAX_FRAME_BYTES = 400 * 1024 * 1024;
/** The least width of a line on the page, in pixels (D6). */
export const MIN_LINE_PX = 1;

const throwIfAborted = (signal: AbortSignal): void => {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The export was cancelled.', 'AbortError');
};

/** Words a failure for the page. */
export function imageFailureOf(error: unknown, signal?: AbortSignal): { cancelled: boolean; reason: ImageExportFailure; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return { cancelled: true, reason: 'other', message };
  if (error instanceof ImageJobError) return { cancelled: false, reason: error.reason, message };
  if (error instanceof PlotImageTooLargeError) return { cancelled: false, reason: 'tooLarge', message };
  return { cancelled: false, reason: 'other', message };
}

interface Sheet {
  readonly opened: OpenedPlot;
  readonly source: PlotSource;
  readonly options: PlotOptions;
  readonly createCanvas: PlotPngOptions['createCanvas'];
  readonly zones: ReadonlyMap<string, ImageZone>;
  notes: PlotNotes | null;
}

function openSheet(host: PlotHost, job: ImageExportJob, hooks: ImageExportHooks): Sheet {
  const opened = openForPlot(host);
  const files = hooks.files ?? plotFiles(host.key);
  return {
    opened,
    source: opened.source({ drawingScale: host.drawingScale(), image: files.image, underlayFile: files.underlayFile }),
    options: {
      pens: null,
      lineweights: true,
      fonts: hooks.fonts ?? workerFonts().set,
      signal: hooks.signal,
      pixels: files.pixels,
      title: job.stem,
    },
    createCanvas: hooks.createCanvas,
    zones: new Map(job.zones.map((zone) => [zone.id, zone])),
    notes: null,
  };
}

function zoneOf(sheet: Sheet, id: string): ImageZone {
  const zone = sheet.zones.get(id);
  if (zone === undefined) throw new ImageJobError('missingZone', `A row points at a zone that is not in the drawing (${id}).`);
  return zone;
}

/** One zone at `size` pixels, transparent, lines at least a pixel wide (D5, D6). */
async function pixelsOf(sheet: Sheet, source: PlotSource, zone: ZoneSheet, size: number): Promise<Rgba> {
  throwIfAborted(sheet.options.signal!);
  const result = await plotZonePixels(source, zone, size, { ...sheet.options, minLinePx: MIN_LINE_PX, createCanvas: sheet.createCanvas });
  sheet.notes = sheet.notes === null ? result.notes : mergeNotes(sheet.notes, result.notes);
  return result.output;
}

async function svgOf(sheet: Sheet, source: PlotSource, zone: ZoneSheet, entityGroups: boolean): Promise<string> {
  const result = await plotSvg(source, { kind: 'zone', zone }, { ...sheet.options, background: 'transparent', entityGroups });
  sheet.notes = sheet.notes === null ? result.notes : mergeNotes(sheet.notes, result.notes);
  return result.output.join('');
}

const bytesBlob = (bytes: Uint8Array, type: string): Blob => new Blob([bytes as BlobPart], { type });
const textBlob = (text: string, type: string): Blob => new Blob([text], { type });

/** The export's clip as frames, when it names one; refuses a clip the drawing lacks. */
function clipOf(sheet: Sheet, exp: ImageExport): ClipFrames | null {
  const name = exp.clip ?? null;
  if (name === null) {
    if (needsClip(exp.format)) throw new ImageJobError('noClip', 'An animated image is made from a clip.');
    return null;
  }
  const frames = clipFramesOf(sheet.opened, sheet.source, name);
  if (frames === null) throw new ImageJobError('noClip', `The drawing has no clip named ${name}.`);
  return frames;
}

function checkJob(sheet: Sheet, job: ImageExportJob): void {
  const problems = exportProblems(job.export, job.zones, clipsOf(sheet.opened.document));
  if (problems.includes('noRows')) throw new ImageJobError('noRows', 'The export has no rows.');
  if (problems.includes('missingZone')) throw new ImageJobError('missingZone', 'A row points at a zone that is gone.');
  if (problems.includes('noClip') || problems.includes('unknownClip')) throw new ImageJobError('noClip', 'The export names no clip, or one the drawing lacks.');
}

/** The hot spot of a cursor row, scaled to its size (D7); the top left corner until one is picked. */
function hotspotOf(exp: ImageExport, zone: ImageZone, size: number): { x: number; y: number } {
  const fraction: ImagePoint = exp.hotspot ?? { x: 0, y: 0 };
  return hotspotPx(zone, fraction, size);
}

// ------------------------------------------------------------------------------------------------ the export

export interface ImageExportResult {
  readonly files: ImageExportFile[];
  readonly snippet: string | null;
  readonly notes: PlotNotes;
}

/** Makes the export's files. Throws `ImageJobError`, the plot library's errors and an AbortError. */
export async function runImageExport(host: PlotHost, job: ImageExportJob, hooks: ImageExportHooks): Promise<ImageExportResult> {
  const sheet = openSheet(host, job, hooks);
  checkJob(sheet, job);
  const exp = job.export;
  const stem = safeStem(job.stem);
  const rows = bySize(exp.rows);
  const names = exportFileNames(exp, stem, new Map(job.zones.map((z) => [z.id, z.name])));
  const files: ImageExportFile[] = [];
  let snippet: string | null = null;
  const clip = clipOf(sheet, exp);
  const report = (done: number, total: number): void => hooks.progress?.({ fraction: total === 0 ? 1 : done / total, done, total });

  if (exp.format === 'webset') {
    const made = await webSet(sheet, exp, report);
    files.push(...made);
    snippet = webSnippet();
  } else if (clip !== null && exp.format !== 'svg') {
    files.push(...(await animatedRaster(sheet, exp, rows, clip, names, hooks, job, report)));
  } else if (exp.format === 'svg') {
    files.push(...(await svgFiles(sheet, exp, rows, clip, names, report)));
  } else if (exp.format === 'ico' || exp.format === 'cur') {
    const entries: IconEntry[] = [];
    for (const [i, row] of rows.entries()) {
      const zone = zoneOf(sheet, row.zone);
      const image = await pixelsOf(sheet, sheet.source, zoneSheetOf(zone), row.size);
      entries.push({ image, encoding: rowImageFormat(exp.format, row), ...(exp.format === 'cur' ? { hotspot: hotspotOf(exp, zone, row.size) } : {}) });
      report(i + 1, rows.length);
    }
    files.push({ name: names[0], blob: bytesBlob(encodeIcon(entries, exp.format), exp.format === 'cur' ? 'image/x-win-bitmap' : 'image/x-icon') });
  } else if (exp.format === 'png') {
    for (const [i, row] of rows.entries()) {
      const image = await pixelsOf(sheet, sheet.source, zoneSheetOf(zoneOf(sheet, row.zone)), row.size);
      files.push({ name: names[i], blob: bytesBlob(encodePng(image), 'image/png') });
      report(i + 1, rows.length);
    }
  } else if (exp.format === 'webp') {
    const encoder = hooks.webp ?? (await webpEncoder(job));
    for (const [i, row] of rows.entries()) {
      const image = await pixelsOf(sheet, sheet.source, zoneSheetOf(zoneOf(sheet, row.zone)), row.size);
      files.push({ name: names[i], blob: bytesBlob(await encoder(image), 'image/webp') });
      report(i + 1, rows.length);
    }
  } else {
    throw new ImageJobError('other', `The format ${exp.format} needs a clip.`);
  }
  hooks.progress?.({ fraction: 1, done: 1, total: 1 });
  return { files, snippet, notes: sheet.notes ?? emptyNotes() };
}

async function webpEncoder(job: ImageExportJob): Promise<WebpStillEncoder> {
  try {
    return await chooseWebpEncoder(job.wasmUrl);
  } catch (error) {
    throw new ImageJobError('webp', error instanceof Error ? error.message : String(error));
  }
}

/** The web set (D11): the files a site needs and `site.webmanifest`. */
async function webSet(sheet: Sheet, exp: ImageExport, report: (done: number, total: number) => void): Promise<ImageExportFile[]> {
  const zoneIdOf = (size: number): string => {
    const id = webSetZone(exp, size);
    if (id === null) throw new ImageJobError('noRows', 'The web set takes its zone from the export\'s first row.');
    return id;
  };
  const total = WEB_ICO_SIZES.length + 4;
  let done = 0;
  const draw = async (size: number, maskable = false): Promise<Rgba> => {
    const zone = zoneOf(sheet, zoneIdOf(size));
    const image = await pixelsOf(sheet, sheet.source, maskable ? maskableZone(zone) : zoneSheetOf(zone), size);
    report(++done, total);
    return image;
  };
  const ico: IconEntry[] = [];
  for (const size of WEB_ICO_SIZES) ico.push({ image: await draw(size), encoding: size >= 256 ? 'png' : 'bmp' });
  const png = async (size: number, name: string, maskable = false): Promise<ImageExportFile> => ({ name, blob: bytesBlob(encodePng(await draw(size, maskable)), 'image/png') });
  const apple = await png(180, WEB_SET_FILES.apple);
  const i192 = await png(192, WEB_SET_FILES.icon192);
  const i512 = await png(512, WEB_SET_FILES.icon512);
  const maskable = await png(512, WEB_SET_FILES.maskable, true);
  const svgZone = zoneOf(sheet, zoneIdOf(512));
  const svg = await svgOf(sheet, sheet.source, zoneSheetOf(svgZone), false);
  return [
    { name: WEB_SET_FILES.ico, blob: bytesBlob(encodeIcon(ico, 'ico'), 'image/x-icon') },
    { name: WEB_SET_FILES.svg, blob: textBlob(svg, 'image/svg+xml') },
    apple,
    i192,
    i512,
    maskable,
    { name: WEB_SET_FILES.manifest, blob: textBlob(webManifest(exp.name), 'application/manifest+json') },
  ];
}

/** An SVG per distinct zone of the rows: still, or with the clip written into it. */
async function svgFiles(sheet: Sheet, exp: ImageExport, rows: readonly ImageExportRow[], clip: ClipFrames | null, names: readonly string[], report: (done: number, total: number) => void): Promise<ImageExportFile[]> {
  const zones = [...new Set(rows.map((row) => row.zone))];
  const files: ImageExportFile[] = [];
  for (const [i, id] of zones.entries()) {
    const zone = zoneSheetOf(zoneOf(sheet, id));
    let svg: string;
    if (clip === null) {
      svg = await svgOf(sheet, sheet.source, zone, false);
    } else {
      const still = await svgOf(sheet, sheet.source, zone, true);
      const tracks = await clip.svgTracks(zone);
      const fps = exp.fps ?? DEFAULT_FPS;
      const animated = await animateSvg(still, tracks, {
        durationS: clip.durationS,
        loops: exp.loop ?? clip.loops,
        fps,
        vertexSvgAt: (t) => svgOf(sheet, clip.vertexSourceAt(t), zone, true),
      });
      svg = animated.svg;
    }
    files.push({ name: names[i], blob: textBlob(svg, 'image/svg+xml') });
    report(i + 1, zones.length);
  }
  return files;
}

/** ANI, GIF, APNG and WebP from a clip: every frame at i / fps, from the rest pose. */
async function animatedRaster(
  sheet: Sheet,
  exp: ImageExport,
  rows: readonly ImageExportRow[],
  clip: ClipFrames,
  names: readonly string[],
  hooks: ImageExportHooks,
  job: ImageExportJob,
  report: (done: number, total: number) => void,
): Promise<ImageExportFile[]> {
  const fps = exp.fps ?? DEFAULT_FPS;
  const loops = exp.loop ?? clip.loops;
  const times = frameTimes(clip.durationS, fps, loops);
  const total = times.length * rows.length;
  let done = 0;
  if (exp.format === 'ani') {
    const frames: Uint8Array[] = [];
    for (const t of times) {
      const source = clip.sourceAt(t);
      const entries: IconEntry[] = [];
      for (const row of rows) {
        const zone = zoneOf(sheet, row.zone);
        const image = await pixelsOf(sheet, source, zoneSheetOf(zone), row.size);
        entries.push({ image, encoding: rowImageFormat('ani', row), hotspot: hotspotOf(exp, zone, row.size) });
        report(++done, total);
      }
      frames.push(encodeIcon(entries, 'cur'));
    }
    const biggest = rows[rows.length - 1].size;
    return [{ name: names[0], blob: bytesBlob(encodeAni(frames, { width: biggest, height: biggest, jiffies: jiffiesOf(fps), title: exp.name }), 'application/x-navi-animation') }];
  }
  const encoder = exp.format === 'webp' ? (hooks.webp ?? (await webpEncoder(job))) : null;
  const files: ImageExportFile[] = [];
  for (const [i, row] of rows.entries()) {
    if (times.length * row.size * row.size * 4 > MAX_FRAME_BYTES) {
      throw new ImageJobError('tooLarge', `${times.length} frames of ${row.size} by ${row.size} pixels are more than an export can hold; lower the frame rate or the size.`);
    }
    const zone = zoneSheetOf(zoneOf(sheet, row.zone));
    const frames: Rgba[] = [];
    for (const t of times) {
      frames.push(await pixelsOf(sheet, clip.sourceAt(t), zone, row.size));
      report(++done, total);
    }
    const delayMs = delayMsOf(fps);
    const loopCount = loops ? 0 : 1;
    if (exp.format === 'gif') {
      files.push({ name: names[i], blob: bytesBlob(encodeGif(frames, { delayMs, loops: loopCount, alphaThreshold: 128, matte: exp.matte ?? '#ffffff' }), 'image/gif') });
    } else if (exp.format === 'apng') {
      files.push({ name: names[i], blob: bytesBlob(encodeApng(frames, { delayMs, loops: loopCount }), 'image/apng') });
    } else {
      files.push({ name: names[i], blob: bytesBlob(await encodeAnimatedWebp(frames, encoder!, { delayMs, loops: loopCount }), 'image/webp') });
    }
  }
  return files;
}

// ------------------------------------------------------------------------------------------------ the preview

/** The most frames of a clip a preview plays: the clip is sampled evenly when it has more. */
export const MAX_PREVIEW_FRAMES = 60;

/** The rows a preview shows: the export's, or for the web set its sizes. */
export function previewRows(exp: ImageExport): ImageExportRow[] {
  if (exp.format !== 'webset') return bySize(exp.rows);
  return [...WEB_ICO_SIZES, 180, 192, 512].flatMap((size) => {
    const zone = webSetZone(exp, size);
    return zone === null ? [] : [{ size, zone }];
  });
}

/** Every row at 100 %, as PNG pictures; a clip's rows come with the frames, played at `fps`. */
export async function previewImageExport(host: PlotHost, job: ImageExportJob, hooks: ImageExportHooks): Promise<{ rows: ImagePreviewRow[]; fps: number | null }> {
  const sheet = openSheet(host, job, hooks);
  checkJob(sheet, job);
  const exp = job.export;
  const clip = clipOf(sheet, exp);
  const rows = previewRows(exp);
  const out: ImagePreviewRow[] = [];
  let times = [0];
  let fps: number | null = null;
  if (clip !== null) {
    fps = exp.fps ?? DEFAULT_FPS;
    const all = frameTimes(clip.durationS, fps, exp.loop ?? clip.loops);
    const stride = Math.max(1, Math.ceil(all.length / MAX_PREVIEW_FRAMES));
    times = all.filter((_, i) => i % stride === 0);
    fps = fps / stride;
  }
  for (const [i, row] of rows.entries()) {
    const zone = zoneSheetOf(zoneOf(sheet, row.zone));
    const frames: Blob[] = [];
    for (const t of times) {
      const source = clip === null ? sheet.source : clip.sourceAt(t);
      frames.push(bytesBlob(encodePng(await pixelsOf(sheet, source, zone, row.size)), 'image/png'));
    }
    out.push({ size: row.size, zone: row.zone, frames });
    hooks.progress?.({ fraction: (i + 1) / rows.length, done: i + 1, total: rows.length });
  }
  return { rows: out, fps };
}
