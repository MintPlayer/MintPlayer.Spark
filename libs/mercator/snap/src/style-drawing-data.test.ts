import { Circle, Hatch, Layer, Line, Point, Solid, STYLE_APP, writeKeyValues, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { draftOfEntity, styleDrawingData, styleShapeOf } from './style-drawing-data';
import { fillEntity } from './style-item-command';
import { styleItems } from './styles-library';

// A style drawing read from its entities (styles PRD D23, M3).

const layer = (name: string, handle: number): Layer => {
  const made = new Layer(name);
  made.handle = handle;
  return made;
};

const point = (on: Layer, x: number, y: number, role?: string): Point => {
  const made = new Point();
  made.location = new XYZ(x, y, 0);
  made.layer = on;
  made.handle = 1000 + Math.round(x * 7 + y);
  if (role !== undefined) writeKeyValues(made, STYLE_APP, { role });
  return made;
};

describe('a style drawing from its entities', () => {
  const tree = layer('Tree', 0x2a);

  it('reads shapes with their layer and a POINT\'s role', () => {
    const shape = styleShapeOf(point(tree, 1, 2, 'hotspot'))!;
    expect(shape).toMatchObject({ layer: '2A', role: 'hotspot', draft: { kind: 'point', at: [1, 2] } });
    expect(shape.byLayer).toEqual({ color: true, lineType: true, lineWeight: true });
  });

  it('turns lines and circles into drafts, and leaves a layerless entity out', () => {
    const line = new Line();
    line.startPoint = new XYZ(0, 0, 0);
    line.endPoint = new XYZ(3, 4, 0);
    expect(draftOfEntity(line)).toEqual({ kind: 'line', from: [0, 0], to: [3, 4] });
    const circle = new Circle();
    circle.radius = 2;
    expect(draftOfEntity(circle)).toMatchObject({ kind: 'circle', radius: 2 });
    expect(styleShapeOf(circle)).toBeNull();
  });

  it('lists an item with one hotspot as valid, and one without as invalid', () => {
    const settings = new Map<string, string | number | boolean>([['kind', 'symbol']]);
    const line = new Line();
    line.layer = tree;
    line.handle = 5;
    line.endPoint = new XYZ(1, 0, 0);
    const good = styleDrawingData('d', 'Survey', 'v1', [{ handle: '2A', name: 'Tree', settings }], [point(tree, 0, 0, 'hotspot'), line]);
    expect(styleItems(good)[0].invalid).toBeNull();
    const bad = styleDrawingData('d', 'Survey', 'v1', [{ handle: '2A', name: 'Tree', settings }], [line]);
    expect(styleItems(bad)[0].invalid).toBe('noHotspot');
    const two = styleDrawingData('d', 'Survey', 'v1', [{ handle: '2A', name: 'Tree', settings }], [point(tree, 0, 0, 'hotspot'), point(tree, 1, 0, 'hotspot'), line]);
    expect(styleItems(two)[0].invalid).toBe('manyHotspots');
  });

  it('reads a SOLID as its outline, so a filled symbol drawn with SOLIDs is listed', () => {
    // A SOLID's corners go 1, 2, 4, 3 round its outline (the third and fourth are swapped against drawing order).
    const solid = new Solid();
    solid.firstCorner = new XYZ(0, 0, 0);
    solid.secondCorner = new XYZ(2, 0, 0);
    solid.thirdCorner = new XYZ(0, 2, 0);
    solid.fourthCorner = new XYZ(2, 2, 0);
    expect(draftOfEntity(solid)).toEqual({ kind: 'polyline', vertices: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], closed: true });
    // A triangle repeats its third corner as its fourth: three vertices.
    const triangle = new Solid();
    triangle.firstCorner = new XYZ(0, 0, 0);
    triangle.secondCorner = new XYZ(2, 0, 0);
    triangle.thirdCorner = new XYZ(1, 2, 0);
    triangle.fourthCorner = new XYZ(1, 2, 0);
    expect(draftOfEntity(triangle)).toEqual({ kind: 'polyline', vertices: [[0, 0, 0], [2, 0, 0], [1, 2, 0]], closed: true });

    // The starter's "Round", "Square" and "Triangle filled" are SOLIDs alone (found in the browser, 2026-12-07).
    solid.layer = tree;
    solid.handle = 6;
    const settings = new Map<string, string | number | boolean>([['kind', 'symbol']]);
    const filled = styleDrawingData('d', 'Survey', 'v1', [{ handle: '2A', name: 'Tree', settings }], [point(tree, 1, 1, 'hotspot'), solid]);
    expect(styleItems(filled)[0].invalid).toBeNull();
  });

  it("reads an imported fill's solid HATCH as its outer ring, closed, and gives it back from the seed it was made from", () => {
    const hatch = fillEntity({ kind: 'fill', rings: [[[0, 0], [3, 0], [3, 2]], [[1, 0.5], [2, 0.5], [2, 1]]] });
    expect(hatch.isSolid).toBe(true);
    expect(hatch.paths).toHaveLength(2);
    expect(draftOfEntity(hatch)).toEqual({ kind: 'polyline', vertices: [[0, 0, 0], [3, 0, 0], [3, 2, 0]], closed: true });
    expect(draftOfEntity(new Hatch())).toBeNull();
  });
});
