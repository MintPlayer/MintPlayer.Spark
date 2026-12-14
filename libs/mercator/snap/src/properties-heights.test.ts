import { Arc, Circle, Insert, Layer, Line, LwPolyline, LwPolylineVertex, MText, Point, polyline3D, Polyline2D, TextEntity, Vertex2D, XY, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { applyProperties, EMPTY_ROWS, matchesQuery, QUICK_SELECT_TYPES, quickSelectProperties, selectionProperties, type PropertyRow, type PropertyTables } from './properties';

// The height rows (docs/mercator_leftovers_PRD.md D27, D9, D11): every shape shows its height, 0 shows as empty, and an
// empty value is no height.

const layer = new Layer('0');
const tables: PropertyTables = { layer: () => layer, lineType: () => null };

const row = (rows: PropertyRow[], key: string): PropertyRow => {
  const found = rows.find((r) => r.key === key);
  if (found === undefined) throw new Error(`no row ${key}`);
  return found;
};

const line = (z0: number, z1: number): Line => {
  const l = new Line();
  l.startPoint = new XYZ(0, 0, z0);
  l.endPoint = new XYZ(10, 0, z1);
  return l;
};

const flat = (elevation: number, down = false): LwPolyline => {
  const p = new LwPolyline();
  p.vertices = [[0, 0], [2, 0], [2, 2]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
  p.elevation = elevation;
  if (down) p.normal = new XYZ(0, 0, -1);
  return p;
};

describe('a line', () => {
  it('has a start and an end height, empty at 0, and a slope in percent', () => {
    const rows = selectionProperties([line(10, 11)]);
    expect([row(rows, 'startHeight').value, row(rows, 'endHeight').value]).toEqual([10, 11]);
    expect(row(rows, 'slope')).toMatchObject({ readOnly: true, kind: 'number' });
    expect(row(rows, 'slope').value as number).toBeCloseTo(10);
    expect([row(selectionProperties([line(0, 11)]), 'startHeight').value, row(selectionProperties([line(0, 11)]), 'slope').value]).toEqual(['', '']);
    expect(row(selectionProperties([line(10, 0)]), 'slope').value).toBe('');
  });

  it('has no slope when its ends lie above each other', () => {
    const l = line(1, 2);
    l.endPoint = new XYZ(0, 0, 2);
    expect(row(selectionProperties([l]), 'slope').value).toBe('');
  });

  it('takes a typed height for either end, an empty one for none, and refuses the slope', () => {
    const l = line(1, 2);
    expect(applyProperties(l, [{ key: 'startHeight', value: 5 }, { key: 'endHeight', value: '' }], tables)).toEqual([]);
    expect([l.startPoint.z, l.endPoint.z]).toEqual([5, 0]);
    expect(applyProperties(l, [{ key: 'slope', value: 3 }], tables)).toEqual(['slope']);
    expect(applyProperties(l, [{ key: 'startHeight', value: Number.NaN }], tables)).toEqual(['startHeight']);
  });
});

describe('the shapes with one height', () => {
  it('an arc, a circle, an ellipse, a text and a block have heightZ, and the text keeps its own height', () => {
    const arc = new Arc();
    const circle = new Circle();
    const text = new TextEntity();
    const mtext = new MText();
    const insert = new Insert();
    for (const shape of [arc, circle, text, mtext, insert]) {
      expect(row(selectionProperties([shape]), 'heightZ')).toMatchObject({ value: '', readOnly: false });
      expect(applyProperties(shape, [{ key: 'heightZ', value: 4 }], tables)).toEqual([]);
      expect(row(selectionProperties([shape]), 'heightZ').value).toBe(4);
    }
    expect(applyProperties(text, [{ key: 'height', value: 2 }], tables)).toEqual([]);
    expect([text.height, text.insertPoint.z]).toEqual([2, 4]);
    applyProperties(circle, [{ key: 'heightZ', value: '' }], tables);
    expect(circle.center.z).toBe(0);
  });

  it('turns the sign for a plane that faces down', () => {
    const circle = new Circle();
    circle.normal = new XYZ(0, 0, -1);
    applyProperties(circle, [{ key: 'heightZ', value: 3 }], tables);
    expect(circle.center.z).toBe(-3);
    expect(row(selectionProperties([circle]), 'heightZ').value).toBe(3);
  });

  it('a point keeps pointHeight and gets no second row', () => {
    const rows = selectionProperties([Object.assign(new Point(), { location: new XYZ(1, 2, 5) })]);
    expect(row(rows, 'pointHeight').value).toBe(5);
    expect(rows.some((r) => r.key === 'heightZ')).toBe(false);
  });
});

describe('a polyline', () => {
  it('shows its elevation empty at 0, and takes an empty value', () => {
    const p = flat(0);
    expect(row(selectionProperties([p]), 'elevation').value).toBe('');
    expect(applyProperties(p, [{ key: 'elevation', value: 7 }], tables)).toEqual([]);
    expect(p.elevation).toBe(7);
    expect(applyProperties(p, [{ key: 'elevation', value: '' }], tables)).toEqual([]);
    expect(p.elevation).toBe(0);
  });

  it('turns the sign for a normal along -Z', () => {
    const p = flat(-6, true);
    expect(row(selectionProperties([p]), 'elevation').value).toBe(6);
    applyProperties(p, [{ key: 'elevation', value: 2 }], tables);
    expect(p.elevation).toBe(-2);
  });

  it('a 2D one sets the height of its vertices too', () => {
    const p = new Polyline2D();
    p.vertices = [new XYZ(0, 0, 0), new XYZ(1, 0, 0)].map((location) => Object.assign(new Vertex2D(), { location }));
    applyProperties(p, [{ key: 'elevation', value: 4 }], tables);
    expect([p.elevation, ...p.vertices.map((v) => v.location.z)]).toEqual([4, 4, 4]);
    expect(row(selectionProperties([p]), 'elevation').value).toBe(4);
  });

  it('a 3D one has closed, length and area, as its own entry, and no height row', () => {
    const p = polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2), new XYZ(4, 3, 3)], false);
    const rows = selectionProperties([p]);
    expect(row(rows, 'type').value).toBe('POLYLINE');
    expect(row(rows, 'closed')).toMatchObject({ value: false, readOnly: false });
    expect(row(rows, 'length')).toMatchObject({ readOnly: true });
    expect(row(rows, 'length').value as number).toBeCloseTo(7);
    expect(row(rows, 'area')).toMatchObject({ readOnly: true });
    expect(rows.some((r) => r.key === 'elevation' || r.key === 'heightZ')).toBe(false);
    expect(applyProperties(p, [{ key: 'closed', value: true }], tables)).toEqual([]);
    expect(p.isClosed()).toBe(true);
    expect(row(selectionProperties([p]), 'length').value as number).toBeCloseTo(12);
    applyProperties(p, [{ key: 'closed', value: false }], tables);
    expect(p.isClosed()).toBe(false);
  });

  it('several 3D polylines show the rows they share', () => {
    const a = polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2)], false);
    const b = polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2)], true);
    expect(row(selectionProperties([a, b]), 'closed')).toMatchObject({ varies: true, value: null });
    expect(row(selectionProperties([a, a]), 'length').varies).toBe(false);
  });

  it('is one type for quick select, with the rows of both its kinds', () => {
    expect(QUICK_SELECT_TYPES.filter((type) => type === 'POLYLINE')).toHaveLength(1);
    const keys = quickSelectProperties('POLYLINE').map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(['closed', 'length', 'area', 'elevation']));
    expect(new Set(keys).size).toBe(keys.length);
    const p = polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2)], false);
    expect(matchesQuery(p, { type: 'POLYLINE', property: 'length', operator: 'greater', value: '3' })).toBe(true);
    expect(matchesQuery(p, { type: 'POLYLINE', property: 'closed', operator: 'equals', value: 'true' })).toBe(false);
  });
});

describe('what can be typed (leftovers PRD D9)', () => {
  it('holds every calculated row read-only', () => {
    const calculated = ['length', 'angle', 'slope', 'area', 'circumference', 'arcLength', 'majorRadius', 'minorRadius'];
    const shapes = [line(1, 2), new Arc(), new Circle(), flat(0), polyline3D([new XYZ(0, 0, 1), new XYZ(4, 0, 2), new XYZ(4, 3, 3)], true)];
    for (const shape of shapes) {
      for (const r of selectionProperties([shape])) {
        if (calculated.includes(r.key)) expect(r, `${shape.objectName()} ${r.key}`).toMatchObject({ readOnly: true });
      }
    }
  });

  it('lets an empty value stand for no height', () => {
    for (const key of ['heightZ', 'startHeight', 'endHeight', 'elevation']) expect(EMPTY_ROWS.has(key)).toBe(true);
  });
});
