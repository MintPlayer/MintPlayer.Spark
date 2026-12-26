import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Circle, DimAssoc, DimensionLinear, ImageDefinitionReactor, Line, OsnapPointRef, PaperMargin, PdfUnderlay, PdfUnderlayDefinition, PlotRotation, Viewport, XY,
  XYZ, addImage, addPaperLayout, addPdfUnderlay, addViewport, associateDimension, dimensionAssociationOf, ensurePlotStyle, entityPlotStyleName,
  entityRecordHandles,
  layoutByName, numberedObject, readDxf, setAssociationPoint, setEntityPlotStyle,
} from './index';
import { CadRecords, RecordObject, fromRecords, toRecords } from './records';

// What Stage 4 added survives the record form with its handles (annotation and plotting PRD item 10): a DIMASSOC with its
// geometry references, plot styles, PDF definitions with their underlays, and layouts with their viewports. Invented data.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;

// The records as the server stores them: JSON.
const throughJson = (records: CadRecords): CadRecords => {
  const text = JSON.stringify({ schema: records.schema, document: records.document, records: [...records.records] });
  const parsed = JSON.parse(text) as { schema: number; document: RecordObject; records: [string, RecordObject][] };
  return { schema: parsed.schema, document: parsed.document, records: new Map(parsed.records) };
};

