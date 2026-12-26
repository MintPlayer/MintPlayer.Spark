import { encodeBmp, encodeIcon, encodePng, flattenOnto, type IconEntry, type Rgba, type WebpStillEncoder } from '@mintplayer/image-formats';
import { encodeOnCanvas } from './canvas-encoder';
import { bySize, exportFileNames, exportProblems, hotspotPx, imagesOf, previewSizeOf, rowImageFormat, safeStem, WEB_ICO_SIZES, WEB_SET_FILES, webManifest, webSetHasSvg, webSetSource, webSnippet } from './image-export-plan';
import type { ClipInfo, ImageExportFailure, ImageExportFile, ImageExportJob, ImagePreviewRow } from './image-export-types';
import type { ImageExport, ImageExportRow, ImageSource } from './image-setup';
import { chooseWebpEncoder } from './webp-encoders';

// The files of an export of still images (docs/mercator_image_icon_export_PRD.md D3, D11, D12, docs/mercator_3d_views_PRD.md D8), wherever the
// images come from: a zone is drawn from the drawing, a camera's picture was made by the page. A drawing's worker and a project's, which has
// no drawing, both use it. Nothing here is sent to a server.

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

/** Words a failure for the page. */
export function imageFailureOf(error: unknown, signal?: AbortSignal): { cancelled: boolean; reason: ImageExportFailure; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return { cancelled: true, reason: 'other', message };
  if (error instanceof ImageJobError) return { cancelled: false, reason: error.reason, message };
  // The plot library's own.
  if (error instanceof Error && error.name === 'PlotImageTooLargeError') return { cancelled: false, reason: 'tooLarge', message };
  return { cancelled: false, reason: 'other', message };
}

export interface ImageJobHooks {
  readonly signal: AbortSignal;
  progress?(progress: { fraction: number; done: number; total: number }): void;
  /** The WebP encoder: the browser's or libwebp's unless a test gives its own. */
  readonly webp?: WebpStillEncoder;
  /** The JPEG encoder: the browser's unless a test gives its own. */
  readonly jpeg?: (image: Rgba) => Promise<Uint8Array>;
}

/** Where the images come from. */
export interface StillImages {
  of(source: ImageSource, size: { readonly width: number; readonly height: number }, maskable?: boolean): Promise<Rgba>;
  /** A zone as a line drawing. */
  svg(source: ImageSource): Promise<string>;
}

/** The pictures of the cameras, as the page sent them. */
export function cameraPictures({ pictures }: Pick<ImageExportJob, 'pictures'>): StillImages {
  return {
    of: ({ kind, id }, { width, height }, maskable = false) => {
      const picture = kind !== 'zone' ? pictures.find((one) => one.camera === id && (one.view === true) === (kind === 'view') && one.width === width && one.height === height && one.maskable === maskable) : undefined;
      return picture === undefined ? Promise.reject(new ImageJobError(kind === 'camera' ? 'missingCamera' : kind === 'view' ? 'missingView' : 'missingZone', `There is no picture of ${kind} ${id} at ${width} by ${height}.`)) : Promise.resolve(picture);
    },
    svg: () => Promise.reject(new ImageJobError('cameraStill', 'A camera has no line drawing.')),
  };
}

const SAID: Readonly<Record<Exclude<ImageExportFailure, 'tooLarge' | 'webp' | 'other'>, string>> = {
  noRows: 'The export has no rows.',
  missingZone: 'A row points at a zone that is gone.',
  missingCamera: 'A row points at a camera that is gone.',
  missingView: 'A row points at a view that is gone.',
  cameraStill: 'This export is made from image zones alone.',
  noClip: 'The export names no clip, or one the drawing lacks.',
};

/** Throws the first thing that stops the export. */
export function checkImageJob(job: ImageExportJob, clips: readonly ClipInfo[]): void {
  for (const problem of exportProblems(job.export, job, clips)) {
    const reason = problem === 'unknownClip' ? 'noClip' : problem;
    throw new ImageJobError(reason, SAID[reason]);
  }
}

export const namesOf = (job: ImageExportJob): string[] => exportFileNames(job.export, safeStem(job.stem), new Map([...job.zones, ...job.cameras, ...(job.views ?? [])].map(({ id, name }) => [id, name])));

export const bytesBlob = (bytes: Uint8Array, type: string): Blob => new Blob([bytes as BlobPart], { type });
export const textBlob = (text: string, type: string): Blob => new Blob([text], { type });

export async function webpEncoder(job: ImageExportJob): Promise<WebpStillEncoder> {
  try {
    return await chooseWebpEncoder(job.wasmUrl);
  } catch (error) {
    throw new ImageJobError('webp', error instanceof Error ? error.message : String(error));
  }
}

/** The hot spot of a cursor row, scaled to its size (D7); the top left corner until one is picked. A camera's picture is the whole of it. */
export function hotspotOf({ export: exp, zones }: Pick<ImageExportJob, 'export' | 'zones'>, { source, width }: ImageExportRow): { x: number; y: number } {
  const zone = source.kind === 'zone' ? zones.find(({ id }) => id === source.id) : undefined;
  return hotspotPx(zone ?? { width: 1, height: 1 }, exp.hotspot ?? { x: 0, y: 0 }, width);
}

export interface StillFiles {
  readonly files: ImageExportFile[];
  readonly snippet: string | null;
}

