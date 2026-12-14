import { readFileSync } from 'node:fs';
import { BlockRecord, fromRecords, ImageDisplayFlags, Insert, PdfUnderlay, XYZ, RasterImage, readDxf, toRecords, UnderlayDisplayFlags, type CadDocument, type Command, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { placeByInsertion, placeImagePlan, placeUnderlayPlan, type UploadedFile, type UploadedPdf } from '@mintplayer/mercator-snap';
import { describe, expect, it } from 'vitest';
import type { PicturesResponse } from '../pictures/picture-types';
import { cellScope, collectPictureItems, editScope, postPictures } from './pictures';

// The pictures the worker tells the page about (annotation PRD D17, D26): found among a cell's entities, in their order, with the
// file's identity and the look of each. The files are invented.

const TEMPLATE = 'C:/Repos/MintPlayer.Spark/libs/mercator/cad/templates/new-drawing.dxf';
const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(TEMPLATE))).document;
const copy = (document: CadDocument): CadDocument => fromRecords(toRecords(document));

function stored(before: CadDocument, command: Command | { refused: string }): CadDocument {
  if ('refused' in command) throw new Error(command.refused);
  const records = toRecords(before);
  for (const op of command.operations) {
    if (op.op === 'put') records.records.set(op.handle, op.record);
    else if (op.op === 'remove') records.records.delete(op.handle);
  }
  return fromRecords(records);
}

const FILE: UploadedFile = { id: 'file-0001', name: 'invented-photo.png', pixelsWide: 400, pixelsHigh: 200 };
const PDF: UploadedPdf = { id: 'file-0002', name: 'invented-plan.pdf', page: 2, pageWidth: 842, pageHeight: 595 };

function drawing(): CadDocument {
  let document = fresh();
  document = stored(document, placeImagePlan(copy(document), FILE, placeByInsertion([100, 200], 0.5)!));
  document = stored(document, placeUnderlayPlan(copy(document), PDF, { kind: 'scale', denominator: 500, at: [0, 0] }));
  return document;
}

const entitiesOf = (document: CadDocument): [string, Entity][] => document.modelSpace()!.entities.map((entity): [string, Entity] => [entity.handle.toString(16).toUpperCase(), entity]);

describe('the pictures among a cell\'s entities', () => {
  it('finds an image and a page with where each is, which file it is and how it looks', () => {
    const document = drawing();
    const items = collectPictureItems(entitiesOf(document), document, 7, new DrawContext(document));
    expect(items.map((item) => item.kind)).toEqual(['image', 'underlay']);
    const [image, underlay] = items;
    expect(image).toMatchObject({ cell: 7, fileName: 'invented-photo.png', fileId: 'file-0001', page: 1, pixelsWide: 400, pixelsHigh: 200, brightness: 50, contrast: 50, fade: 0, clip: null });
    // The unit square onto the world: 400 pixels of 0.5 across, from the insertion point.
    expect(image.matrix[0]).toBeCloseTo(200, 9);
    expect(image.matrix[3]).toBeCloseTo(100, 9);
    expect(image.matrix.slice(4)).toEqual([100, 200]);
    expect(underlay).toMatchObject({ fileName: 'invented-plan.pdf', fileId: 'file-0002', page: 2, pageWidth: 842, pageHeight: 595, layersOff: [] });
    expect(underlay.order).toBeGreaterThan(image.order);
  });

  it('leaves out a picture the drawing does not show, and a drawing with none costs nothing', () => {
    const document = drawing();
    for (const entity of document.modelSpace()!.entities) if (entity instanceof PdfUnderlay) entity.flags &= ~UnderlayDisplayFlags.ShowUnderlay;
    expect(collectPictureItems(entitiesOf(document), document, null, new DrawContext(document)).map((item) => item.kind)).toEqual(['image']);
    const plain = fresh();
    expect(collectPictureItems(entitiesOf(plain), plain, null)).toEqual([]);
    expect(document.modelSpace()!.entities.some((entity) => entity instanceof RasterImage)).toBe(true);
  });
});

describe('the settings the GPU draws', () => {
  it('an image says it is see-through, a page that it is grey or adapts to the background', () => {
    const document = drawing();
    for (const entity of document.modelSpace()!.entities) {
      if (entity instanceof RasterImage) entity.flags |= ImageDisplayFlags.TransparencyIsOn;
      if (entity instanceof PdfUnderlay) entity.flags |= UnderlayDisplayFlags.Monochrome | UnderlayDisplayFlags.AdjustForBackground;
    }
    const [image, underlay] = collectPictureItems(entitiesOf(document), document, null, new DrawContext(document));
    expect(image).toMatchObject({ seeThrough: true });
    expect(underlay).toMatchObject({ monochrome: true, adaptToBackground: true });
  });
});

describe('a picture inside a block', () => {
  it('is found through the insert with the insert\'s place, scale and turn, and a block without one costs nothing', () => {
    let document = fresh();
    const logo = new BlockRecord('LOGO');
    logo.handle = document.header.handleSeed++;
    logo.blockEntity.handle = document.header.handleSeed++;
    logo.blockEnd.handle = document.header.handleSeed++;
    document.blockRecords.add(logo);
    document = fromRecords(toRecords(document));
    const work = copy(document);
    const block = work.blockRecords.entries().find((record) => record.name === 'LOGO')!;
    document = stored(document, placeImagePlan(work, FILE, placeByInsertion([1, 2], 1)!, block));
    const inLogo = document.blockRecords.entries().find((record) => record.name === 'LOGO')!;
    const insert = new Insert();
    insert.block = inLogo;
    insert.insertPoint = new XYZ(1000, 2000, 0);
    insert.xScale = 2;
    insert.yScale = 2;
    insert.zScale = 2;
    insert.owner = document.modelSpace()!;
    document.modelSpace()!.entities.push(insert);
    const items = collectPictureItems(entitiesOf(document), document, null, new DrawContext(document));
    expect(items.map((item) => item.kind)).toEqual(['image']);
    // The image's own matrix [400, 0, 0, 200, 1, 2] under the insert's scale 2 and place.
    expect(items[0].matrix[0]).toBeCloseTo(800, 6);
    expect(items[0].matrix[3]).toBeCloseTo(400, 6);
    expect(items[0].matrix[4]).toBeCloseTo(1002, 6);
    expect(items[0].matrix[5]).toBeCloseTo(2004, 6);
  });
});

describe('what the page is told', () => {
  it('says a scope once, again when it changed, and nothing for a scope that never had a picture', () => {
    const document = drawing();
    const items = collectPictureItems(entitiesOf(document), document, 3, new DrawContext(document));
    const view = {};
    const told: PicturesResponse[] = [];
    const post = (message: PicturesResponse): void => void told.push(message);
    postPictures(view, post, cellScope(3), 'A1', []);
    expect(told).toHaveLength(0);
    postPictures(view, post, cellScope(3), 'A1', items);
    postPictures(view, post, cellScope(3), 'A1', items);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ type: 'pictures', scope: 'c3', owner: 'A1' });
    // The cell was drawn again without them: the page must forget them.
    postPictures(view, post, cellScope(3), 'A1', []);
    expect(told).toHaveLength(2);
    expect(told[1].items).toEqual([]);
    postPictures(view, post, editScope('A1'), 'A1', items.slice(0, 1));
    expect(told[2].scope).toBe('eA1');
  });
});
