import { Circle, Layer, Line, Point, STYLE_APP, writeKeyValues, XYZ } from '@mintplayer/mercator-cad';
import { describe, expect, it } from 'vitest';
import { draftOfEntity, styleDrawingData, styleShapeOf } from './style-drawing-data';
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
});
