import { combineShapes, type CombinedShape } from './combine';
import { arcOf, reversePolyline, segmentsOf, type Polyline } from './curves';
import { polylineArea, type PolylineVertex } from './geometry';

// D38 of docs/mercator_command_ui_PRD.md. Every case runs at survey coordinates, 10⁵ m from the origin.

const E = 152_000;
const N = 168_000;
const shape = (...points: readonly (readonly [number, number, number?])[]): Polyline => ({ vertices: points.map(([x, y, bulge]) => [E + x, N + y, bulge ?? 0] as PolylineVertex), closed: true });
const box = (x: number, y: number, w: number, h: number): Polyline => shape([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
const circle = (x: number, y: number, r: number): Polyline => shape([x + r, y, 1], [x - r, y, 1]);

const areaOf = ({ polyline }: CombinedShape): number => polylineArea(polyline.vertices.map(([x, y, b]) => [x - E, y - N, b] as PolylineVertex));
const areas = (result: CombinedShape[] | null): number[] => (result ?? []).map(areaOf).sort((a, b) => b - a);
const corners = ({ polyline }: CombinedShape): string[] => polyline.vertices.map(([x, y]) => `${+(x - E).toFixed(4)},${+(y - N).toFixed(4)}`).sort();
const arcs = ({ polyline }: CombinedShape): number => segmentsOf(polyline.vertices, true).filter((s) => arcOf(s) !== null).length;

function expectAreas(result: CombinedShape[] | null, ...expected: number[]): CombinedShape[] {
  expect(result).not.toBeNull();
  const found = areas(result);
  expect(found).toHaveLength(expected.length);
  found.forEach((area, i) => expect(area).toBeCloseTo(expected[i], 4));
  return result!;
}

describe('combineShapes', () => {
  it('joins two boxes that cross into one edge', () => {
    const [one] = expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(5, 5, 10, 10)]), 175);
    expect(corners(one)).toEqual(['0,0', '0,10', '10,0', '10,5', '15,15', '15,5', '5,10', '5,15']);
    expect(one).toMatchObject({ from: 0, same: false });
  });

  it('takes away and keeps what two shapes have in common', () => {
    expectAreas(combineShapes('subtract', [box(0, 0, 10, 10)], [box(5, 5, 10, 10)]), 75);
    expectAreas(combineShapes('intersect', [box(0, 0, 10, 10), box(5, 5, 10, 10)]), 25);
    // Three at once: what all of them cover.
    expectAreas(combineShapes('intersect', [box(0, 0, 10, 10), box(5, 5, 10, 10), box(0, 0, 7, 7)]), 4);
  });

  it('does not mind which way round a shape was drawn', () => {
    const [a, b] = [box(0, 0, 10, 10), box(5, 5, 10, 10)];
    for (const first of [a, reversePolyline(a)]) {
      for (const second of [b, reversePolyline(b)]) {
        expectAreas(combineShapes('union', [first, second]), 175);
        expectAreas(combineShapes('subtract', [first], [second]), 75);
      }
    }
  });

  it('makes one edge of shapes side by side, without the corners they shared', () => {
    const [one] = expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(10, 0, 10, 10)]), 200);
    expect(corners(one)).toEqual(['0,0', '0,10', '20,0', '20,10']);
    // Half-way along the side: the two corners there are real ones.
    const [step] = expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(10, 5, 10, 10)]), 200);
    expect(step.polyline.vertices).toHaveLength(8);
    // Survey coordinates are a hair off each other.
    expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(10 + 4e-7, 0, 10, 10)]), 200);
  });

  it('keeps a corner on a straight side that a shape had itself', () => {
    const [one] = expectAreas(combineShapes('union', [shape([0, 0], [4, 0], [10, 0], [10, 10], [0, 10]), box(5, 5, 10, 10)]), 175);
    expect(corners(one)).toContain('4,0');
  });

  it('keeps arcs arcs', () => {
    // A tab with a round end: half of the circle is left, as one arc.
    const [tab] = expectAreas(combineShapes('union', [box(0, 0, 10, 4), circle(10, 2, 2)]), 40 + 2 * Math.PI);
    expect(arcs(tab)).toBe(1);
    expect(tab.polyline.vertices).toHaveLength(4);
    const [notched] = expectAreas(combineShapes('subtract', [box(0, 0, 10, 4)], [circle(10, 2, 1)]), 40 - Math.PI / 2);
    expect(arcs(notched)).toBeGreaterThan(0);
    const lens = 2 * Math.acos(0.5) - Math.sqrt(3) / 2;
    expectAreas(combineShapes('intersect', [circle(0, 0, 1), circle(1, 0, 1)]), lens);
    expectAreas(combineShapes('union', [circle(0, 0, 1), circle(1, 0, 1)]), 2 * Math.PI - lens);
  });

  it('cuts a hole, which runs the other way round and belongs to the shape it is in', () => {
    const result = expectAreas(combineShapes('subtract', [box(50, 0, 5, 5), box(0, 0, 10, 10)], [circle(5, 5, 2)]), 100, 25, -4 * Math.PI);
    expect(result.find((one) => areaOf(one) < 0)).toMatchObject({ from: 1, same: false });
    expect(result.filter((one) => one.same).map((one) => one.from)).toEqual([0, 1]);
  });

  it('leaves shapes that do not meet as they were', () => {
    const [a, b] = [box(0, 0, 10, 10), circle(50, 50, 5)];
    expect(combineShapes('union', [a, b])).toEqual([{ polyline: a, from: 0, same: true }, { polyline: b, from: 1, same: true }]);
    expect(combineShapes('intersect', [a, b])).toEqual([]);
    expect(combineShapes('subtract', [a], [b])).toEqual([{ polyline: a, from: 0, same: true }]);
    expect(combineShapes('subtract', [b], [box(0, 0, 100, 100)])).toEqual([]);
  });

  it('takes in a shape that lies inside another, and one drawn twice', () => {
    expect(combineShapes('union', [box(0, 0, 10, 10), circle(5, 5, 2)])).toMatchObject([{ from: 0, same: true }]);
    expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(0, 0, 10, 10)]), 100);
    expectAreas(combineShapes('intersect', [circle(0, 0, 5), circle(0, 0, 5)]), 25 * Math.PI);
    expectAreas(combineShapes('subtract', [box(0, 0, 10, 10)], [box(0, 0, 10, 10)]));
  });

  it('keeps shapes that only touch in a corner apart, and follows a line into the arc it touches', () => {
    expectAreas(combineShapes('union', [box(0, 0, 10, 10), box(10, 10, 5, 5)]), 100, 25);
    // The circle touches the box's top side: one place in common, and no edge.
    expectAreas(combineShapes('union', [box(0, 0, 10, 10), circle(5, 12, 2)]), 100, 4 * Math.PI);
    // A circle against a side from the inside: what is cut away hangs on the edge by one place.
    const cut = combineShapes('subtract', [box(0, 0, 10, 10)], [circle(5, 8, 2)]);
    expect(cut).not.toBeNull();
    expect(areas(cut).reduce((sum, area) => sum + area, 0)).toBeCloseTo(100 - 4 * Math.PI, 4);
  });

  it('joins four bars into a frame with its window', () => {
    const frame = combineShapes('union', [box(0, 0, 20, 2), box(0, 18, 20, 2), box(0, 0, 2, 20), box(18, 0, 2, 20)]);
    const result = expectAreas(frame, 400, -256);
    expect(result.map((one) => one.polyline.vertices.length)).toEqual([4, 4]);
  });

  it('joins a row of many shapes', () => {
    const row = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? box(i * 3, 0, 4, 4) : circle(i * 3 + 2, 2, 2)));
    const result = combineShapes('union', row);
    expect(result).toHaveLength(1);
    expect(areaOf(result![0])).toBeGreaterThan(600);
  });
});
