import { CadDocument, Circle, Line, XYZ } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { buffersOfSpace, drawPiece, measureOf } from './piece';
import { contentOf } from './test-content';

const line = (x: number, y: number, z: number): Line => {
  const made = new Line();
  made.startPoint = new XYZ(x, y, z);
  made.endPoint = new XYZ(x + 1, y, z);
  return made;
};

const X = 152_000;
const Y = 171_000;

describe('a piece of a drawing', () => {
  const context = new DrawContext(new CadDocument());

  it('counts from where most of it is, and one stray does not make the rest coarse', () => {
    const near = Array.from({ length: 200 }, (_, i) => line(X + (i % 20), Y + Math.floor(i / 20), 40));
    const alone = measureOf(near, context);
    const { origin, tolerance } = measureOf([...near, line(9e9, 9e9, 0)], context);
    expect(Math.abs(origin[0] - X)).toBeLessThan(21);
    expect(Math.abs(origin[1] - Y)).toBeLessThan(11);
    expect(tolerance).toBeLessThan(alone.tolerance * 1.5);
  });

  it('has a measure when there is nothing in it', () => {
    expect(measureOf([], context).tolerance).toBeGreaterThan(0);
    expect(drawPiece([], context)).toMatchObject({ bounds: null, layers: [] });
  });

  it('draws a circle round enough for its size', () => {
    const circle = new Circle();
    circle.center = new XYZ(X, Y, 12);
    circle.radius = 0.25;
    const { bounds, layers } = drawPiece([circle], context);
    expect(bounds!.min[2]).toBe(12);
    expect(layers[0].lines!.positions.length / 6).toBeGreaterThan(64);
  });

  it('hands over every buffer once', () => {
    const content = contentOf([0, 0, 0], 3);
    const [{ lines }] = content.layers;
    const wash = { positions: new Float32Array(9), colors: new Uint8Array(9), indices: new Uint32Array(3), alpha: 0.35 };
    const buffers = buffersOfSpace({ ...content, layers: [{ layer: 0, top: 0, lines, points: lines, washes: [wash] }] });
    expect(new Set(buffers).size).toBe(buffers.length);
    expect(new Set(buffers)).toEqual(new Set([content.heights.buffer, lines!.positions.buffer, lines!.colors.buffer, wash.positions.buffer, wash.colors.buffer, wash.indices.buffer]));
  });
});
