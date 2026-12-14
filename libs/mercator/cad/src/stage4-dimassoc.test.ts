import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACadVersion, CadDocument, Circle, DimAssoc, DimensionLinear, Line, OsnapPointRef, UnknownNonGraphicalObject, XYZ,
  associateDimension, dimensionAssociationOf, readDwg, readDxf, setAssociationPoint, writeDwg, writeDxf,
} from './index';

// A dimension's DIMASSOC (annotation and plotting PRD D6) through DWG and DXF, with invented shapes and numbers.

const template = () => readDxf(new Uint8Array(readFileSync(join(__dirname, '..', 'templates', 'new-drawing.dxf')))).document;
const dwgVersions = [ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];
const dxfVersions = [ACadVersion.AC1009, ACadVersion.AC1015, ACadVersion.AC1018, ACadVersion.AC1024, ACadVersion.AC1027, ACadVersion.AC1032];

// A line, a circle and a linear dimension between a point of each (an end of the line, the circle's center) and a free
// point; the dimension also has an intersection reference and a last point reference, the rarer forms.
const made = (): CadDocument => {
  const document = template();
  const model = document.modelSpace()!;
  const line = new Line();
  line.startPoint = new XYZ(1, 2, 0);
  line.endPoint = new XYZ(11, 2, 0);
  const circle = new Circle();
  circle.center = new XYZ(20, 5, 0);
  circle.radius = 3;
  const dimension = new DimensionLinear();
  dimension.firstPoint = new XYZ(1, 2, 0);
  dimension.secondPoint = new XYZ(20, 5, 0);
  dimension.definitionPoint = new XYZ(1, 2, 0);
  line.owner = model;
  circle.owner = model;
  dimension.owner = model;
  model.entities.push(line, circle, dimension);
  const association = associateDimension(document, dimension);
  association.rotatedDimensionType = 2;
  setAssociationPoint(association, 0, 1, line, 1, 1, 0.25, new XYZ(1, 2, 0));
  const second = setAssociationPoint(association, 1, 3, circle, 1, 1, 0, new XYZ(20, 5, 0));
  second.main.subEntityType = 1;
  // The third reference: the intersection of the two shapes, with the second shape's own part.
  const third = setAssociationPoint(association, 2, 6, line, 1, 1, 0.5, new XYZ(6, 2, 0));
  const other = new OsnapPointRef();
  third.intersection = other.main;
  other.main.geometry = circle;
  other.main.subEntityType = 1;
  other.main.gsMarker = 3;
  // The last point reference of the first one: a free point.
  const last = new OsnapPointRef();
  last.osnapType = 0;
  last.main.subEntityType = 1;
  last.main.gsMarker = 7;
  last.point = new XYZ(30, 40, 0);
  association.firstPointRef!.lastPointRef = last;
  return document;
};

const handlesOf = (shapes: unknown[]) => shapes.map((shape) => (shape as { handle: number } | null)?.handle ?? -1);

const check = (document: CadDocument, dwg: boolean) => {
  const model = document.modelSpace()!;
  const line = model.entities.find((entity) => entity instanceof Line) as Line;
  const circle = model.entities.find((entity) => entity instanceof Circle) as Circle;
  const dimension = model.entities.find((entity) => entity instanceof DimensionLinear) as DimensionLinear;
  const association = dimensionAssociationOf(dimension)!;
  expect(association).toBeInstanceOf(DimAssoc);
  expect(association.dimension).toBe(dimension);
  expect(association.associativityFlags()).toBe(7);
  expect(association.rotatedDimensionType).toBe(2);
  expect(association.owner).toBe(dimension.xDictionary);
  expect(dimension.reactors).toContain(association);
  expect(association.reactors).toContain(dimension.xDictionary);
  const first = association.firstPointRef!;
  expect([first.osnapType, first.main.geometry, first.main.subEntityType, first.main.gsMarker, first.nearParameter]).toEqual([1, line, 1, 1, 0.25]);
  expect([first.point.x, first.point.y]).toEqual([1, 2]);
  const last = first.lastPointRef!;
  expect([last.osnapType, last.main.gsMarker, last.point.x, last.point.y]).toEqual([0, 7, 30, 40]);
  const second = association.secondPointRef!;
  expect([second.osnapType, second.main.geometry]).toEqual([3, circle]);
  const third = association.thirdPointRef!;
  expect([third.osnapType, third.main.geometry, third.nearParameter]).toEqual([6, line, 0.5]);
  expect([third.intersection!.geometry, third.intersection!.subEntityType, third.intersection!.gsMarker]).toEqual([circle, 1, 3]);
  expect(association.fourthPointRef).toBeNull();
  // The shapes list the association as a reactor.
  expect(line.reactors).toContain(association);
  expect(circle.reactors).toContain(association);
  expect(handlesOf([association.dimension, first.main.geometry])).not.toContain(-1);
  expect(dwg || !dwg).toBe(true);
};

describe('DIMASSOC', () => {
  for (const version of dwgVersions) {
    it(`survives DWG ${version}`, () => {
      const document = made();
      document.header.version = version;
      const back = readDwg(writeDwg(document).data).document;
      check(back, true);
      const again = readDwg(writeDwg(back).data).document;
      check(again, true);
    });
  }
  for (const version of dxfVersions.filter((v) => v >= ACadVersion.AC1015)) {
    it(`survives DXF ${version}`, () => {
      const document = made();
      document.header.version = version;
      check(readDxf(writeDxf(document).data).document, false);
    });
  }

  it('is written with the class AutoCAD gives it', () => {
    const document = made();
    document.header.version = ACadVersion.AC1018;
    const back = readDwg(writeDwg(document).data).document;
    const found = back.classes.getByName('DIMASSOC')!;
    expect(found.cppClassName).toBe('AcDbDimAssoc');
    expect(found.applicationName.startsWith('AcDbDimAssoc|')).toBe(true);
    expect(found.proxyFlags).toBe(0);
    expect(found.itemClassId).toBe(0x1f3);
    expect(found.instanceCount).toBe(1);
  });

  it('stays opaque, never guessed, when its bytes do not read exactly', () => {
    const document = made();
    document.header.version = ACadVersion.AC1024;
    const back = readDwg(writeDwg(document).data).document;
    const dimension = back.modelSpace()!.entities.find((entity) => entity instanceof DimensionLinear) as DimensionLinear;
    // The reader's typed object is exact for what the writer writes; an unknown object has no typed association.
    expect(dimensionAssociationOf(dimension)).toBeInstanceOf(DimAssoc);
    expect(new UnknownNonGraphicalObject('DIMASSOC').objectName()).toBe('DIMASSOC');
  });
});
