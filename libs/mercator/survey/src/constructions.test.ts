import { describe, expect, it } from 'vitest';
import {
  bearingFromReference,
  chooseSolution,
  intersectBearingDistance,
  intersectBearings,
  intersectDistances,
  inverseOf,
  perpendicularFoot,
  pointAtStation,
  polarPoint,
  stationOffsetOf,
} from './constructions';

const RIGHT = Math.PI / 2;

// Invented coordinates, at Lambert magnitudes.
const A: [number, number] = [150_000, 170_000];

function near(actual: readonly number[] | null, expected: readonly number[], digits = 6): void {
  expect(actual).not.toBeNull();
  (actual as readonly number[]).forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));
}

describe('the surveyor constructions (surveying PRD D20)', () => {
  it('runs a polar point clockwise from north', () => {
    near(polarPoint(A, 0, 10), [A[0], A[1] + 10]);
    near(polarPoint(A, RIGHT, 10), [A[0] + 10, A[1]]);
    near(polarPoint(A, Math.PI, 10), [A[0], A[1] - 10]);
    near(polarPoint(A, Math.PI / 4, Math.SQRT2 * 10), [A[0] + 10, A[1] + 10]);
  });

  it('turns an angle clockwise from the direction to a reference point', () => {
    // The reference lies east (bearing 90°); 90° clockwise from it is south.
    expect(bearingFromReference(A, [A[0] + 5, A[1]], RIGHT)).toBeCloseTo(Math.PI);
    // Past north the bearing wraps.
    expect(bearingFromReference(A, [A[0], A[1] + 5], (3 * Math.PI) / 2 + 0.1)).toBeCloseTo((3 * Math.PI) / 2 + 0.1);
    expect(bearingFromReference(A, A, 1)).toBeNull();
  });

  it('crosses two bearings, and finds no point for parallel ones', () => {
    const b: [number, number] = [A[0] + 10, A[1]];
    // From A north-east, from B north-west: they meet 5 east and 5 north of A.
    near(intersectBearings(A, Math.PI / 4, b, (7 * Math.PI) / 4), [A[0] + 5, A[1] + 5]);
    // Behind the stations counts too: the lines run on both ways.
    near(intersectBearings(A, Math.PI / 4, b, (3 * Math.PI) / 4), [A[0] + 5, A[1] + 5]);
    expect(intersectBearings(A, 1, b, 1 + Math.PI)).toBeNull();
  });

  it('crosses two distances in two points, one when they touch, none when they miss', () => {
    const b: [number, number] = [A[0] + 6, A[1]];
    const two = intersectDistances(A, 5, b, 5);
    expect(two).toHaveLength(2);
    two.forEach((p) => near([p[0], p[1]], [A[0] + 3, p[1]]));
    expect(Math.abs(two[0][1] - A[1])).toBeCloseTo(4, 6);
    expect(intersectDistances(A, 3, b, 3)).toHaveLength(1);
    expect(intersectDistances(A, 1, b, 1)).toEqual([]);
    expect(intersectDistances(A, 20, b, 1)).toEqual([]);
    expect(intersectDistances(A, -1, b, 7)).toEqual([]);
  });

  it('crosses a bearing and a distance', () => {
    const circle: [number, number] = [A[0] + 5, A[1] + 100];
    const two = intersectBearingDistance(A, 0, circle, 13);
    expect(two).toHaveLength(2);
    expect(two.map((p) => Math.round(p[1] - A[1])).sort((x, y) => x - y)).toEqual([88, 112]);
    expect(intersectBearingDistance(A, 0, circle, 5)).toHaveLength(1);
    expect(intersectBearingDistance(A, 0, circle, 4)).toEqual([]);
  });

  it('takes the solution nearest the cursor, or the other one', () => {
    const two = [[0, 4], [0, -4]] as const;
    expect(chooseSolution(two, [1, 3])).toEqual([0, 4]);
    expect(chooseSolution(two, [1, 3], true)).toEqual([0, -4]);
    expect(chooseSolution([[1, 1]], [9, 9], true)).toEqual([1, 1]);
    expect(chooseSolution([], [0, 0])).toBeNull();
  });

  it('drops the foot of the perpendicular on the line', () => {
    const b: [number, number] = [A[0] + 10, A[1] + 10];
    near(perpendicularFoot([A[0] + 10, A[1]], A, b), [A[0] + 5, A[1] + 5]);
    expect(perpendicularFoot(A, A, A)).toBeNull();
  });

  it('measures along and beside a line, positive to the right', () => {
    const b: [number, number] = [A[0], A[1] + 100];
    // Running north, right is east.
    near(pointAtStation(A, b, 30, 2), [A[0] + 2, A[1] + 30]);
    near(pointAtStation(A, b, 30, -2), [A[0] - 2, A[1] + 30]);
    expect(pointAtStation(A, A, 1, 1)).toBeNull();
  });

  it('gives back the station and offset it was made with', () => {
    const b: [number, number] = [A[0] + 60, A[1] + 80];
    const p = pointAtStation(A, b, 37.5, -4.25) as [number, number];
    const back = stationOffsetOf(p, A, b);
    expect(back?.station).toBeCloseTo(37.5, 6);
    expect(back?.offset).toBeCloseTo(-4.25, 6);
    expect(stationOffsetOf(p, A, A)).toBeNull();
  });

  it('inverts to a bearing and a distance', () => {
    const r = inverseOf(A, [A[0] + 3, A[1] + 4]);
    expect(r.distance).toBeCloseTo(5, 9);
    expect(r.bearing).toBeCloseTo(Math.atan2(3, 4), 9);
  });
});
