import {
  encodePng,
  geoTiffTagsOf,
  ImageHeaderError,
  parseWorldFile,
  pngToBlob,
  rawPictureOf,
  readImageHeader,
  worldFileNames,
  type GeoTiffTags,
  type ImageHeader,
  type WorldFile,
} from '@mintplayer/mercator-underlay';
import type { GeoTIFFImage } from 'geotiff';
import { LOCAL_CUT_PIXELS } from './file-types';

// What the page does with a picture before it is added to a drawing (annotation PRD D17, D25): it reads the header (the size is shown
// before anything is sent), reads the world file or the GeoTIFF tags that came with it, and turns what holds raw pixels (a BMP, an
// uncompressed TIFF) into a PNG without loss. Everything compressed already is sent byte for byte.
//
// PAGE ONLY. `geotiff` is imported here, on use, and a worker must never import this file: the production build's chunk optimizer
// removes geotiff's shared chunks from the page and takes the worker's along (the note of `loadBd72Grid` in libs/mercator/core).

/** The most pixels the server takes (`MercatorQuotas.MaxFilePixels`, 1,000 megapixels). */
export const MAX_PICTURE_PIXELS = 1_000_000_000;

/** What the user should know before a picture goes in. Each is a translation key suffix (`app.imagePrepare_<name>`). */
export type ImageWarning = 'animated' | 'morePages' | 'tooManyPixels' | 'worldFileUnreadable' | 'cannotConvert';

export interface InspectedImage {
  readonly file: File;
  readonly header: ImageHeader;
  readonly pixels: number;
  /** Megapixels, one decimal. */
  readonly megapixels: number;
  /** The file's bytes as chosen. */
  readonly bytes: number;
  /** BMP or uncompressed TIFF: it will be written as PNG without loss, which takes less (an aerial photo 18 to 20 % of its raw size). */
  readonly willConvert: boolean;
  /** The name it is stored under (`.png` when converted). */
  readonly storedName: string;
  /** What the browser cuts into tiles itself (up to about 10 megapixels) or the server does (more). */
  readonly cutBy: 'browser' | 'server';
  readonly worldFile: { readonly name: string; readonly text: string; readonly parsed: WorldFile } | null;
  readonly geoTiff: GeoTiffTags | null;
  readonly warnings: readonly ImageWarning[];
  /** Whether the server will take it at all. */
  readonly acceptable: boolean;
}

export type InspectResult = { readonly ok: true; readonly image: InspectedImage } | { readonly ok: false; readonly reason: 'notPicture' | 'unreadable'; readonly detail: string };

const lower = (name: string): string => name.toLowerCase();

/** The world file among `companions` that belongs to the picture named `imageName`, by its name (`plan.tif` and `plan.tfw`). */
export function findWorldFile(imageName: string, companions: readonly File[]): File | null {
  for (const wanted of worldFileNames(imageName)) {
    const found = companions.find((c) => lower(c.name) === lower(wanted));
    if (found) return found;
  }
  return null;
}

/** Whether a name looks like a world file: `.tfw`, `.jgw`, `.pgw`, `.wld` and the others `worldFileNames` knows. */
export const isWorldFileName = (name: string): boolean => /\.(tfw|tifw|jgw|jpgw|jpegw|pgw|pngw|gfw|gifw|bpw|bmpw|wpw|webpw|wld)$/i.test(name);

