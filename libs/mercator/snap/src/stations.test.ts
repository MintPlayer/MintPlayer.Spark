import { describe, expect, it } from 'vitest';
import type { TangentCurve, Vec2 } from '@mintplayer/mercator-core';
import {
  chainTrack,
  circleTrack,
  heldLine,
  meetsCurve,
  segmentTrack,
  solveLength,
  solvePerpendicular,
  stationOf,
  perpendicularDistance,
  trackOf,
  type Station,
  type Track,
} from './stations';
import type { Primitive } from './primitives';

const close = (actual: Vec2 | null, expected: Vec2) => {
  expect(actual).not.toBeNull();
  expect(actual![0]).toBeCloseTo(expected[0], 9);
  expect(actual![1]).toBeCloseTo(expected[1], 9);
};

const station = (track: Track | null, click: Vec2, crossings: readonly number[] | null = null): Station => {
  expect(track).not.toBeNull();
  const found = stationOf(track!, click, crossings);
  expect(found).not.toBeNull();
  return found!;
};

describe('a segment station (M1: D7, D8, F1)', () => {
  // A line from (0, 0) to (10, 0).
  const line = segmentTrack([0, 0], [10, 0]);

  it('measures from the end nearer the click, and the two distances add up to the length', () => {
    const near = station(line, [2, 0]);
    expect(near.near).toEqual([0, 0]);
    expect(near.far).toEqual([10, 0]);
    expect(near.nearValue(3)).toBe(3);
    expect(near.farValue(3)).toBe(7);
    const far = station(line, [8, 0]);
    expect(far.near).toEqual([10, 0]);
    expect(far.nearValue(3)).toBe(7);
    expect(far.nearValue(11)).toBe(-1);
    expect(far.nearValue(9) + far.farValue(9)).toBe(10);
  });

  it('a distance from the near end, and from the far end, gives the point', () => {
    const s = station(line, [8, 0]);
    close(s.pointAt(s.sOfNear(4)), [6, 0]);
    close(s.pointAt(s.sOfFar(4)), [4, 0]);
  });

  it('a negative distance, or one past the other end, continues along the line (SC2)', () => {
    const s = station(line, [2, 0]);
    close(s.pointAt(s.sOfNear(-3)), [-3, 0]);
    close(s.pointAt(s.sOfNear(14)), [14, 0]);
    close(s.pointAt(s.sOfFar(-5)), [15, 0]);
  });

  it('a polyline segment is the same: its two vertices', () => {
    const s = station(trackOf({ k: 'segment', a: [1, 1], b: [1, 5] }), [1, 4.5]);
    expect(s.near).toEqual([1, 5]);
    expect(s.far).toEqual([1, 1]);
  });

  it('the legs run from each neighbour to the point', () => {
    const s = station(line, [8, 0]);
    expect(s.legs(s.sOfNear(4))).toEqual([[[10, 0], [6, 0]], [[6, 0], [0, 0]]]);
  });

  it('has none for a chord, a point or a zero-length segment', () => {
    expect(trackOf({ k: 'segment', a: [0, 0], b: [1, 0], chord: true })).toBeNull();
    expect(segmentTrack([1, 1], [1, 1])).toBeNull();
  });
});

