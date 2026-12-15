import { followShapes, OsnapType, referencesFromPicks, resolveReference, type PointReference, type ShapeGeometry, type ShapeLookup } from './association';
import { linearData } from './test-support';

const shapes = (map: Record<string, ShapeGeometry>): ShapeLookup => ({ shape: (id) => map[id] });

describe('the references of a dimension (D6)', () => {
  const ref = (over: Partial<PointReference>): PointReference => ({ osnap: OsnapType.Endpoint, shape: 'a', subPart: 0, parameter: 0, point: [0, 0, 0], ...over });

  it('finds an endpoint again after the line moved, by the end it was made on', () => {
    const lookup = shapes({ a: { kind: 'line', a: [5, 5], b: [15, 5] } });
    expect(resolveReference(ref({ end: 0 }), lookup)).toEqual([5, 5]);
    expect(resolveReference(ref({ end: 1 }), lookup)).toEqual([15, 5]);
  });

  it('finds a polyline vertex by its segment, and a midpoint, centre and quadrant', () => {
    const lookup = shapes({
      p: { kind: 'polyline', points: [[0, 0], [10, 0], [10, 10]], closed: false },
      c: { kind: 'circle', center: [2, 3], radius: 4 },
    });
    expect(resolveReference(ref({ shape: 'p', subPart: 2, end: 1 }), lookup)).toEqual([10, 10]);
    expect(resolveReference(ref({ shape: 'p', subPart: 1, osnap: OsnapType.Midpoint }), lookup)).toEqual([5, 0]);
    expect(resolveReference(ref({ shape: 'c', osnap: OsnapType.Center }), lookup)).toEqual([2, 3]);
    const q = resolveReference(ref({ shape: 'c', osnap: OsnapType.Quadrant, point: [6, 3.1, 0] }), lookup);
    expect(q?.[0]).toBeCloseTo(6);
    expect(q?.[1]).toBeCloseTo(3);
  });

  it('finds an intersection of two shapes', () => {
    const lookup = shapes({ a: { kind: 'line', a: [0, 0], b: [10, 10] }, b: { kind: 'line', a: [0, 10], b: [10, 0] } });
    expect(resolveReference(ref({ osnap: OsnapType.Intersection, shape2: 'b' }), lookup)).toEqual([5, 5]);
  });

  it('gives null for a shape that is gone', () => {
    expect(resolveReference(ref({}), shapes({}))).toBeNull();
  });
});

describe('a linear dimension follows its shapes', () => {
  const d = linearData();
  it('moves the points and the dimension line when the shape moves', () => {
    const lookup = shapes({ a: { kind: 'line', a: [0, 2], b: [10, 5] } });
    const association = referencesFromPicks(
      [
        { point: [0, 0, 0], osnap: OsnapType.Endpoint, shape: 'a' },
        { point: [10, 0, 0], osnap: OsnapType.Endpoint, shape: 'a' },
      ],
      shapes({ a: { kind: 'line', a: [0, 0], b: [10, 0] } }),
    );
    expect(association.refs[0]?.end).toBe(0);
    expect(association.refs[1]?.end).toBe(1);
    const r = followShapes(d, association, lookup);
    expect(r.dimension.firstPoint).toEqual([0, 2, 0]);
    expect(r.dimension.secondPoint).toEqual([10, 5, 0]);
    expect(r.moved).toEqual([true, true]);
    // The dimension line (a horizontal one) keeps its distance across from the first point and follows the second along.
    expect(r.dimension.definitionPoint[1]).toBeCloseTo(3 + 2);
    expect(r.dimension.definitionPoint[0]).toBeCloseTo(10);
  });

  it('says which slots could not be found (the dimension is disassociated there)', () => {
    const association = referencesFromPicks([{ point: [0, 0, 0], osnap: OsnapType.Endpoint, shape: 'gone' }], shapes({}));
    const r = followShapes(d, association, shapes({}));
    expect(r.broken).toEqual([0]);
    expect(r.dimension).toEqual(d);
  });

  it('records the parameter of a nearest point', () => {
    const a = referencesFromPicks([{ point: [2.5, 0, 0], osnap: OsnapType.Nearest, shape: 'l' }], shapes({ l: { kind: 'line', a: [0, 0], b: [10, 0] } }));
    expect(a.refs[0]?.parameter).toBeCloseTo(0.25);
  });
});