describe('the record form of the Stage 4 objects', () => {
  it('keeps a DIMASSOC, its geometry references and their handles', () => {
    const document = template();
    const model = document.modelSpace()!;
    const line = new Line();
    line.endPoint = new XYZ(10, 0, 0);
    const circle = new Circle();
    circle.radius = 2;
    const dimension = new DimensionLinear();
    for (const entity of [line, circle, dimension]) {
      entity.owner = model;
      numberedObject(document, entity);
      model.entities.push(entity);
    }
    const association = associateDimension(document, dimension);
    setAssociationPoint(association, 0, 1, line, 1, 2, 0.5, new XYZ(10, 0, 0));
    const second = setAssociationPoint(association, 1, 6, circle, 1, 1, 0, new XYZ(2, 0, 0));
    second.intersection = new OsnapPointRef().main;
    second.intersection.geometry = line;
    second.intersection.gsMarker = 4;
    const last = new OsnapPointRef();
    last.main.gsMarker = 9;
    association.firstPointRef!.lastPointRef = last;
    const handles = [line.handle, circle.handle, dimension.handle, association.handle];

    const back = fromRecords(throughJson(toRecords(document)));
    const m = back.modelSpace()!;
    const l = m.entities.find((e) => e instanceof Line) as Line;
    const c = m.entities.find((e) => e instanceof Circle) as Circle;
    const d = m.entities.find((e) => e instanceof DimensionLinear) as DimensionLinear;
    const a = dimensionAssociationOf(d)!;
    expect(a).toBeInstanceOf(DimAssoc);
    expect([l.handle, c.handle, d.handle, a.handle]).toEqual(handles);
    expect(a.dimension).toBe(d);
    expect(a.associativityFlags()).toBe(3);
    expect([a.firstPointRef!.osnapType, a.firstPointRef!.main.geometry, a.firstPointRef!.main.gsMarker, a.firstPointRef!.nearParameter]).toEqual([1, l, 2, 0.5]);
    expect(a.firstPointRef!.lastPointRef!.main.gsMarker).toBe(9);
    expect([a.secondPointRef!.osnapType, a.secondPointRef!.main.geometry]).toEqual([6, c]);
    expect([a.secondPointRef!.intersection!.geometry, a.secondPointRef!.intersection!.gsMarker]).toEqual([l, 4]);
    expect(a.owner).toBe(d.xDictionary);
  });

  it('keeps plot styles', () => {
    const document = template();
    const line = new Line();
    line.owner = document.modelSpace()!;
    document.modelSpace()!.entities.push(line);
    ensurePlotStyle(document, 'Invented Pen 1');
    expect(setEntityPlotStyle(document, line, 'Invented Pen 1')).toBe(true);
    const back = fromRecords(throughJson(toRecords(document)));
    const l = back.modelSpace()!.entities.find((e) => e instanceof Line) as Line;
    expect(entityPlotStyleName(back, l)).toBe('Invented Pen 1');
  });

  it('keeps PDF definitions with their underlays', () => {
    const document = template();
    const underlay = addPdfUnderlay(document, document.modelSpace()!, 'invented.pdf', '3', new XYZ(1, 2, 0), 2)!;
    numberedObject(document, underlay);
    underlay.clipBoundaryVertices.push(new XY(0, 0), new XY(5, 0), new XY(5, 5));
    const handles = [underlay.handle, underlay.definition!.handle];
    const back = fromRecords(throughJson(toRecords(document)));
    const u = back.modelSpace()!.entities.find((e) => e instanceof PdfUnderlay) as PdfUnderlay;
    const definition = u.definition as PdfUnderlayDefinition;
    expect([definition.file, definition.page]).toEqual(['invented.pdf', '3']);
    expect(u.clipBoundaryVertices.length).toBe(3);
    expect(handles[0]).toBe(u.handle);
    expect(definition.reactors).toContain(u);
  });

  // F46 in docs/mercator_3d_views_PRD.md: such a drawing could not be exported.
  it('reads a drawing whose picture and PDF page were erased, though their definitions still name them', () => {
    const document = template();
    const model = document.modelSpace()!;
    const image = addImage(document, model, 'plan', 'plan.png', 100, 50, new XYZ(0, 0, 0), 0.01)!;
    const underlay = addPdfUnderlay(document, model, 'invented.pdf', '3', new XYZ(1, 2, 0), 2)!;
    // As a DXF import leaves them: the image's definition names the object that watches it for the picture.
    const reactor = new ImageDefinitionReactor();
    image.definitionReactor = reactor;
    image.definition!.addReactor(reactor);
    for (const object of [image, reactor, underlay]) numberedObject(document, object);
    const without = (gone: readonly string[]) => {
      const records = throughJson(toRecords(document));
      for (const handle of gone) expect(records.records.delete(handle)).toBe(true);
      return fromRecords(records);
    };
    const erased = [image, underlay].flatMap(entityRecordHandles);
    const back = without(erased);
    expect(back.modelSpace()!.entities).toHaveLength(0);
    // What was read can be stored and read again.
    const again = throughJson(toRecords(back));
    for (const handle of erased) expect(again.records.has(handle)).toBe(false);
    expect(fromRecords(again).modelSpace()!.entities).toHaveLength(0);
    // The picture itself needs the object: with only that one gone the drawing is still refused.
    const key = reactor.handle.toString(16).toUpperCase();
    expect(() => without([key])).toThrow(`Record ${key} is referred to, but missing.`);
  });

  it('keeps layouts with their viewports', () => {
    const document = template();
    const margin = new PaperMargin();
    margin.left = 1;
    const layout = addPaperLayout(document, 'Invented Sheet', 'ISO_A4_(210.00_x_297.00_MM)', 210, 297, PlotRotation.NoRotation, margin, 1, 100, '')!;
    const viewport = addViewport(document, layout, new XY(100, 100), 80, 60, new XY(0, 0), 50)!;
    for (const entity of layout.associatedBlock!.entities) {
      if (entity.handle === 0) {
        numberedObject(document, entity);
      }
    }
    const back = fromRecords(throughJson(toRecords(document)));
    const l = layoutByName(back, 'Invented Sheet')!;
    const viewports = l.associatedBlock!.entities.filter((e) => e instanceof Viewport) as Viewport[];
    expect(viewports.length).toBe(2);
    expect(viewports.map((v) => v.handle)).toContain(viewport.handle);
    expect(l.associatedBlock!.layoutHandle).toBe(l.handle);
  });
});
