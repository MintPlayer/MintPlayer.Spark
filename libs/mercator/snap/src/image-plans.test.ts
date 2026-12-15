import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromRecords, ImageDisplayFlags, PdfUnderlay, RasterImage, readDxf, toRecords, UnderlayDisplayFlags, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { isRefusal, keyOf } from './document-edit';
import {
  changeImagePlan,
  fileOf,
  imageFramePlan,
  imageFrameShown,
  imageList,
  imagesToBackPlan,
  matrixOfImage,
  placeByGeoTiff,
  placeByInsertion,
  placeByPoints,
  placeByTwoPoints,
  placeByWidth,
  placeByWorldFile,
  placeImagePlan,
  type UploadedFile,
} from './image-plans';
import { changeUnderlayPlan, layersOffOf, pageSizeOf, placeUnderlayPlan, underlayPlaceOf, type UploadedPdf } from './underlay-plans';
import { underlaySnaps, type PageLines } from './underlay-snaps';
import { frameOf } from './frames';

// Images and PDF underlays (annotation PRD D17, D26, D27), planned on a document made from the library's template; the files are invented.

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;
const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));

function stored(before: CadDocument, command: Command): CadDocument {
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

const must = (result: Command | { refused: string }): Command => {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return result;
};

const FILE: UploadedFile = { id: 'file-0001', name: 'invented-photo.png', pixelsWide: 400, pixelsHigh: 200 };
const PDF: UploadedPdf = { id: 'file-0002', name: 'invented-plan.pdf', page: 1, pageWidth: 842, pageHeight: 595 };

const imagesIn = (document: CadDocument): RasterImage[] => document.modelSpace()!.entities.filter((e): e is RasterImage => e instanceof RasterImage);
const underlaysIn = (document: CadDocument): PdfUnderlay[] => document.modelSpace()!.entities.filter((e): e is PdfUnderlay => e instanceof PdfUnderlay);

function withImage(place = placeByInsertion([100, 200], 0.5)!): { document: CadDocument; handle: string } {
  const document = fresh();
  const made = stored(document, must(placeImagePlan(copy(document), FILE, place)));
  return { document: made, handle: keyOf(imagesIn(made)[0]) };
}

describe('how an image is placed (D17)', () => {
  it('by a world file: the matrix of its six numbers, a pixel\'s centre at its origin', () => {
    const place = placeByWorldFile('0.5\n0\n0\n-0.5\n1000.25\n2000.25\n', 200)!;
    // The lower left corner of the picture: the centre of the pixel (0, 199) is (1000.25, 1900.75), half a pixel from it each way.
    
    expect(place.matrix[4]).toBeCloseTo(1000, 9);
    expect(place.matrix[5]).toBeCloseTo(1900.5, 9);
    expect(placeByWorldFile('1\n2\n', 10)).toBeNull();
  });

  it('by GeoTIFF tags, or null when they place nothing', () => {
    const place = placeByGeoTiff({ width: 400, height: 200, modelPixelScale: [0.5, 0.5, 0], modelTiepoint: [0, 0, 0, 1000, 2000, 0] })!;
    expect(place.matrix[0]).toBeCloseTo(0.5, 12);
    expect(place.matrix[3]).toBeCloseTo(0.5, 12);
    expect(placeByGeoTiff({ width: 400, height: 200 })).toBeNull();
  });

  it('by an insertion point, a pixel size or a width, and a turn', () => {
    expect(placeByInsertion([1, 2], 0.5)?.matrix).toEqual([0.5, 0, -0, 0.5, 1, 2]);
    const turned = placeByWidth([0, 0], 400, 200, Math.PI / 2)!;
    expect(turned.matrix[0]).toBeCloseTo(0, 9);
    expect(turned.matrix[1]).toBeCloseTo(0.5, 9);
    expect(placeByInsertion([0, 0], 0)).toBeNull();
    expect(placeByWidth([0, 0], 0, 5)).toBeNull();
  });

  it('by two points a scale and a turn; by more points the residuals, and a refusal for points on a line', () => {
    const two = placeByTwoPoints([[0, 0], [100, 0]], [[10, 10], [10, 60]]);
    if ('ok' in two) throw new Error(two.reason);
    expect(two.matrix[0]).toBeCloseTo(0, 9);
    expect(two.matrix[1]).toBeCloseTo(0.5, 9);
    const points = [
      { name: 'A', source: [0, 0], world: [0, 0] },
      { name: 'B', source: [100, 0], world: [50, 0.2] },
      { name: 'C', source: [100, 100], world: [50, 50] },
      { name: 'D', source: [0, 100], world: [0, 50] },
    ] as const;
    const fit = placeByPoints(points as never);
    if ('ok' in fit) throw new Error(fit.reason);
    expect(fit.fit.residuals.map((r) => r.name)).toEqual(['A', 'B', 'C', 'D']);
    expect(fit.fit.sigma0).not.toBeNull();
    // A similarity fits points on a line; an affine fit cannot.
    expect(placeByPoints([{ source: [0, 0], world: [0, 0] }, { source: [1, 1], world: [1, 1] }, { source: [2, 2], world: [2, 2] }], 'affine')).toEqual({ ok: false, reason: 'collinear-points' });
  });
});

describe('placing a PDF page with layers off (D26)', () => {
  it('stores the layers the form switched off with the underlay', () => {
    const document = fresh();
    const made = stored(document, must(placeUnderlayPlan(copy(document), { ...PDF, layersOff: ['Water', 'Gas'] }, { kind: 'scale', denominator: 500, at: [0, 0] })));
    expect(layersOffOf(underlaysIn(made)[0])).toEqual(['Water', 'Gas']);
  });
});

describe('placing an image (D17)', () => {
  it('stores the image with its definition, the path other programs expect and the server\'s file id in Mercator\'s own data', () => {
    const { document } = withImage();
    const [image] = imagesIn(document);
    expect(image.definition?.fileName).toBe('invented-photo.png');
    expect([image.size.x, image.size.y]).toEqual([400, 200]);
    expect(matrixOfImage(image)).toEqual([0.5, 0, -0, 0.5, 100, 200]);
    expect(fileOf(image.definition!)).toEqual({ id: 'file-0001', name: 'invented-photo.png' });
    expect(frameOf(image)?.corners).toEqual([[100, 200], [300, 200], [300, 300], [100, 300]]);
  });

  it('refuses a file with no pixels', () => {
    expect(placeImagePlan(fresh(), { ...FILE, pixelsWide: 0 }, placeByInsertion([0, 0], 1)!)).toEqual({ refused: 'size' });
  });

  it('moves, turns and scales about a point', () => {
    const { document, handle } = withImage();
    const apply = (change: Parameters<typeof changeImagePlan>[2]): RasterImage => imagesIn(stored(document, must(changeImagePlan(copy(document), handle, change))))[0];
    expect(apply({ kind: 'move', by: [10, -5] }).insertPoint.x).toBe(110);
    const turned = apply({ kind: 'rotate', about: [100, 200], angle: Math.PI / 2 });
    expect(turned.uVector.y).toBeCloseTo(0.5, 12);
    expect(turned.insertPoint.x).toBeCloseTo(100, 12);
    const scaled = apply({ kind: 'scale', about: [0, 0], factor: 2 });
    expect([scaled.uVector.x, scaled.insertPoint.x, scaled.insertPoint.y]).toEqual([1, 200, 400]);
    expect(changeImagePlan(copy(document), handle, { kind: 'scale', about: [0, 0], factor: 0 })).toEqual({ refused: 'scale' });
    expect(changeImagePlan(copy(document), 'FFFF', { kind: 'move', by: [1, 1] })).toEqual({ refused: 'unknownImage' });
  });

  it('is clipped to a rectangle or a polygon, and the clip taken off; brightness, contrast and fade within 0 to 100', () => {
    const { document, handle } = withImage();
    const apply = (change: Parameters<typeof changeImagePlan>[2]): RasterImage => imagesIn(stored(document, must(changeImagePlan(copy(document), handle, change))))[0];
    const rectangle = apply({ kind: 'clipRectangle', min: [150, 220], max: [250, 270] });
    // World (150, 220) is pixel (100, 40 from the bottom), so 160 from the top: the clip is in pixels from the top left.
    expect(rectangle.clippingState).toBe(true);
    expect(rectangle.clipBoundaryVertices.map((v) => [v.x, v.y])).toEqual([[99.5, 59.5], [299.5, 159.5]]);
    expect((rectangle.flags & ImageDisplayFlags.UseClippingBoundary) !== 0).toBe(true);
    const polygon = apply({ kind: 'clipShape', points: [[100, 200], [300, 200], [200, 300]] });
    expect(polygon.clipBoundaryVertices).toHaveLength(4);
    const off = apply({ kind: 'clipOff' });
    expect(off.clippingState).toBe(false);
    expect(off.clipBoundaryVertices.map((v) => [v.x, v.y])).toEqual([[-0.5, -0.5], [399.5, 199.5]]);
    expect(apply({ kind: 'adjust', brightness: 70, fade: 20 })).toMatchObject({ brightness: 70, fade: 20, contrast: 50 });
    expect(changeImagePlan(copy(document), handle, { kind: 'adjust', fade: 101 })).toEqual({ refused: 'range' });
    expect(changeImagePlan(copy(document), handle, { kind: 'clipShape', points: [[0, 0], [1, 1]] })).toEqual({ refused: 'clip' });
  });

  it('has its file replaced: the path and the id change, and a picture of another size keeps its width on the ground', () => {
    const { document, handle } = withImage();
    const next: UploadedFile = { id: 'file-0009', name: 'invented-photo-2.png', pixelsWide: 800, pixelsHigh: 400 };
    const [image] = imagesIn(stored(document, must(changeImagePlan(copy(document), handle, { kind: 'replace', file: next }))));
    expect(fileOf(image.definition!)).toEqual({ id: 'file-0009', name: 'invented-photo-2.png' });
    expect(image.definition?.fileName).toBe('invented-photo-2.png');
    expect(image.uVector.x * image.size.x).toBeCloseTo(200, 9);
    expect([image.size.x, image.size.y]).toEqual([800, 400]);
  });

  it('goes to the back of its block, behind the other shapes', () => {
    let { document } = withImage();
    document = stored(document, must(placeImagePlan(copy(document), { ...FILE, id: 'file-0003', name: 'other.png' }, placeByInsertion([0, 0], 1)!)));
    const [first, second] = imagesIn(document);
    expect(document.modelSpace()!.entities.indexOf(second)).toBeGreaterThan(document.modelSpace()!.entities.indexOf(first));
    const back = stored(document, must(imagesToBackPlan(copy(document), [keyOf(second)])));
    expect(imagesIn(back).map((i) => i.definition?.fileName)).toEqual(['other.png', 'invented-photo.png']);
    expect(imagesToBackPlan(copy(document), [])).toEqual({ refused: 'unknownImage' });
  });

  it('shows or hides the frame for the whole drawing', () => {
    const { document } = withImage();
    expect(imageFrameShown(document)).toBe(false);
    const shown = stored(document, must(imageFramePlan(copy(document), true)));
    expect(imageFrameShown(shown)).toBe(true);
    expect(imageFramePlan(fresh(), true)).toEqual({ refused: 'noImageVariables' });
  });

  it('is listed with how often each is used', () => {
    let { document } = withImage();
    document = stored(document, must(placeImagePlan(copy(document), FILE, placeByInsertion([5, 5], 1)!)));
    const list = imageList(document);
    expect(list.map((u) => [u.fileName, u.fileId, u.pixelsWide, u.pixelsHigh, u.uses])).toEqual([
      ['invented-photo.png', 'file-0001', 400, 200, 1],
      ['invented-photo.png', 'file-0001', 400, 200, 1],
    ]);
  });
});

describe('PDF underlays (D26)', () => {
  const place = { kind: 'scale', denominator: 500, at: [10, 20], rotation: 0 } as const;

  function withUnderlay(): { document: CadDocument; handle: string } {
    const document = fresh();
    const made = stored(document, must(placeUnderlayPlan(copy(document), PDF, place)));
    return { document: made, handle: keyOf(underlaysIn(made)[0]) };
  }

  it('is placed at the scale of a plan drawn at 1:n, as AutoCAD\'s own underlay, with the page\'s size kept for its frame', () => {
    const { document } = withUnderlay();
    const [underlay] = underlaysIn(document);
    // A page unit is 1/72 inch of paper: 0.0254 / 72 m, times 500.
    expect(underlay.xScale).toBeCloseTo((0.0254 / 72) * 500, 12);
    expect(underlay.definition?.file).toBe('invented-plan.pdf');
    expect((underlay.definition as { page?: string }).page).toBe('1');
    expect(pageSizeOf(underlay)).toEqual([842, 595]);
    const corners = frameOf(underlay)!.corners;
    expect(corners[0]).toEqual([10, 20]);
    expect(corners[2][0]).toBeCloseTo(10 + 842 * underlay.xScale, 9);
    expect(placeUnderlayPlan(fresh(), { ...PDF, page: 0 }, place)).toEqual({ refused: 'page' });
    expect(placeUnderlayPlan(fresh(), PDF, { kind: 'scale', denominator: 0, at: [0, 0] })).toEqual({ refused: 'placement' });
  });

  it('takes a placement by matrix when it is a scale and a turn only', () => {
    expect(underlayPlaceOf({ kind: 'matrix', matrix: [2, 0, 0, 2, 5, 6] })).toEqual({ scale: 2, rotation: 0, at: [5, 6] });
    expect(underlayPlaceOf({ kind: 'matrix', matrix: [2, 0, 0, -2, 5, 6] })).toBeNull();
  });

  it('is clipped, faded, made monochrome, has layers off, and a new plan scale', () => {
    const { document, handle } = withUnderlay();
    const apply = (change: Parameters<typeof changeUnderlayPlan>[2]): PdfUnderlay => underlaysIn(stored(document, must(changeUnderlayPlan(copy(document), handle, change))))[0];
    const [base] = underlaysIn(document);
    const s = base.xScale;
    const clipped = apply({ kind: 'clipRectangle', min: [10 + 100 * s, 20 + 50 * s], max: [10 + 300 * s, 20 + 250 * s] });
    expect((clipped.flags & UnderlayDisplayFlags.ClippingOn) !== 0).toBe(true);
    expect(clipped.clipBoundaryVertices.map((v) => [Math.round(v.x), Math.round(v.y)])).toEqual([[100, 50], [300, 250]]);
    expect(frameOf(clipped)!.corners[0][0]).toBeCloseTo(10 + 100 * s, 9);
    expect((apply({ kind: 'clipOff' }).flags & UnderlayDisplayFlags.ClippingOn) !== 0).toBe(false);
    expect(apply({ kind: 'fade', fade: 40 }).fade).toBe(40);
    expect(changeUnderlayPlan(copy(document), handle, { kind: 'fade', fade: 90 })).toEqual({ refused: 'range' });
    expect(changeUnderlayPlan(copy(document), handle, { kind: 'contrast', contrast: 10 })).toEqual({ refused: 'range' });
    expect((apply({ kind: 'monochrome', on: true }).flags & UnderlayDisplayFlags.Monochrome) !== 0).toBe(true);
    expect(layersOffOf(apply({ kind: 'layersOff', layers: ['Water', 'Gas'] }))).toEqual(['Water', 'Gas']);
    expect(apply({ kind: 'planScale', denominator: 1000 }).xScale).toBeCloseTo(2 * s, 12);
    const moved = apply({ kind: 'rotate', about: [10, 20], angle: Math.PI / 2 });
    expect(moved.rotation).toBeCloseTo(Math.PI / 2, 12);
    expect(moved.insertPoint.x).toBeCloseTo(10, 12);
  });

  it('has its file and page replaced', () => {
    const { document, handle } = withUnderlay();
    const next: UploadedPdf = { id: 'file-0007', name: 'invented-plan-b.pdf', page: 3, pageWidth: 595, pageHeight: 842 };
    const [underlay] = underlaysIn(stored(document, must(changeUnderlayPlan(copy(document), handle, { kind: 'replace', pdf: next }))));
    expect(underlay.definition?.file).toBe('invented-plan-b.pdf');
    expect((underlay.definition as { page?: string }).page).toBe('3');
    expect(pageSizeOf(underlay)).toEqual([595, 842]);
  });
});

describe('snapping to the lines of an underlay (D26)', () => {
  // Two lines in page units: one along the bottom, one up the left side; the index is a plain scan, as the app's is a flatbush.
  const lines = new Float32Array([0, 0, 100, 0, 0, 0, 0, 100]);
  const source: PageLines = {
    lines,
    near: (x, y, radius) =>
      [0, 1].flatMap((id) => {
        const [x0, y0, x1, y1] = [lines[id * 4], lines[id * 4 + 1], lines[id * 4 + 2], lines[id * 4 + 3]];
        const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2)));
        const [cx, cy] = [x0 + t * (x1 - x0), y0 + t * (y1 - y0)];
        const distance = Math.hypot(cx - x, cy - y);
        return distance <= radius ? [{ id, distance, x: cx, y: cy }] : [];
      }),
  };
  const underlay = { insertPoint: { x: 1000, y: 2000, z: 0 }, rotation: 0, xScale: 2, yScale: 2 };

  it('finds ends, middles and the nearest point of the lines near the cursor, in the drawing', () => {
    const snaps = underlaySnaps(underlay as never, source, [1002, 2001], 3);
    const kinds = snaps.map((s) => s.kind).sort();
    expect(kinds).toContain('endpoint');
    expect(snaps.find((s) => s.kind === 'endpoint')?.at).toEqual([1000, 2000]);
    expect(snaps.find((s) => s.kind === 'nearest')).toBeDefined();
  });

  it('finds nothing without lines, far away, or for a radius of 0', () => {
    expect(underlaySnaps(underlay as never, null, [1000, 2000], 3)).toEqual([]);
    expect(underlaySnaps(underlay as never, source, [5000, 5000], 3)).toEqual([]);
    expect(underlaySnaps(underlay as never, source, [1000, 2000], 0)).toEqual([]);
  });
});
