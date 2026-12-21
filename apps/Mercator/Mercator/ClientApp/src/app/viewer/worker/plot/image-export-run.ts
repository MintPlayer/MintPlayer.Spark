import { encodeAni, encodeAnimatedWebp, encodeApng, encodeGif, encodeIcon, encodePng, type IconEntry, type Rgba } from '@mintplayer/image-formats';
import { emptyNotes, plotSvg, plotZonePixels, type PlotNotes, type PlotOptions, type PlotPngOptions, type PlotSource, type ZoneSheet } from '@mintplayer/mercator-plot';
import type { FontSet } from '@mintplayer/mercator-text';
import { workerFonts } from '../../fonts/drawing-fonts';
import { animateSvg } from '../../images/svg-animation';
import { clipFramesOf, clipsOf, type ClipFrames } from '../../images/clip-frames';
import { bySize, DEFAULT_FPS, delayMsOf, frameTimes, jiffiesOf, maskableZone, needsClip, previewSizeOf, rowImageFormat, safeStem, svgSources, zoneSheetOf } from '../../images/image-export-plan';
import type { ImageExportFile, ImageExportJob, ImagePreviewRow } from '../../images/image-export-types';
import { bytesBlob, cameraPictures, checkImageJob, hotspotOf, ImageJobError, namesOf, stillFiles, stillPreview, textBlob, webpEncoder, type ImageJobHooks, type StillImages } from '../../images/image-files';
import type { ImageExport, ImageExportRow, ImageSource, ImageZone } from '../../images/image-setup';
import type { ImageJobs } from './image-export-worker';
import { mergeNotes } from './plot-run';
import { plotFiles, type PlotFiles } from './plot-files';
import { openForPlot, type OpenedPlot, type PlotHost } from './plot-source';

// The image export's work in the drawing's worker (docs/mercator_image_icon_export_PRD.md D3, D5, D6, D7, D11, D12, D18): each row's zone drawn
// at its own size on a transparent page with a floor of one pixel for a line, then the writers of `@mintplayer/image-formats`. A clip is drawn
// frame by frame at i / fps, every frame from the rest pose. Nothing here is sent to a server.

export interface ImageExportHooks extends ImageJobHooks {
  readonly files?: PlotFiles;
  readonly fonts?: FontSet;
  /** Makes the canvas a picture is drawn on: the worker's own `OffscreenCanvas` unless a test gives another. */
  readonly createCanvas?: PlotPngOptions['createCanvas'];
}

/** The most memory the frames of one animated image may take: a clip of a minute at 60 fps in 1024 pixels would not fit. */
export const MAX_FRAME_BYTES = 400 * 1024 * 1024;
/** The least width of a line on the page, in pixels (D6). */
export const MIN_LINE_PX = 1;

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

function zoneOf(sheet: Sheet, { id }: ImageSource): ImageZone {
  const zone = sheet.zones.get(id);
  if (zone === undefined) throw new ImageJobError('missingZone', `A row points at a zone that is not in the drawing (${id}).`);
  return zone;
}

/** One zone at its size in pixels, transparent, lines at least a pixel wide (D5, D6). */
async function pixelsOf(sheet: Sheet, source: PlotSource, zone: ZoneSheet, { width, height }: { readonly width: number; readonly height: number }): Promise<Rgba> {
  sheet.options.signal?.throwIfAborted();
  const result = await plotZonePixels(source, zone, { width, height }, { ...sheet.options, minLinePx: MIN_LINE_PX, createCanvas: sheet.createCanvas });
  sheet.notes = sheet.notes === null ? result.notes : mergeNotes(sheet.notes, result.notes);
  return result.output;
}

async function svgOf(sheet: Sheet, source: PlotSource, zone: ZoneSheet, entityGroups: boolean): Promise<string> {
  const result = await plotSvg(source, { kind: 'zone', zone }, { ...sheet.options, background: 'transparent', entityGroups });
  sheet.notes = sheet.notes === null ? result.notes : mergeNotes(sheet.notes, result.notes);
  return result.output.join('');
}

/** The still images of a drawing: its zones drawn here, its cameras' pictures as the page sent them. */
function imagesIn(sheet: Sheet, job: ImageExportJob): StillImages {
  const cameras = cameraPictures(job);
  return {
    of: (source, size, maskable) => {
      if (source.kind === 'camera') return cameras.of(source, size, maskable);
      const zone = zoneOf(sheet, source);
      return pixelsOf(sheet, sheet.source, maskable ? maskableZone(zone) : zoneSheetOf(zone), size);
    },
    svg: (source) => svgOf(sheet, sheet.source, zoneSheetOf(zoneOf(sheet, source)), false),
  };
}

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

// ------------------------------------------------------------------------------------------------ the export

