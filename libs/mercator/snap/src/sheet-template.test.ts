import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromRecords, readDxf, TextEntity, toRecords, XYZ, type CadDocument, type Command } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { isRefusal, keyOf } from './document-edit';
import { drawingToPaper, paperToDrawing, paperUnitOf, pixelSizeOfDpi, unitsPerMetreOf } from './drawing-units';
import { placeByDpi } from './image-plans';
import { copySheetWithContents, sheetTemplateOf, sheetTemplateTexts } from './sheet-template';
import { newSheetPlan, pageSetup, sheetByName, sheetFromTemplatePlan } from './sheet-plans';
import { paperToWorld, worldToPaper } from './text-styles';
import { addViewPlan, viewsOf } from './view-plans';
import { viewportScaleOf } from './viewport-scale';

// The drawing's unit and the template without the client's data (annotation PRD D1, D9, D11, D24), on invented drawings.

const fresh = (): CadDocument => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', '..', 'cad', 'templates', 'new-drawing.dxf')))).document;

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

/** A drawing in `insUnits` with a sheet 'Plan' holding a view at 1:`scale` and some loose texts. */
function drawing(insUnits: number, scale: number, texts: readonly [string, number, number][]): CadDocument {
  let document = fresh();
  document.header.insUnits = insUnits;
  document = fromRecords(toRecords(document));
  document = stored(document, must(newSheetPlan(document, 'Plan', pageSetup())));
  document = stored(document, must(addViewPlan(document, 'Plan', { kind: 'corners', a: [10, 10], b: [200, 150] }, { kind: 'window', min: [0, 0], max: [100, 100], scale }, undefined)));
  const paper = sheetByName(document, 'Plan')!.associatedBlock!;
  for (const [value, x, y] of texts) {
    const text = new TextEntity();
    text.handle = document.header.handleSeed;
    document.header.handleSeed = text.handle + 1;
    text.value = value;
    text.insertPoint = new XYZ(x, y, 0);
    text.height = 2.5;
    text.layer = document.layers.get('0');
    text.owner = paper;
    paper.entities.push(text);
  }
  return fromRecords(toRecords(document));
}

describe('the drawing\'s unit (D1, D9, D17, D26)', () => {
  it('is the units in a metre: metres and no unit give 1, millimetres 1000, centimetres 100, feet about 3.28', () => {
    expect(unitsPerMetreOf(6)).toBe(1);
    expect(unitsPerMetreOf(0)).toBe(1);
    expect(unitsPerMetreOf(4)).toBeCloseTo(1000, 9);
    expect(unitsPerMetreOf(5)).toBeCloseTo(100, 9);
    expect(unitsPerMetreOf(2)).toBeCloseTo(3.28084, 4);
    expect(paperUnitOf(4)).toBeCloseTo(1, 9);
    expect(paperUnitOf(6)).toBeCloseTo(0.001, 12);
  });

  it('makes a text of 2.5 mm on paper at 1:500 1250 mm in a drawing in millimetres, 1.25 m in metres, and back', () => {
    expect(paperToWorld(2.5, 500, unitsPerMetreOf(4))).toBeCloseTo(1250, 6);
    expect(paperToWorld(2.5, 500, unitsPerMetreOf(6))).toBeCloseTo(1.25, 9);
    expect(paperToWorld(2.5, 500)).toBe(1.25);
    expect(worldToPaper(1250, 500, unitsPerMetreOf(4))).toBeCloseTo(2.5, 9);
    expect(paperToDrawing(2.5, 500, 100)).toBeCloseTo(125, 9);
    expect(drawingToPaper(125, 500, 100)).toBeCloseTo(2.5, 9);
  });

  it('sizes a picture by its dots per inch: 254 dpi is 0.1 mm a pixel', () => {
    expect(pixelSizeOfDpi(254, unitsPerMetreOf(4))).toBeCloseTo(0.1, 9);
    expect(pixelSizeOfDpi(254, 1)).toBeCloseTo(0.0001, 12);
    const place = placeByDpi([5, 6], 254, 1000)!;
    expect(place.matrix[0]).toBeCloseTo(0.1, 9);
    expect(placeByDpi([0, 0], 0)).toBeNull();
  });

  it('gives a view in a drawing in millimetres the scale it was asked for', () => {
    const document = drawing(4, 200, []);
    const [view] = viewsOf(sheetByName(document, 'Plan')!);
    // A view of 140 mm of paper at 1:200 shows 28 m, which is 28000 drawing units in millimetres.
    expect(view.viewHeight).toBeCloseTo(view.height * 200, 6);
    expect(viewportScaleOf(view, paperUnitOf(4))).toBeCloseTo(200, 9);
    const metres = drawing(6, 200, []);
    const [other] = viewsOf(sheetByName(metres, 'Plan')!);
    expect(other.viewHeight).toBeCloseTo((other.height * 200) / 1000, 9);
  });

  it('gives a sheet from a template the scale of the drawing it goes into, in millimetres too', () => {
    const source = drawing(4, 250, []);
    const template = sheetTemplateOf(source, 'Plan', 'invented', 'EPSG:31370');
    if (isRefusal(template)) throw new Error(template.refused);
    expect(template.views[0].scale).toBeCloseTo(250, 9);
    const target = drawing(4, 100, []);
    const made = stored(target, must(sheetFromTemplatePlan(target, template, 'New', null)));
    const [view] = viewsOf(sheetByName(made, 'New')!);
    expect(viewportScaleOf(view, paperUnitOf(4))).toBeCloseTo(250, 9);
  });
});

