import {
  arcBounds,
  arcThrough,
  bulgeOf,
  bulgeToArc,
  ccwSweep,
  circleIntersections,
  lineCircleIntersections,
  lineIntersection,
  offsetSegment,
  parallelThrough,
  polylineArea,
  polylineLength,
  segmentIntersection,
  tangentArc,
} from './geometry';
import type { PolylineVertex } from './model';

const close = (actual: readonly number[], expected: readonly number[], digits = 9) =>
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));

describe('bulges', () => {
  it('turns a quarter bulge into the unit arc it is', () => {
    const arc = bulgeToArc([1, 0], [0, 1], Math.tan(Math.PI / 8))!;
    close(arc.center, [0, 0]);
    expect(arc.radius).toBeCloseTo(1, 12);
    expect(arc.ccw).toBe(true);
    expect(ccwSweep(arc.start, arc.end)).toBeCloseTo(Math.PI / 2, 12);
  });

  it('puts a negative bulge clockwise, on the other side', () => {
    const arc = bulgeToArc([1, 0], [0, 1], -Math.tan(Math.PI / 8))!;
    close(arc.center, [1, 1]);
    expect(arc.ccw).toBe(false);
  });

  it('makes a semicircle from a bulge of 1 and round-trips the sweep', () => {
    const arc = bulgeToArc([0, 0], [2, 0], 1)!;
    close(arc.center, [1, 0]);
    expect(bulgeOf(ccwSweep(arc.start, arc.end))).toBeCloseTo(1, 12);
    expect(bulgeToArc([0, 0], [2, 0], 0)).toBeNull();
  });
});

describe('arcs', () => {
  it('finds the arc through three points and its direction', () => {
    const ccw = arcThrough([1, 0], [0, 1], [-1, 0])!;
    close(ccw.center, [0, 0]);
    expect(ccw.ccw).toBe(true);
    expect(ccwSweep(ccw.start, ccw.end)).toBeCloseTo(Math.PI, 12);
    expect(arcThrough([-1, 0], [0, 1], [1, 0])!.ccw).toBe(false);
    expect(arcThrough([0, 0], [1, 1], [2, 2])).toBeNull();
  });

  it('continues a line tangentially', () => {
    // Leaving (0,0) eastwards and ending at (1,1): the quarter circle about (0,1), turning left.
    const arc = tangentArc([0, 0], [1, 0], [1, 1])!;
    close(arc.center, [0, 1]);
    expect(arc.radius).toBeCloseTo(1, 12);
    expect(arc.ccw).toBe(true);
    const right = tangentArc([0, 0], [1, 0], [1, -1])!;
    close(right.center, [0, -1]);
    expect(right.ccw).toBe(false);
    expect(tangentArc([0, 0], [1, 0], [5, 0])).toBeNull();
  });

  it('bounds an arc by the quadrant points it passes', () => {
    const [min, max] = arcBounds({ center: [10, 10], radius: 2, start: -Math.PI / 4, end: Math.PI / 4 + Math.PI });
    close(min, [10 - 2, 10 - Math.SQRT2]);
    close(max, [12, 12]);
  });
});

describe('lines', () => {
  it('moves a segment parallel through a point at Lambert 72 coordinates', () => {
    const [a, b] = parallelThrough([150000.0, 170000.0], [150010.0, 170000.0], [150003.0, 170002.5]);
    close(a, [150000.0, 170002.5]);
    close(b, [150010.0, 170002.5]);
  });

  it('offsets to the left for a positive distance', () => {
    const [a, b] = offsetSegment([0, 0], [10, 0], 2);
    close(a, [0, 2]);
    close(b, [10, 2]);
  });

  it('intersects lines, segments and circles', () => {
    close(lineIntersection([0, 0], [1, 1], [0, 1], [1, 0])!, [0.5, 0.5]);
    expect(lineIntersection([0, 0], [1, 0], [0, 1], [1, 1])).toBeNull();
    expect(segmentIntersection([0, 0], [1, 0], [2, -1], [2, 1])).toBeNull();
    close(segmentIntersection([0, 0], [4, 0], [2, -1], [2, 1])!, [2, 0]);
    const line = lineCircleIntersections([-5, 0], [5, 0], [0, 0], 3);
    close(line[0], [-3, 0]);
    close(line[1], [3, 0]);
    expect(circleIntersections([0, 0], 1, [3, 0], 1)).toEqual([]);
    const touching = circleIntersections([0, 0], 1, [2, 0], 1);
    expect(touching).toHaveLength(1);
    close(touching[0], [1, 0]);
  });
});

describe('polylines', () => {
  const square: PolylineVertex[] = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 2, 0],
    [0, 2, 0],
  ];

  it('measures length and signed area', () => {
    expect(polylineLength(square, true)).toBeCloseTo(8, 12);
    expect(polylineArea(square)).toBeCloseTo(4, 12);
    expect(polylineArea([...square].reverse())).toBeCloseTo(-4, 12);
  });

  it('counts the circular segment of a bulged side', () => {
    // A 2x2 square, run counter-clockwise, whose bottom side is a semicircle. A positive (counter-clockwise) bulge lies
    // right of its direction, so outside this square: the area grows by half a circle of radius 1. A negative one
    // bites the same half circle out.
    const bulged = (bulge: number): PolylineVertex[] => [
      [0, 0, bulge],
      [2, 0, 0],
      [2, 2, 0],
      [0, 2, 0],
    ];
    expect(polylineArea(bulged(1))).toBeCloseTo(4 + Math.PI / 2, 12);
    expect(polylineArea(bulged(-1))).toBeCloseTo(4 - Math.PI / 2, 12);
    expect(polylineLength(bulged(1), true)).toBeCloseTo(6 + Math.PI, 12);
  });
});