describe('an arc station (SC10, D8: along the curve)', () => {
  // A quarter of the circle of radius 2 round the origin, from angle 0 to a quarter turn: length pi.
  const arc = circleTrack([0, 0], 2, 0, Math.PI / 2, false);

  it('measures along the arc, from the end nearer the click', () => {
    const s = station(arc, [2 * Math.cos(1.4), 2 * Math.sin(1.4)]);
    expect(s.span).toBeCloseTo(Math.PI, 12);
    close(s.near, [0, 2]);
    // 1 along the curve from the end at angle pi/2 is 0.5 radians back.
    close(s.pointAt(s.sOfNear(1)), [2 * Math.cos(Math.PI / 2 - 0.5), 2 * Math.sin(Math.PI / 2 - 0.5)]);
    expect(s.nearValue(s.sOfNear(1)) + s.farValue(s.sOfNear(1))).toBeCloseTo(Math.PI, 12);
  });

  it('is the same whichever way the arc is stored (the near and far rule)', () => {
    // The same quarter, as the clockwise arc from pi/2 to 0 is stored: counter-clockwise from 0 to pi/2 either way, so the
    // end nearer the click is the one the distance counts from.
    const click: [number, number] = [2 * Math.cos(0.2), 2 * Math.sin(0.2)];
    const s = station(arc, click);
    close(s.near, [2, 0]);
    close(s.pointAt(s.sOfNear(2)), [2 * Math.cos(1), 2 * Math.sin(1)]);
  });

  it('continues round the curve past an end, up to a full turn', () => {
    const s = station(arc, [2 * Math.cos(0.2), 2 * Math.sin(0.2)]);
    // -1 from the end at angle 0 is half a radian before it, below the x axis.
    close(s.pointAt(s.sOfNear(-1)), [2 * Math.cos(-0.5), 2 * Math.sin(-0.5)]);
    expect(s.pointAt(s.sOfNear(-4 * Math.PI))).toBeNull();
  });

  it('a polyline\'s bulge gives its arc, its ends the neighbours', () => {
    const bulge = trackOf({ k: 'arc', c: [0, 0], r: 1, start: 0, end: Math.PI, full: false });
    const s = station(bulge, [0, 1]);
    expect(s.span).toBeCloseTo(Math.PI, 12);
    close(s.near, [1, 0]);
  });
});

describe('a circle station (SC11, D7)', () => {
  // The unit circle, measured from angle 0 anticlockwise; length 2 pi.
  const circle = circleTrack([0, 0], 1, 0, 0, true);
  const at = (angle: number): Vec2 => [Math.cos(angle), Math.sin(angle)];

  it('crossed by nothing has no station', () => {
    expect(stationOf(circle!, at(1), null)).toBeNull();
    expect(stationOf(circle!, at(1), [])).toBeNull();
  });

  it('crossed once: both boxes count from that crossing, each way round', () => {
    const s = station(circle, at(1), [0]);
    expect(s.span).toBeCloseTo(2 * Math.PI, 12);
    close(s.near, [1, 0]);
    close(s.far, [1, 0]);
    const placed = s.sOfNear(1);
    expect(s.nearValue(placed) + s.farValue(placed)).toBeCloseTo(2 * Math.PI, 12);
    close(s.pointAt(placed), at(1));
    // Just before the crossing the near end is the same crossing, the other way round.
    const behind = station(circle, at(6), [0]);
    expect(behind.dir).toBe(-1);
    close(behind.pointAt(behind.sOfNear(1)), at(2 * Math.PI - 1));
  });

  it('crossed twice or more: the nearest crossing either side of the click', () => {
    const s = station(circle, at(1.2), [0.5, 2, 4]);
    expect(s.span).toBeCloseTo(1.5, 12);
    close(s.near, at(0.5));
    close(s.far, at(2));
    // The click before every crossing wraps round to the last.
    const wrapped = station(circle, at(0.2), [0.5, 2, 4]);
    expect(wrapped.span).toBeCloseTo(0.5 + 2 * Math.PI - 4, 12);
    close(wrapped.near, at(0.5));
    close(wrapped.far, at(4));
  });

  it('a distance past a crossing carries on round the circle, up to a full turn', () => {
    const s = station(circle, at(1.2), [0.5, 2]);
    close(s.pointAt(s.sOfNear(-1)), at(-0.5));
    expect(s.pointAt(s.sOfNear(-7))).toBeNull();
  });
});

describe('an ellipse station (the chain of its chords, measured numerically)', () => {
  // An ellipse with semi-axes 3 and 1, as 720 chords.
  const points: Vec2[] = [];
  for (let i = 0; i < 720; i++) points.push([3 * Math.cos((i * Math.PI * 2) / 720), Math.sin((i * Math.PI * 2) / 720)]);
  const ellipse = chainTrack(points, true)!;

  it('has the curve\'s length, to the tessellation', () => {
    // Ramanujan's approximation of the perimeter.
    const a = 3;
    const b = 1;
    const h = ((a - b) / (a + b)) ** 2;
    const perimeter = Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
    expect(ellipse.length).toBeCloseTo(perimeter, 3);
  });

  it('crossed once, the two distances add up to the whole length; a point at a distance lies on the ellipse', () => {
    const s = station(ellipse, [0, 1], [ellipse.param([3, 0])]);
    expect(s.span).toBeCloseTo(ellipse.length, 9);
    const placed = s.pointAt(s.sOfNear(2))!;
    expect((placed[0] / 3) ** 2 + placed[1] ** 2).toBeCloseTo(1, 3);
  });

  it('an elliptical arc is an open chain: measured between its ends', () => {
    const arcPoints = points.slice(0, 181); // a quarter
    const open = chainTrack(arcPoints, false)!;
    const s = station(open, [3 * Math.cos(0.2), Math.sin(0.2)]);
    expect(s.near).toEqual(arcPoints[0]);
    expect(s.pointAt(s.sOfNear(-1))).toBeNull();
  });
});

