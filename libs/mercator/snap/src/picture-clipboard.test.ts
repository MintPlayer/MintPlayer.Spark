import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromRecords, PdfUnderlay, RasterImage, readDxf, toRecords, XY, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { isRefusal } from './document-edit';
import { placeByInsertion, placeImagePlan, type UploadedFile } from './image-plans';
import { picturesOf, placePicturesPlan } from './picture-clipboard';
import { placeUnderlayPlan, type UploadedPdf } from './underlay-plans';

// Pictures and PDF pages in the shape clipboard (annotation PRD D17, D26): what a copy carries and what a paste places; the files are invented.

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;
const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));

function stored(before: CadDocument, command: Command | { refused: string }): CadDocument {
  if (isRefusal(command)) throw new Error(`refused: ${command.refused}`);
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

const FILE: UploadedFile = { id: 'file-0001', name: 'invented-photo.png', pixelsWide: 400, pixelsHigh: 200 };
const PDF: UploadedPdf = { id: 'file-0002', name: 'invented-plan.pdf', page: 2, pageWidth: 842, pageHeight: 595, layersOff: ['Water'] };

const placed = (): CadDocument => {
  let document = fresh();
  document = stored(document, placeImagePlan(copy(document), FILE, placeByInsertion([100, 200], 0.5)!));
  return stored(document, placeUnderlayPlan(copy(document), PDF, { kind: 'scale', denominator: 500, at: [10, 20], rotation: 0.3 }));
};

describe('pictures in the shape clipboard', () => {
  it('a copy carries each picture and page as the file it shows and where it lies', () => {
    const document = placed();
    const pictures = picturesOf(document.modelSpace()!.entities);
    expect(pictures.map((p) => p.kind)).toEqual(['image', 'underlay']);
    expect(pictures[0].file).toEqual(FILE);
    expect(pictures[0].matrix.slice(4)).toEqual([100, 200]);
    expect(pictures[1].file.id).toBe(PDF.id);
    expect(pictures[1].page).toEqual({ number: 2, width: 842, height: 595, layersOff: ['Water'] });
    expect(pictures[1].matrix.slice(4)).toEqual([10, 20]);
  });

  it('a paste places them anew, moved, at the file the page copied; one whose file is missing is left out and counted', () => {
    const source = placed();
    const pictures = picturesOf(source.modelSpace()!.entities);
    const target = fresh();
    const work = copy(target);
    const files = new Map([[FILE.id, { id: 'copied-1' }]]);
    const { command, left } = placePicturesPlan(work, pictures, files, work.modelSpace(), [5, -5]);
    expect(left).toBe(1);
    const pasted = stored(target, command);
    const images = pasted.modelSpace()!.entities.filter((e): e is RasterImage => e instanceof RasterImage);
    expect(images).toHaveLength(1);
    expect(images[0].insertPoint.x).toBeCloseTo(105);
    expect(images[0].insertPoint.y).toBeCloseTo(195);
    expect(picturesOf(pasted.modelSpace()!.entities)[0].file.id).toBe('copied-1');
  });

  it('a page keeps its number, scale, turn and the layers off', () => {
    const source = placed();
    const pictures = picturesOf(source.modelSpace()!.entities);
    const target = fresh();
    const work = copy(target);
    const files = new Map([[PDF.id, { id: 'copied-2' }]]);
    const { command, left } = placePicturesPlan(work, pictures, files, work.modelSpace(), [0, 0]);
    expect(left).toBe(1);
    const pasted = stored(target, command);
    const [page] = picturesOf(pasted.modelSpace()!.entities.filter((e) => e instanceof PdfUnderlay));
    expect(page.file.id).toBe('copied-2');
    expect(page.page).toEqual({ number: 2, width: 842, height: 595, layersOff: ['Water'] });
    const [original] = pictures.filter((p) => p.kind === 'underlay');
    original.matrix.forEach((value, i) => expect(page.matrix[i]).toBeCloseTo(value, 9));
  });
});

describe('how a pasted picture looks', () => {
  it('keeps brightness, contrast, fade, the display flags and the clip of an image, and the page\'s contrast, fade, flags and clip', () => {
    let document = fresh();
    document = stored(document, placeImagePlan(copy(document), FILE, placeByInsertion([0, 0], 1)!));
    document = stored(document, placeUnderlayPlan(copy(document), PDF, { kind: 'scale', denominator: 500, at: [0, 0] }));
    for (const e of document.modelSpace()!.entities) {
      if (e instanceof RasterImage) Object.assign(e, { brightness: 70, contrast: 30, fade: 20, flags: 13, clippingState: true, clipBoundaryVertices: [new XY(1, 2), new XY(30, 40)] });
      if (e instanceof PdfUnderlay) Object.assign(e, { contrast: 80, fade: 10, flags: 6, clipBoundaryVertices: [new XY(5, 5), new XY(50, 60)] });
    }
    const pictures = picturesOf(document.modelSpace()!.entities);
    const target = fresh();
    const work = copy(target);
    const files = new Map([[FILE.id, { id: 'c1' }], [PDF.id, { id: 'c2' }]]);
    const { command, left } = placePicturesPlan(work, pictures, files, work.modelSpace(), [0, 0]);
    expect(left).toBe(0);
    const pasted = picturesOf(stored(target, command).modelSpace()!.entities);
    expect(pasted[0].look).toMatchObject({ brightness: 70, contrast: 30, fade: 20, flags: 13, clipping: true, clip: [[1, 2], [30, 40]] });
    expect(pasted[1].look).toMatchObject({ contrast: 80, fade: 10, flags: 6, clip: [[5, 5], [50, 60]] });
  });
});