/** The name a converted picture is stored under. */
export function pngName(name: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.png`;
}

type GeoTag = 'ModelPixelScale' | 'ModelTiepoint' | 'ModelTransformation';

/**
 * The tags of a GeoTIFF's first image, read the way geotiff 3 keeps them: a tag with many numbers is deferred, so it is loaded with
 * `loadValue` (`geoTiffTagsOf` of the underlay library reads plain properties, which geotiff 3 no longer has).
 */
async function tagsOfImage(image: GeoTIFFImage): Promise<GeoTiffTags> {
  const directory = image.getFileDirectory();
  const load = async (name: GeoTag): Promise<unknown> => (directory.hasTag(name) ? await directory.loadValue(name) : null);
  const record: Record<string, unknown> = {
    ModelPixelScale: await load('ModelPixelScale'),
    ModelTiepoint: await load('ModelTiepoint'),
    ModelTransformation: await load('ModelTransformation'),
  };
  return geoTiffTagsOf({
    getWidth: () => image.getWidth(),
    getHeight: () => image.getHeight(),
    getFileDirectory: () => record,
    getGeoKeys: () => image.getGeoKeys() as Record<string, unknown> | null,
  });
}

/** The tags of a GeoTIFF's first image; null for a TIFF that has none, or for another kind of file. */
export async function readGeoTiffTags(file: Blob): Promise<GeoTiffTags | null> {
  try {
    const { fromBlob } = await import('geotiff');
    const tiff = await fromBlob(file);
    const image = await tiff.getImage(0);
    const tags = await tagsOfImage(image);
    return tags.modelTransformation != null || (tags.modelPixelScale != null && tags.modelTiepoint != null) ? tags : null;
  } catch {
    return null;
  }
}

/**
 * Reads what the user chose: the header of the picture (never its pixels), a world file beside it, the tags of a GeoTIFF. `files` are the
 * picture and, when the user chose them in the same go, its world file. No byte is sent and nothing is converted yet.
 */
export async function inspectImage(file: File, companions: readonly File[] = []): Promise<InspectResult> {
  let header: ImageHeader;
  try {
    header = await readImageHeader(file);
  } catch (error) {
    if (error instanceof ImageHeaderError) return { ok: false, reason: 'notPicture', detail: error.message };
    return { ok: false, reason: 'unreadable', detail: error instanceof Error ? error.message : String(error) };
  }
  const warnings: ImageWarning[] = [];
  const pixels = header.width * header.height;
  if (header.animated) warnings.push('animated');
  if (header.pages > 1) warnings.push('morePages');
  if (pixels > MAX_PICTURE_PIXELS) warnings.push('tooManyPixels');

  // Raw pixels become a PNG without loss (D25); the check reads headers only. What it cannot write stays as it is.
  let willConvert = false;
  if (header.compression === 'none' && (header.format === 'bmp' || header.format === 'tiff')) {
    willConvert = (await rawPictureOf(file)).ok;
    if (!willConvert) warnings.push('cannotConvert');
  }

  let worldFile: InspectedImage['worldFile'] = null;
  const found = findWorldFile(file.name, companions);
  if (found) {
    const text = await found.text();
    const parsed = parseWorldFile(text);
    if (parsed) worldFile = { name: found.name, text, parsed };
    else warnings.push('worldFileUnreadable');
  }
  const geoTiff = header.format === 'tiff' && header.geoTagged ? await readGeoTiffTags(file) : null;

  return {
    ok: true,
    image: {
      file,
      header,
      pixels,
      megapixels: Math.round(pixels / 100_000) / 10,
      bytes: file.size,
      willConvert,
      storedName: willConvert ? pngName(file.name) : file.name,
      cutBy: pixels <= LOCAL_CUT_PIXELS ? 'browser' : 'server',
      worldFile,
      geoTiff,
      warnings,
      acceptable: pixels > 0 && pixels <= MAX_PICTURE_PIXELS && !header.animated,
    },
  };
}

/** What is sent for an inspected picture: the file as it is, or its lossless PNG. */
export async function pictureToUpload(image: InspectedImage): Promise<{ blob: Blob; name: string }> {
  if (!image.willConvert) return { blob: image.file, name: image.file.name };
  const raw = await rawPictureOf(image.file);
  if (!raw.ok) return { blob: image.file, name: image.file.name };
  return { blob: await pngToBlob(encodePng(raw.picture)), name: image.storedName };
}

/** The account's storage after adding `bytes` to what is used. */
export function storageAfter(used: number, max: number, bytes: number): { after: number; max: number; fraction: number; over: boolean } {
  const after = used + Math.max(0, bytes);
  return { after, max, fraction: max > 0 ? Math.min(1, after / max) : 1, over: after > max };
}

/** Bytes as the user reads them: "340 KB", "12.4 MB". */
export function megabytesText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * The pixels of a picture the browser cannot decode itself (a compressed TIFF) as a bitmap, through geotiff.js; at most 10 megapixels
 * (above that the server's tiles are used). PAGE ONLY: the bitmap is then handed to the worker, which cuts it (`createBitmapPicture`).
 */
export async function decodeTiffToBitmap(file: Blob): Promise<ImageBitmap> {
  const { fromBlob } = await import('geotiff');
  const tiff = await fromBlob(file);
  const image = await tiff.getImage(0);
  const width = image.getWidth();
  const height = image.getHeight();
  if (width * height > LOCAL_CUT_PIXELS) throw new Error('This picture is too large to decode in the browser.');
  const rgb = (await image.readRGB({ width, height, interleave: true })) as ArrayLike<number> & { BYTES_PER_ELEMENT: number };
  // 8 bits a sample is what a plan scan is; geotiff.js scales other depths for readRGB's colour spaces.
  const rgba = new Uint8ClampedArray(width * height * 4);
  const scale = rgb.BYTES_PER_ELEMENT === 2 ? 1 / 257 : 1;
  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    rgba[j] = rgb[i * 3] * scale;
    rgba[j + 1] = rgb[i * 3 + 1] * scale;
    rgba[j + 2] = rgb[i * 3 + 2] * scale;
    rgba[j + 3] = 255;
  }
  return await createImageBitmap(new ImageData(rgba, width, height));
}