describe('the perpendicular distance D (SC4, D10)', () => {
  // PERP's reference runs along x at y = -3; the line the start lies on rises at 45 degrees through (0, 0) .. (10, 10).
  const reference: TangentCurve = { kind: 'line', a: [0, -3], b: [20, -3] };
  const line = segmentTrack([0, 0], [10, 10]);

  it('the distance of a point to the reference', () => {
    expect(perpendicularDistance(reference, [4, 4])).toBeCloseTo(7, 12);
    expect(perpendicularDistance({ kind: 'circle', center: [0, 0], radius: 5 }, [8, 0])).toBeCloseTo(3, 12);
  });

  it('puts the start on the line at that distance, the solution nearer the point', () => {
    // Distance 5 from y = -3: y = 2 or y = -8; the line has y = x, so (2, 2) or (-8, -8).
    const s = station(line, [3, 3]);
    close(s.pointAt(solvePerpendicular(s, reference, 5, [3, 3], s.sOfPoint([3, 3]))!), [2, 2]);
    close(s.pointAt(solvePerpendicular(s, reference, 5, [-7, -7], s.sOfPoint([3, 3]))!), [-8, -8]);
  });

  it('has none along a line parallel to the reference, or on the reference itself', () => {
    const parallel = station(segmentTrack([0, 0], [10, 0]), [3, 0]);
    expect(solvePerpendicular(parallel, reference, 5, [3, 0], 3)).toBeNull();
    const own = station(segmentTrack([0, -3], [10, -3]), [3, -3]);
    expect(solvePerpendicular(own, reference, 5, [3, -3], 3)).toBeNull();
  });

  it('works against a circle: the distance from its curve', () => {
    const circle: TangentCurve = { kind: 'circle', center: [0, 0], radius: 5 };
    const s = station(segmentTrack([8, -10], [8, 10]), [8, 0.5]);
    close(s.pointAt(solvePerpendicular(s, circle, 3, [8, 0.5], s.sOfPoint([8, 0.5]))!), [8, 0]);
  });

  it('works on an arc: the point of the arc at that distance from a line', () => {
    const upper = circleTrack([0, 0], 5, 0, Math.PI, false);
    const s = station(upper, [3, 4]);
    // 4 above the x axis: (±3, 4); the click is at (3, 4).
    close(s.pointAt(solvePerpendicular(s, { kind: 'line', a: [-9, 0], b: [9, 0] }, 4, [3, 4], s.sOfPoint([3, 4]))!), [3, 4]);
  });
});

describe('the length L from the last point (SC8, D10)', () => {
  const line = segmentTrack([0, 0], [10, 0]);

  it('is where a circle of radius L round the last point meets the line, the meeting nearer the point', () => {
    const s = station(line, [8, 0]);
    close(s.pointAt(solveLength(s, [5, 3], 5, [8, 0], s.sOfPoint([8, 0]))!), [9, 0]);
    close(s.pointAt(solveLength(s, [5, 3], 5, [2, 0], s.sOfPoint([2, 0]))!), [1, 0]);
  });

  it('has none when the circle misses the shape, or L is nothing', () => {
    const s = station(line, [8, 0]);
    expect(solveLength(s, [5, 3], 2, [8, 0], 8)).toBeNull();
    expect(solveLength(s, [5, 3], 0, [8, 0], 8)).toBeNull();
  });

  it('works on a circle too: its circumference, the meeting nearer the point', () => {
    const circle = circleTrack([0, 0], 1, 0, 0, true);
    const s = station(circle, [Math.cos(1), Math.sin(1)], [0]);
    // A circle of radius 1 round (1, 0) meets the unit circle at angles +-60 degrees.
    close(s.pointAt(solveLength(s, [1, 0], 1, [Math.cos(1), Math.sin(1)], s.sOfPoint([Math.cos(1), Math.sin(1)]))!), [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3)]);
  });
});

