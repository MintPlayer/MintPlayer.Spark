import { describe, expect, it } from 'vitest';
import type { DrawingFileInfo } from '../files/file-types';
import { baseName, displayName, fileFor, hiddenByLayers, insideClip, orderOf, placementOf, provisionalSize, sourceKey, usesOf } from './picture-match';
import type { PictureItem } from './picture-types';

// Which file a picture is, and where it is placed (annotation PRD D17, D26). The files are invented.

const file = (id: string, name: string, kind: 'image' | 'pdf' = 'image', width = 400, height = 200): DrawingFileInfo => ({
  id,
  name,
  kind,
  contentType: kind === 'pdf' ? 'application/pdf' : 'image/png',
  bytes: 10,
  sha256: id,
  width,
  height,
  createdAt: '2026-12-14T00:00:00Z',
  download: `/files/${id}`,
  source: null,
});

const item = (over: Partial<PictureItem> = {}): PictureItem => ({
  handle: 'A1',
  cell: 0,
  kind: 'image',
  order: 0,
  layer: 1,
  top: 1,
  matrix: [200, 0, 0, 100, 10, 20],
  clip: null,
  brightness: 50,
  contrast: 50,
  fade: 0,
  fileName: 'photo.png',
  fileId: null,
  page: 1,
  pixelsWide: 400,
  pixelsHigh: 200,
  pageWidth: null,
  pageHeight: null,
  layersOff: [],
  ...over,
});

describe('which file a picture is', () => {
  const files = [file('f1', 'Photo.PNG'), file('f2', 'plan.pdf', 'pdf'), file('f3', 'other.png')];

  it('is found by the id Mercator wrote, whatever the name says', () => {
    expect(fileFor(item({ fileId: 'f3', fileName: 'photo.png' }), files)?.id).toBe('f3');
  });

  it('is found by its name when it has no id: folders and capitals do not matter', () => {
    expect(fileFor(item({ fileName: 'C:\\old\\plans\\photo.png' }), files)?.id).toBe('f1');
    expect(fileFor(item({ fileName: '../photo.PNG' }), files)?.id).toBe('f1');
    expect(baseName('a/b\\c.tif')).toBe('c.tif');
    expect(displayName(item({ fileName: 'D:\\x\\y.tif' }))).toBe('y.tif');
  });

  it('is missing when the drawing has no such file: the usual case of a drawing imported from a DWG', () => {
    expect(fileFor(item({ fileName: 'nowhere.tif' }), files)).toBeNull();
    expect(fileFor(item({ fileName: '' }), files)).toBeNull();
    // An id of a file that was deleted falls back to the name.
    expect(fileFor(item({ fileId: 'gone', fileName: 'other.png' }), files)?.id).toBe('f3');
  });

  it('is an image file for an image and a PDF for an underlay', () => {
    expect(fileFor(item({ kind: 'underlay', fileName: 'photo.png' }), files)).toBeNull();
    expect(fileFor(item({ kind: 'underlay', fileName: 'plan.pdf' }), files)?.id).toBe('f2');
    expect(fileFor(item({ kind: 'image', fileName: 'plan.pdf' }), files)).toBeNull();
  });

  it('is opened once however often it is placed: the key is the file, and for a PDF the page', () => {
    expect(sourceKey(item(), files[0])).toBe('f1');
    expect(sourceKey(item({ kind: 'underlay', page: 3 }), files[1])).toBe('f2|3');
  });
});