/** How each format with a file for each image is written. */
async function writerOf(job: ImageExportJob, hooks: ImageJobHooks): Promise<((image: Rgba) => Promise<Blob>) | null> {
  const { format, matte } = job.export;
  switch (format) {
    case 'png':
      return async (image) => bytesBlob(encodePng(image), 'image/png');
    case 'bmp':
      return async (image) => bytesBlob(encodeBmp(image), 'image/bmp');
    case 'jpeg': {
      const encode = hooks.jpeg ?? ((image: Rgba) => encodeOnCanvas(image, 'image/jpeg', 0.92));
      return async (image) => bytesBlob(await encode(flattenOnto(image, matte ?? '#ffffff')), 'image/jpeg');
    }
    case 'webp': {
      const encode = hooks.webp ?? (await webpEncoder(job));
      return async (image) => bytesBlob(await encode(image), 'image/webp');
    }
    default:
      return null;
  }
}

/** The export's files, one image after the other. */
export async function stillFiles(job: ImageExportJob, images: StillImages, hooks: ImageJobHooks): Promise<StillFiles> {
  const exp = job.export;
  const report = (done: number, total: number): void => hooks.progress?.({ fraction: total === 0 ? 1 : done / total, done, total });
  const draw = async (row: Pick<ImageExportRow, 'source' | 'width' | 'height'>, maskable = false): Promise<Rgba> => {
    hooks.signal.throwIfAborted();
    return images.of(row.source, row, maskable);
  };
  if (exp.format === 'webset') return { files: await webSet(exp, draw, images, report), snippet: webSnippet(webSetHasSvg(exp)) };
  const rows = bySize(exp.rows);
  const names = namesOf(job);
  if (exp.format === 'ico' || exp.format === 'cur') {
    const entries: IconEntry[] = [];
    for (const [i, row] of rows.entries()) {
      entries.push({ image: await draw(row), encoding: rowImageFormat(exp.format, row), ...(exp.format === 'cur' ? { hotspot: hotspotOf(job, row) } : {}) });
      report(i + 1, rows.length);
    }
    return { files: [{ name: names[0], blob: bytesBlob(encodeIcon(entries, exp.format), exp.format === 'cur' ? 'image/x-win-bitmap' : 'image/x-icon') }], snippet: null };
  }
  const write = await writerOf(job, hooks);
  if (write === null) throw new ImageJobError('other', `The format ${exp.format} needs a clip.`);
  const files: ImageExportFile[] = [];
  for (const [i, row] of rows.entries()) {
    files.push({ name: names[i], blob: await write(await draw(row)) });
    report(i + 1, rows.length);
  }
  return { files, snippet: null };
}

/** The web set (D11): the files a site needs and `site.webmanifest`. */
async function webSet(
  exp: ImageExport,
  draw: (row: Pick<ImageExportRow, 'source' | 'width' | 'height'>, maskable?: boolean) => Promise<Rgba>,
  images: StillImages,
  report: (done: number, total: number) => void,
): Promise<ImageExportFile[]> {
  const sourceOf = (size: number): ImageSource => {
    const source = webSetSource(exp, size);
    if (source === null) throw new ImageJobError('noRows', 'The web set is made from the export\'s first row.');
    return source;
  };
  const total = WEB_ICO_SIZES.length + 4;
  let done = 0;
  const at = async (size: number, maskable = false): Promise<Rgba> => {
    const image = await draw({ source: sourceOf(size), width: size, height: size }, maskable);
    report(++done, total);
    return image;
  };
  const png = async (size: number, name: string, maskable = false): Promise<ImageExportFile> => ({ name, blob: bytesBlob(encodePng(await at(size, maskable)), 'image/png') });
  const ico: IconEntry[] = [];
  for (const size of WEB_ICO_SIZES) ico.push({ image: await at(size), encoding: 'bmp' });
  const files = [{ name: WEB_SET_FILES.ico as string, blob: bytesBlob(encodeIcon(ico, 'ico'), 'image/x-icon') }];
  if (webSetHasSvg(exp)) files.push({ name: WEB_SET_FILES.svg, blob: textBlob(await images.svg(sourceOf(512)), 'image/svg+xml') });
  files.push(await png(180, WEB_SET_FILES.apple), await png(192, WEB_SET_FILES.icon192), await png(512, WEB_SET_FILES.icon512), await png(512, WEB_SET_FILES.maskable, true));
  return [...files, { name: WEB_SET_FILES.manifest, blob: textBlob(webManifest(exp.name), 'application/manifest+json') }];
}

/** Every image at its own size or as large as the dialog can show, as PNG pictures. */
export async function stillPreview(job: ImageExportJob, images: StillImages, hooks: ImageJobHooks): Promise<ImagePreviewRow[]> {
  const rows = imagesOf(job.export);
  const out: ImagePreviewRow[] = [];
  for (const [i, { width, height, source }] of rows.entries()) {
    hooks.signal.throwIfAborted();
    const image = await images.of(source, previewSizeOf({ width, height }));
    const shown = job.export.format === 'jpeg' ? flattenOnto(image, job.export.matte ?? '#ffffff') : image;
    out.push({ width, height, source, frames: [bytesBlob(encodePng(shown), 'image/png')] });
    hooks.progress?.({ fraction: (i + 1) / rows.length, done: i + 1, total: rows.length });
  }
  return out;
}
