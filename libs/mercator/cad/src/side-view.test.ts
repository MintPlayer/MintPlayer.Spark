import { describe, expect, it } from 'vitest';
import { polyline3D } from './edits';
import { MText } from './generated/entities/text';
import { Circle, Line, Point } from './generated/entities/line';
import { LwPolyline, LwPolylineVertex } from './generated/entities/lwpolyline';
import { XY, XYZ } from './generated/math/points';
import { sideViewOf } from './side-view';

/** From (100, 200) to the north, so it looks to the west. */
const VIEW = { from: [100, 200], to: [100, 210], depth: 3 } as const;
const line = (a: XYZ, b: XYZ): Line => Object.assign(new Line(), { startPoint: a, endPoint: b });
const placesOf = (all: ReturnType<typeof sideViewOf>): number[][][] =>
  all!.map((one) => (one instanceof Line ? [one.startPoint, one.endPoint] : (one as LwPolyline).vertices.map(({ location }) => location)).map(({ x, y }) => [x, y].map((v) => Math.round(v * 1e6) / 1e6)));

describe('sideViewOf', () => {
  it('has the distance along the line and the height, and cuts at the line, the depth and the ends', () => {
    expect(placesOf(sideViewOf(line(new XYZ(99, 202, 5), new XYZ(99, 206, 7)), VIEW))).toEqual([[[2, 5], [6, 7]]]);
    // From 1 before the line to 5 behind it: 1/6 to 4/6 of it is seen.
    expect(placesOf(sideViewOf(line(new XYZ(101, 200, 0), new XYZ(95, 206, 6)), VIEW))).toEqual([[[1, 1], [4, 4]]]);
    expect(placesOf(sideViewOf(line(new XYZ(99, 195, 1), new XYZ(99, 215, 1)), VIEW))).toEqual([[[0, 1], [10, 1]]]);
    expect(sideViewOf(line(new XYZ(101, 202, 5), new XYZ(101, 206, 7)), VIEW)).toEqual([]);
    // Upright lines stay; a level one straight away from who looks is no more than a dot.
    expect(placesOf(sideViewOf(line(new XYZ(99, 202, 5), new XYZ(99, 202, 8)), VIEW))).toEqual([[[2, 5], [2, 8]]]);
    expect(sideViewOf(line(new XYZ(99, 202, 5), new XYZ(98, 202, 5)), VIEW)).toEqual([]);
  });

  it('keeps a polyline in one piece, or in as many as are seen', () => {
    const corners = [[99, 201, 1], [99, 203, 2], [101, 203, 2], [101, 205, 3], [99, 205, 3], [99, 207, 4]].map(([x, y, z]) => new XYZ(x, y, z));
    expect(placesOf(sideViewOf(polyline3D(corners, false), VIEW))).toEqual([[[1, 1], [3, 2]], [[5, 3], [7, 4]]]);
    const flat = new LwPolyline();
    flat.elevation = 12;
    flat.vertices = [[99, 201], [98, 203], [99, 206]].map(([x, y]) => new LwPolylineVertex(new XY(x, y)));
    expect(placesOf(sideViewOf(flat, VIEW))).toEqual([[[1, 12], [3, 12], [6, 12]]]);
  });

  it('shows a circle as the level line it is from the side, and a point; and says what it cannot show', () => {
    const circle = Object.assign(new Circle(), { center: new XYZ(98.5, 205, 4), radius: 1 });
    const along = placesOf(sideViewOf(circle, VIEW)).flat();
    expect(along.every(([, y]) => y === 4)).toBe(true);
    expect(Math.min(...along.map(([x]) => x))).toBeCloseTo(4, 2);
    expect(Math.max(...along.map(([x]) => x))).toBeCloseTo(6, 2);
    const [point] = sideViewOf(Object.assign(new Point(), { location: new XYZ(98, 204, 7) }), VIEW)! as Point[];
    expect([point.location.x, point.location.y, point.location.z]).toEqual([4, 7, 0]);
    expect(sideViewOf(new MText(), VIEW)).toBeNull();
  });
});
