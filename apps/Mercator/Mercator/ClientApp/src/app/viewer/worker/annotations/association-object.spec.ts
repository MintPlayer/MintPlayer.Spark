import { OsnapType, type Association } from '@mintplayer/mercator-annotate';
import { CadDocument, DimensionAligned, Line, XYZ, type CadObject } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { associationOfObject, writeObject, type ShapeObjects } from './association-link';

// The association as AutoCAD's own DIMASSOC object: written, read back, and read from a dimension that has one.

function drawing() {
  const document = new CadDocument();
  const a = new Line();
  a.handle = 0x40;
  const b = new Line();
  b.handle = 0x41;
  const dimension = new DimensionAligned();
  dimension.handle = 0x50;
  dimension.firstPoint = new XYZ(0, 0, 0);
  const objects = new Map<string, CadObject>([['40', a], ['41', b]]);
  const shapes: ShapeObjects = { object: (handle) => objects.get(handle) ?? null, handleOf: (object) => object.handle.toString(16).toUpperCase() };
  return { document, dimension, shapes };
}

const refs: Association = {
  transSpace: false,
  refs: [
    { osnap: OsnapType.Endpoint, shape: '40', subPart: 1, parameter: 0, point: [0, 0, 0] },
    { osnap: OsnapType.Intersection, shape: '40', subPart: 1, parameter: 0, point: [10, 0, 0], shape2: '41', subPart2: 2 },
    null,
    null,
  ],
};

describe('DIMASSOC', () => {
  it('writes the references into the object in the dimension\'s extension dictionary and reads them back', () => {
    const { document, dimension, shapes } = drawing();
    const written = writeObject(document, dimension, refs, shapes);
    expect(written.associativityFlags()).toBe(3);
    expect(written.firstPointRef?.main.geometry?.handle).toBe(0x40);
    expect(associationOfObject(dimension, shapes)).toEqual({
      transSpace: false,
      refs: [
        { osnap: OsnapType.Endpoint, shape: '40', subPart: 1, parameter: 0, point: [0, 0, 0] },
        { osnap: OsnapType.Intersection, shape: '40', subPart: 1, parameter: 0, point: [10, 0, 0], shape2: '41', subPart2: 2 },
        null,
        null,
      ],
    });
  });

  it('leaves out a reference whose shape is not in the drawing, and takes them all away with null', () => {
    const { document, dimension, shapes } = drawing();
    writeObject(document, dimension, { transSpace: false, refs: [{ osnap: 1, shape: '99', subPart: 0, parameter: 0, point: [0, 0, 0] }, null] }, shapes);
    expect(associationOfObject(dimension, shapes)).toBeNull();
    writeObject(document, dimension, refs, shapes);
    writeObject(document, dimension, null, shapes);
    expect(associationOfObject(dimension, shapes)).toBeNull();
  });

  it('a dimension with no object follows nothing', () => {
    const { dimension, shapes } = drawing();
    expect(associationOfObject(dimension, shapes)).toBeNull();
  });
});