describe('the division points (D16)', () => {
  it('a line at each nth of its length', () => {
    const s = station(segmentTrack([0, 0], [12, 0]), [5, 0]);
    expect(s.divisions(3)).toEqual([[4, 0], [8, 0]]);
    expect(s.divisions(2)).toEqual([[6, 0]]);
  });

  it('an arc at each nth of its length, along the curve', () => {
    const s = station(circleTrack([0, 0], 1, 0, Math.PI, false), [0, 1]);
    const half = s.divisions(2);
    expect(half).toHaveLength(1);
    close(half[0], [0, 1]);
    const thirds = s.divisions(3);
    close(thirds[0], [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3)]);
  });
});

describe('the held line (D40)', () => {
  const start: Vec2 = [2, 2];

  it('parallel and perpendicular to a line', () => {
    const reference: TangentCurve = { kind: 'line', a: [0, 0], b: [4, 0] };
    expect(heldLine(reference, start, [9, 9], 'parallel')).toEqual({ point: start, direction: [1, 0] });
    const perpendicular = heldLine(reference, start, [9, 9], 'perpendicular')!;
    expect(perpendicular.direction[0]).toBeCloseTo(0, 12);
    expect(Math.abs(perpendicular.direction[1])).toBeCloseTo(1, 12);
  });

  it('perpendicular to a circle runs through its centre', () => {
    const circle: TangentCurve = { kind: 'circle', center: [0, 0], radius: 1 };
    const held = heldLine(circle, [3, 0], [9, 9], 'perpendicular')!;
    expect(Math.abs(held.direction[0])).toBeCloseTo(1, 12);
    expect(held.direction[1]).toBeCloseTo(0, 12);
  });

  it('parallel to a circle is a tangent from the start, the one the cursor is nearer', () => {
    const circle: TangentCurve = { kind: 'circle', center: [0, 0], radius: 1 };
    // From (2, 0) the tangents leave at 30 degrees either side of the line to the centre.
    const up = heldLine(circle, [2, 0], [-1, 1], 'parallel')!;
    const down = heldLine(circle, [2, 0], [-1, -1], 'parallel')!;
    // Towards the centre is 180 degrees: the tangents run at 150 and 210, which is a slope of -tan 30 and +tan 30.
    expect(up.direction[1] / up.direction[0]).toBeCloseTo(-Math.tan(Math.PI / 6), 9);
    expect(down.direction[1] / down.direction[0]).toBeCloseTo(Math.tan(Math.PI / 6), 9);
  });

  it('has no tangent from inside the circle', () => {
    expect(heldLine({ kind: 'circle', center: [0, 0], radius: 5 }, [1, 1], [9, 9], 'parallel')).toBeNull();
  });

  it('a start on the circle is tangent to it', () => {
    const held = heldLine({ kind: 'circle', center: [0, 0], radius: 5 }, [5, 0], [9, 9], 'parallel')!;
    expect(held.direction[0]).toBeCloseTo(0, 12);
    expect(Math.abs(held.direction[1])).toBeCloseTo(1, 12);
  });
});

describe('where a held line meets a curve (D40)', () => {
  const segment: Primitive = { k: 'segment', a: [5, -5], b: [5, 5] };

  it('meets a segment inside its extent', () => {
    close(meetsCurve([0, 0], [1, 0], segment), [5, 0]);
  });

  it('does not meet it beyond its ends', () => {
    expect(meetsCurve([0, 8], [1, 0], segment)).toBeNull();
  });

  it('meets a circle, the nearer point to a reference point', () => {
    const circle: Primitive = { k: 'arc', c: [10, 0], r: 2, start: 0, end: 2 * Math.PI, full: true };
    close(meetsCurve([0, 0], [1, 0], circle, [7, 0]), [8, 0]);
    close(meetsCurve([0, 0], [1, 0], circle, [13, 0]), [12, 0]);
  });

  it('keeps to an arc\'s sweep', () => {
    const upper: Primitive = { k: 'arc', c: [10, 0], r: 2, start: 0, end: Math.PI, full: false };
    expect(meetsCurve([0, -1], [1, 0], upper)).toBeNull();
    close(meetsCurve([0, 1], [1, 0], upper, [11, 1]), [10 + Math.sqrt(3), 1]);
  });
});
