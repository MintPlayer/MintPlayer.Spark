import { lineMarkOf, LwPolyline, LwPolylineVertex, setLineMark, XY } from '@mintplayer/mercator-cad';
import { cutParallelToArea, dividedRings, type ParcelCorner } from '@mintplayer/mercator-survey';
import { describe, expect, it } from 'vitest';
import { divideShape } from './parcel-shapes';
import { linksOf, setLinks } from './nodes';

// What a divided parcel becomes (surveying PRD D23): invented coordinates at Lambert magnitudes.

const X = 150_000;
const Y = 170_000;
const CORNERS: ParcelCorner[] = [
  { x: X, y: Y, bulge: 0 },
  { x: X + 20, y: Y, bulge: 0 },
  { x: X + 20, y: Y + 10, bulge: 0 },
  { x: X, y: Y + 10, bulge: 0 },
];

function parcel(): LwPolyline {
  const polyline = new LwPolyline();
  polyline.vertices = CORNERS.map((c) => {
    const vertex = new LwPolylineVertex(new XY(c.x, c.y));
    vertex.bulge = c.bulge;
    return vertex;
  });
  polyline.isClosed = true;
  // Two corners are on survey points, and the top right one is shared with another shape's node.
  setLinks(
    polyline,
    new Map([
      [0, { node: 'H2A', at: [X, Y] }],
      [1, { node: 'H2B', at: [X + 20, Y] }],
      [2, { node: 'J3C', at: [X + 20, Y + 10] }],
    ]),
  );
  setLineMark(polyline, { code: 'h', form: '4c', beside: null });
  return polyline;
}

const rings = () => {
  const result = cutParallelToArea(CORNERS, 0, 80);
  if (!result.ok) throw new Error('refused');
  return dividedRings(CORNERS, [result.cut.cutOff, result.cut.rest]);
};

describe('the shapes of a divided parcel (D23)', () => {
  it('gives a closed polyline to every ring, the first being the parcel itself', () => {
    let made = 0;
    const shapes = divideShape(rings(), () => {
      made++;
      return parcel();
    });
    expect(shapes).toHaveLength(2);
    expect(made).toBe(2);
    for (const shape of shapes) {
      expect(shape.isClosed).toBe(true);
      expect(shape.vertices).toHaveLength(4);
    }
    const [, ymax] = [0, Math.max(...shapes[0].vertices.map((v) => v.location.y))];
    expect(ymax - Y).toBeCloseTo(4, 9);
  });

  it('keeps the links of the corners that stay, and leaves the corners the line made free', () => {
    const [first, second] = divideShape(rings(), () => parcel());
    // The cut-off part keeps the bottom corners (points 2A and 2B); the two corners on the line are new.
    const at = (shape: LwPolyline) => shape.vertices.map((v) => [v.location.x - X, v.location.y - Y] as const);
    const linked = (shape: LwPolyline) => [...linksOf(shape)].map(([index, link]) => ({ corner: at(shape)[index], node: link.node }));
    expect(linked(first)).toEqual(expect.arrayContaining([{ corner: [0, 0], node: 'H2A' }, { corner: [20, 0], node: 'H2B' }]));
    expect(linksOf(first).size).toBe(2);
    // The rest keeps the top right corner's shared node.
    expect(linked(second)).toEqual([{ corner: [20, 10], node: 'J3C' }]);
  });

  it('keeps the mark of a coded line on the first, and takes it from the others', () => {
    const [first, second] = divideShape(rings(), () => parcel());
    expect(lineMarkOf(first)).toMatchObject({ code: 'h' });
    expect(lineMarkOf(second)).toBeNull();
  });

  it('keeps the bulge of a side that stays', () => {
    const arched = [...CORNERS];
    arched[2] = { ...arched[2], bulge: 0.5 };
    const result = cutParallelToArea(arched, 0, 50);
    if (!result.ok) throw new Error('refused');
    const shapes = divideShape(dividedRings(arched, [result.cut.cutOff, result.cut.rest]), () => parcel());
    expect(shapes[1].vertices.some((v) => Math.abs(v.bulge - 0.5) < 1e-9)).toBe(true);
  });

  it('makes nothing of no rings', () => {
    expect(divideShape([], () => parcel())).toEqual([]);
  });
});