describe('where it is placed', () => {
  it('an image keeps its matrix and the pixels of its file until the source says otherwise', () => {
    const i = item({ clip: [0, 0, 1, 0, 1, 1], fade: 30 });
    const size = provisionalSize(i, file('f1', 'photo.png', 'image', 800, 600));
    const placement = placementOf(i, 'f1', size, 5);
    expect(placement).toMatchObject({ id: 'A1', imageId: 'f1', width: 800, height: 600, matrix: [200, 0, 0, 100, 10, 20], clip: [0, 0, 1, 0, 1, 1], fade: 30, order: 5 });
  });

  it('a page takes its size in page units into the matrix, so that the unit square is the page', () => {
    const i = item({ kind: 'underlay', matrix: [0.5, 0, 0, 0.5, 100, 200], pageWidth: 842, pageHeight: 595 });
    const size = provisionalSize(i, file('f2', 'plan.pdf', 'pdf', 0, 0));
    expect(size).toMatchObject({ pixelsWide: 1684, pixelsHigh: 1190, pageWidth: 842, pageHeight: 595 });
    const placement = placementOf(i, 'f2|1', size, 0);
    expect(placement.matrix[0]).toBeCloseTo(421, 9);
    expect(placement.matrix[3]).toBeCloseTo(297.5, 9);
    expect(placement.matrix.slice(4)).toEqual([100, 200]);
    // The page the source opened is the truth.
    const opened = placementOf(i, 'f2|1', { pixelsWide: 3000, pixelsHigh: 2000, pageWidth: 600, pageHeight: 400 }, 0);
    expect(opened).toMatchObject({ width: 3000, height: 2000 });
    expect(opened.matrix[0]).toBeCloseTo(300, 9);
  });

  it('draws in the order of the shapes: the cells in turn, then the edit layer over them', () => {
    expect(orderOf('c2', 5)).toBeLessThan(orderOf('c3', 0));
    expect(orderOf('c3', 999)).toBeLessThan(orderOf('eABC', 0));
  });

  it('is hidden by its own layer or its INSERT\'s, and by no other state', () => {
    const modes: Record<number, 'edit' | 'snap' | 'frozen' | 'hidden'> = { 1: 'edit', 2: 'hidden', 3: 'frozen' };
    const mode = (layer: number) => modes[layer];
    expect(hiddenByLayers({ layer: 1, top: 1 }, mode)).toBe(false);
    expect(hiddenByLayers({ layer: 2, top: 1 }, mode)).toBe(true);
    expect(hiddenByLayers({ layer: 1, top: 2 }, mode)).toBe(true);
    expect(hiddenByLayers({ layer: 3, top: -1 }, mode)).toBe(false);
  });
});

describe('what the image manager lists', () => {
  it('counts each picture and each PDF by its file, and a picture with no file by its name', () => {
    const files = [file('f1', 'photo.png'), file('f2', 'plan.pdf', 'pdf')];
    const items = [item({ handle: 'A' }), item({ handle: 'B', fileId: 'f1' }), item({ handle: 'C', fileName: 'lost.tif', pixelsWide: 10, pixelsHigh: 20 }), item({ handle: 'D', kind: 'underlay', fileName: 'plan.pdf' })];
    const { images, pdfUses } = usesOf(items, files);
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ fileId: 'f1', uses: 2, pixelsWide: 400 });
    expect(images[1]).toMatchObject({ fileId: null, name: 'lost.tif', uses: 1, pixelsWide: 10 });
    expect(pdfUses).toEqual({ f2: 1 });
  });
});

describe('what a clip holds', () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10];
  it('a point inside the polygon is held, one outside is not, and no clip holds everything', () => {
    expect(insideClip(square, [5, 5])).toBe(true);
    expect(insideClip(square, [15, 5])).toBe(false);
    expect(insideClip(square, [5, -1])).toBe(false);
    expect(insideClip(null, [1e9, 1e9])).toBe(true);
  });
});

describe('a see-through white', () => {
  const base = { handle: 'A', cell: 0, kind: 'image', order: 0, layer: 0, top: -1, matrix: [1, 0, 0, 1, 0, 0], clip: null, brightness: 50, contrast: 50, fade: 0, fileName: 'a.png', fileId: 'f', page: 1, pixelsWide: 1, pixelsHigh: 1, pageWidth: null, pageHeight: null, layersOff: [], seeThrough: true } as unknown as PictureItem;
  it('is for a black and white scan only: a colour picture with the flag keeps its own alpha', () => {
    expect(placementOf(base, 'k', { pixelsWide: 1, pixelsHigh: 1 }, 0, true).seeThrough).toBe(true);
    expect(placementOf(base, 'k', { pixelsWide: 1, pixelsHigh: 1 }, 0, false).seeThrough).toBe(false);
    expect(placementOf(base, 'k', { pixelsWide: 1, pixelsHigh: 1 }, 0).seeThrough).toBe(false);
  });
});