export interface ImageExportResult {
  readonly files: ImageExportFile[];
  readonly snippet: string | null;
  readonly notes: PlotNotes;
}

/** Makes the export's files. Throws `ImageJobError`, the plot library's errors and an AbortError. */
export async function runImageExport(host: PlotHost, job: ImageExportJob, hooks: ImageExportHooks): Promise<ImageExportResult> {
  const sheet = openSheet(host, job, hooks);
  checkImageJob(job, clipsOf(sheet.opened.document));
  const exp = job.export;
  const rows = bySize(exp.rows);
  const clip = clipOf(sheet, exp);
  const report = (done: number, total: number): void => hooks.progress?.({ fraction: total === 0 ? 1 : done / total, done, total });
  let files: ImageExportFile[];
  let snippet: string | null = null;
  if (exp.format === 'svg') files = await svgFiles(sheet, exp, clip, namesOf(job), report);
  else if (clip !== null) files = await animatedRaster(sheet, exp, rows, clip, namesOf(job), hooks, job, report);
  else ({ files, snippet } = await stillFiles(job, imagesIn(sheet, job), hooks));
  hooks.progress?.({ fraction: 1, done: 1, total: 1 });
  return { files, snippet, notes: sheet.notes ?? emptyNotes() };
}

/** An SVG per distinct zone of the rows: still, or with the clip written into it. */
async function svgFiles(sheet: Sheet, exp: ImageExport, clip: ClipFrames | null, names: readonly string[], report: (done: number, total: number) => void): Promise<ImageExportFile[]> {
  const zones = svgSources(exp);
  const files: ImageExportFile[] = [];
  for (const [i, source] of zones.entries()) {
    const zone = zoneSheetOf(zoneOf(sheet, source));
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
        const image = await pixelsOf(sheet, source, zoneSheetOf(zoneOf(sheet, row.source)), row);
        entries.push({ image, encoding: rowImageFormat('ani', row), hotspot: hotspotOf(job, row) });
        report(++done, total);
      }
      frames.push(encodeIcon(entries, 'cur'));
    }
    const biggest = rows[rows.length - 1].width;
    return [{ name: names[0], blob: bytesBlob(encodeAni(frames, { width: biggest, height: biggest, jiffies: jiffiesOf(fps), title: exp.name }), 'application/x-navi-animation') }];
  }
  const encoder = exp.format === 'webp' ? (hooks.webp ?? (await webpEncoder(job))) : null;
  const files: ImageExportFile[] = [];
  for (const [i, row] of rows.entries()) {
    if (times.length * row.width * row.height * 4 > MAX_FRAME_BYTES) {
      throw new ImageJobError('tooLarge', `${times.length} frames of ${row.width} by ${row.height} pixels are more than an export can hold; lower the frame rate or the size.`);
    }
    const zone = zoneSheetOf(zoneOf(sheet, row.source));
    const frames: Rgba[] = [];
    for (const t of times) {
      frames.push(await pixelsOf(sheet, clip.sourceAt(t), zone, row));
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

/** Every image as PNG pictures; a clip's come with the frames, played at `fps`. */
export async function previewImageExport(host: PlotHost, job: ImageExportJob, hooks: ImageExportHooks): Promise<{ rows: ImagePreviewRow[]; fps: number | null }> {
  const sheet = openSheet(host, job, hooks);
  checkImageJob(job, clipsOf(sheet.opened.document));
  const exp = job.export;
  const clip = clipOf(sheet, exp);
  if (clip === null) return { rows: await stillPreview(job, imagesIn(sheet, job), hooks), fps: null };
  const fps = exp.fps ?? DEFAULT_FPS;
  const all = frameTimes(clip.durationS, fps, exp.loop ?? clip.loops);
  const stride = Math.max(1, Math.ceil(all.length / MAX_PREVIEW_FRAMES));
  const times = all.filter((_, i) => i % stride === 0);
  const rows = bySize(exp.rows);
  const out: ImagePreviewRow[] = [];
  for (const [i, row] of rows.entries()) {
    const zone = zoneSheetOf(zoneOf(sheet, row.source));
    const frames: Blob[] = [];
    for (const t of times) frames.push(bytesBlob(encodePng(await pixelsOf(sheet, clip.sourceAt(t), zone, previewSizeOf(row))), 'image/png'));
    out.push({ width: row.width, height: row.height, source: row.source, frames });
    hooks.progress?.({ fraction: (i + 1) / rows.length, done: i + 1, total: rows.length });
  }
  return { rows: out, fps: fps / stride };
}

/** The image export of an open drawing. */
export const jobsOfDrawing = (host: PlotHost): ImageJobs => ({
  clips: () => clipsOf(openForPlot(host).document),
  preview: (job, hooks) => previewImageExport(host, job, hooks),
  run: (job, hooks) => runImageExport(host, job, hooks),
});
