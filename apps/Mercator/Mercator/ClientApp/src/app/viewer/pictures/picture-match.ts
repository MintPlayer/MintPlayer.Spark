import { multiply, type ImagePlacement, type LayerStateMode, type Matrix } from '@mintplayer/mercator-render';
import type { ImageUse } from '@mintplayer/mercator-snap';
import type { DrawingFileInfo } from '../files/file-types';
import type { PictureItem } from './picture-types';

// The pure half of showing pictures (annotation PRD D17, D26): which of the drawing's files a picture is, what it is called, where it is
// placed on the GPU and whether its layers show it. `picture-layer.ts` holds the state and the files.

/** The name of a file without the folders another program's drawing remembers (`C:\plans\a.tif`, `../a.tif`). */
export function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut < 0 ? path : path.slice(cut + 1);
}

/**
 * The file of the drawing a picture is: by the id Mercator wrote on its definition, else by its name (D17), the folders left off and
 * capitals not mattering, as a person looks for a file beside a drawing. A picture is only ever an image file, an underlay a PDF.
 */
export function fileFor(item: Pick<PictureItem, 'kind' | 'fileId' | 'fileName'>, files: readonly DrawingFileInfo[]): DrawingFileInfo | null {
  const kind = item.kind === 'image' ? 'image' : 'pdf';
  if (item.fileId !== null) {
    const byId = files.find((file) => file.id === item.fileId && file.kind === kind);
    if (byId !== undefined) return byId;
  }
  const wanted = baseName(item.fileName).toLowerCase();
  if (wanted === '') return null;
  return files.find((file) => file.kind === kind && baseName(file.name).toLowerCase() === wanted) ?? null;
}

/** What the file is called on the screen: the name the drawing has for it, else its id. */
export const displayName = (item: Pick<PictureItem, 'fileName'>): string => baseName(item.fileName);

/** The key a file is opened under, once however often it is placed: a picture by its file, a page of a PDF by file and page. */
export const sourceKey = (item: Pick<PictureItem, 'kind' | 'page'>, file: Pick<DrawingFileInfo, 'id'>): string => (item.kind === 'image' ? file.id : `${file.id}|${item.page}`);

/** What a file is known to be when a picture is placed: the pixels the source gave, or the page it gave. */
export interface PictureSize {
  /** The pixels of level 0, as the tile source numbers its tiles. */
  readonly pixelsWide: number;
  readonly pixelsHigh: number;
  /** A page's size in page units; absent for an image. */
  readonly pageWidth?: number;
  readonly pageHeight?: number;
}

/** A picture's pixels before its source says: an image has its file's, a page has a guess that is replaced when the page is opened. */
export function provisionalSize(item: PictureItem, file: DrawingFileInfo): PictureSize {
  if (item.kind === 'image') return { pixelsWide: Math.max(1, file.width || item.pixelsWide), pixelsHigh: Math.max(1, file.height || item.pixelsHigh) };
  const [w, h] = [item.pageWidth ?? 595, item.pageHeight ?? 842];
  // 2 pixels to the page unit, about 144 dots per inch.
  return { pixelsWide: Math.ceil(w * 2), pixelsHigh: Math.ceil(h * 2), pageWidth: w, pageHeight: h };
}

/** The picture as the GPU draws it (`ImagePlacement`): its matrix takes the unit square to the world. A page's takes page units, so its size comes in. */
/** `bitonal`: the file is a black and white scan, the only kind whose white the drawing can make see-through. */
export function placementOf(item: PictureItem, key: string, size: PictureSize, order: number, bitonal = false): ImagePlacement {
  const matrix: Matrix = item.kind === 'underlay' ? multiply(item.matrix, [size.pageWidth ?? 1, 0, 0, size.pageHeight ?? 1, 0, 0]) : item.matrix;
  return {
    id: item.handle,
    imageId: key,
    width: size.pixelsWide,
    height: size.pixelsHigh,
    matrix,
    clip: item.clip,
    brightness: item.brightness,
    contrast: item.contrast,
    fade: item.fade,
    seeThrough: item.seeThrough === true && bitonal,
    monochrome: item.monochrome,
    adaptToBackground: item.adaptToBackground,
    order,
  };
}

/** Whether a point is inside a clip polygon (flat world x, y pairs); no clip holds everything. */
export function insideClip(clip: readonly number[] | null, at: readonly [number, number]): boolean {
  if (clip === null || clip.length < 6) return true;
  let inside = false;
  for (let i = 0, j = clip.length - 2; i < clip.length; j = i, i += 2) {
    const [xi, yi, xj, yj] = [clip[i], clip[i + 1], clip[j], clip[j + 1]];
    if (yi > at[1] !== yj > at[1] && at[0] < ((xj - xi) * (at[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The order of the shapes across cells: a cell's pictures by the cell, then the edit layer's (drawn last, as it is over the cells). */
export function orderOf(scope: string, order: number): number {
  const n = Number.parseInt(scope.slice(1), 10);
  return scope.startsWith('e') || !Number.isFinite(n) ? 1e12 + order : n * 1e6 + order;
}

/** Whether the layers hide a picture: its own and its INSERT's layer must both be shown (hidden is the only state that hides). */
export function hiddenByLayers(item: Pick<PictureItem, 'layer' | 'top'>, mode: (layer: number) => LayerStateMode | undefined): boolean {
  return (item.layer >= 0 && mode(item.layer) === 'hidden') || (item.top >= 0 && mode(item.top) === 'hidden');
}

/** What the image manager lists: the drawing's pictures with how often each is used, and how often each PDF is (so far as the cells were seen). */
export function usesOf(items: readonly PictureItem[], files: readonly DrawingFileInfo[]): { images: ImageUse[]; pdfUses: Record<string, number> } {
  const images = new Map<string, ImageUse>();
  const pdfUses: Record<string, number> = {};
  for (const item of items) {
    const file = fileFor(item, files);
    if (item.kind === 'underlay') {
      if (file !== null) pdfUses[file.id] = (pdfUses[file.id] ?? 0) + 1;
      continue;
    }
    const key = file?.id ?? `name:${baseName(item.fileName).toLowerCase()}`;
    const known = images.get(key);
    if (known !== undefined) {
      images.set(key, { ...known, uses: known.uses + 1 });
      continue;
    }
    images.set(key, {
      name: baseName(item.fileName),
      fileName: item.fileName,
      fileId: file?.id ?? item.fileId,
      pixelsWide: file?.width ?? item.pixelsWide,
      pixelsHigh: file?.height ?? item.pixelsHigh,
      uses: 1,
    });
  }
  return { images: [...images.values()], pdfUses };
}