describe('a template without the client\'s data (D11, D24)', () => {
  const texts: [string, number, number][] = [
    ['Client Jansen BV', 20, 40],
    ['Project Noordstraat 12', 20, 30],
    ['1:500', 20, 20],
    ['14/12/2026', 60, 20],
    ['Surveyor-in-charge Peeters', 100, 5],
    ['Legend', 200, 5],
  ];

  it('lists the texts with their place and a proposed name, fields marked', () => {
    const document = drawing(6, 500, texts);
    const list = sheetTemplateTexts(document, 'Plan');
    if (isRefusal(list)) throw new Error(list.refused);
    expect(list.map((t) => t.text)).toEqual(['Client Jansen BV', 'Project Noordstraat 12', '1:500', '14/12/2026', 'Surveyor-in-charge Peeters', 'Legend']);
    expect(list.find((t) => t.text === '1:500')?.field).not.toBeNull();
    expect(list.find((t) => t.text === 'Legend')?.field).toBeNull();
    expect(list.every((t) => t.proposedName !== '')).toBe(true);
    expect(sheetTemplateTexts(document, 'Nope')).toEqual({ refused: 'unknown' });
  });

  it('holds no ticked text, no scale and no date anywhere in its records, and keeps the rest', () => {
    const document = drawing(6, 500, texts);
    const list = sheetTemplateTexts(document, 'Plan');
    if (isRefusal(list)) throw new Error(list.refused);
    const ticked = list.filter((t) => ['Client Jansen BV', 'Project Noordstraat 12', 'Surveyor-in-charge Peeters'].includes(t.text)).map((t) => ({ handle: t.handle, name: t.proposedName }));
    expect(ticked).toHaveLength(3);
    const template = sheetTemplateOf(document, 'Plan', 'invented', 'EPSG:31370', ticked);
    if (isRefusal(template)) throw new Error(template.refused);
    const everything = JSON.stringify(template);
    for (const gone of ['Client Jansen BV', 'Noordstraat', 'Peeters', '14/12/2026', '1:500']) expect(everything).not.toContain(gone);
    expect(everything).toContain('Legend');
    // The sheet itself is not changed.
    expect(JSON.stringify([...toRecords(document).records.values()])).toContain('Client Jansen BV');
  });

  it('keeps a view as a frame with its scale, and nothing of what it looked at or of the file', () => {
    const document = drawing(6, 500, texts);
    const template = sheetTemplateOf(document, 'Plan', 'invented', 'EPSG:31370');
    if (isRefusal(template)) throw new Error(template.refused);
    expect(template.views).toHaveLength(1);
    expect(template.views[0].scale).toBeCloseTo(500, 9);
    expect(Object.keys(template.views[0]).sort()).toEqual(['center', 'handle', 'height', 'scale', 'twist', 'width']);
    expect(template.payload?.shapes.every((s) => s[0][1].$t !== 'Viewport')).toBe(true);
    expect(template.payload?.source.drawingKey).toBe('invented');
  });
});

describe('a copied sheet holds everything (D9)', () => {
  it('gives the command, the paper block to paste into and every shape of the paper but its views', () => {
    const document = drawing(6, 500, [['Client Jansen BV', 20, 40], ['Legend', 200, 5]]);
    const copied = copySheetWithContents(document, 'Plan', 'Plan 2', 'invented', 'EPSG:31370');
    if (isRefusal(copied)) throw new Error(copied.refused);
    expect(copied.payload?.shapes).toHaveLength(2);
    expect(JSON.stringify(copied.payload)).toContain('Client Jansen BV');
    const after = stored(fromRecords(toRecords(document)), copied.command);
    const made = sheetByName(after, 'Plan 2')!;
    expect(keyOf(made.associatedBlock!)).toBe(copied.paperBlock);
    expect(viewsOf(made)).toHaveLength(1);
    expect(copySheetWithContents(document, 'Nope', 'x', 'i', 'c')).toEqual({ refused: 'unknown' });
  });
});
