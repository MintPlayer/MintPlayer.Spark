import { HandleSeed, lineMarkOf, LwPolyline, LwPolylineVertex, numberParts, Polyline3D, polyline3D, setLineMark, XY, XYZ } from '@mintplayer/mercator-cad';
import { cutParallelToArea, dividedRings, type ParcelCorner } from '@mintplayer/mercator-survey';
import { describe, expect, it } from 'vitest';
import { divideShape as divide, type ParcelShape } from './parcel-shapes';
import { linksOf, setLinks } from './nodes';
import { heightsOf, isLevel } from './heights';

const divideShape = (rings: Parameters<typeof divide>[0], make: (index: number) => LwPolyline): LwPolyline[] => divide(rings, make) as LwPolyline[];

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

describe('the shapes of a divided 3D parcel (D32 of the leftovers PRD)', () => {
  // The parcel slopes from 10 at the bottom (y = Y) to 14 at the top: the heights of the corners.
  const HEIGHTS = [10, 10, 14, 14];

  function solidParcel(): Polyline3D {
    const polyline = polyline3D(
      CORNERS.map((c, i) => new XYZ(c.x, c.y, HEIGHTS[i])),
      true,
    );
    polyline.handle = 0x40;
    numberParts(polyline, new HandleSeed(0x400));
    setLinks(polyline, new Map([[0, { node: 'H2A', at: [X, Y] }], [2, { node: 'J3C', at: [X + 20, Y + 10] }]]));
    setLineMark(polyline, { code: 'h', form: '4c', beside: null });
    return polyline;
  }

  const shapes = (): Polyline3D[] => divide(rings(), () => solidParcel()) as Polyline3D[];
  const corners = (shape: Polyline3D) => shape.vertices.map((v) => [v.location.x - X, v.location.y - Y, v.location.z] as const);

  it('gives 3D polylines, whose corners that stay keep their height', () => {
    const [first, second] = shapes();
    expect(first).toBeInstanceOf(Polyline3D);
    expect(first.isClosed()).toBe(true);
    expect(first.vertices).toHaveLength(4);
    const bottom = corners(first).filter(([, y]) => y === 0);
    expect(bottom.map(([x, , z]) => [x, z])).toEqual(expect.arrayContaining([[0, 10], [20, 10]]));
    expect(corners(second).find(([x, y]) => x === 20 && y === 10)?.[2]).toBe(14);
  });

  it('puts a corner that the dividing line made on the slope of the side it cuts', () => {
    const [first, second] = shapes();
    // The line is parallel to the bottom side, at 4 above it: the sides on the left and right slope from 10 to 14 over 10, so 4 above is 11.6.
    for (const shape of [first, second]) {
      const made = corners(shape).filter(([, y]) => Math.abs(y - 4) < 1e-9);
      expect(made).toHaveLength(2);
      for (const [, , z] of made) expect(z).toBeCloseTo(11.6, 9);
    }
  });

  it('keeps the handles of the corners that are there, and leaves the others to be numbered', () => {
    const [first, second] = shapes();
    expect(first.handle).toBe(0x40);
    expect(first.vertices.every((v) => v.handle !== 0 && v.owner === first)).toBe(true);
    numberParts(second, new HandleSeed(0x900));
    expect(second.vertices.every((v) => v.handle !== 0)).toBe(true);
    expect(isLevel(first.vertices.map((v) => v.location.z))).toBe(false);
    // Along its right side the piece has the slope of the parcel's side.
    expect(heightsOf(first)([X + 20, Y + 2])).toBeCloseTo(10.8, 9);
  });

  it('keeps the links of the corners that stay, as it does for a flat one, and the mark on the first', () => {
    const [first, second] = shapes();
    const linked = (shape: Polyline3D) => [...linksOf(shape)].map(([index, link]) => ({ corner: corners(shape)[index].slice(0, 2), node: link.node }));
    expect(linked(first)).toEqual([{ corner: [0, 0], node: 'H2A' }]);
    expect(linked(second)).toEqual([{ corner: [20, 10], node: 'J3C' }]);
    expect(lineMarkOf(first)).toMatchObject({ code: 'h' });
    expect(lineMarkOf(second)).toBeNull();
  });

  it('accepts either kind as a parcel', () => {
    const kinds: ParcelShape[] = [solidParcel(), parcel()];
    expect(kinds.map((kind) => kind.constructor)).toEqual([Polyline3D, LwPolyline]);
  });
});
