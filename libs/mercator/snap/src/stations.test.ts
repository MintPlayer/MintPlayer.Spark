import { describe, expect, it } from 'vitest';
import type { TangentCurve, Vec2 } from '@mintplayer/mercator-core';
import { heldLine, meetsCurve, stationPoint } from './stations';
import type { Primitive } from './primitives';

const close = (actual: Vec2 | null, expected: Vec2) => {
  expect(actual).not.toBeNull();
  expect(actual![0]).toBeCloseTo(expected[0], 9);
  expect(actual![1]).toBeCloseTo(expected[1], 9);
};

describe('the stations of a start on a line (D40)', () => {
  // The reference runs along world x; the line the start lies on rises at 45 degrees through (0, 0) .. (10, 10).
  const reference: TangentCurve = { kind: 'line', a: [0, -3], b: [20, -3] };
  const line = { a: [0, 0] as Vec2, b: [10, 10] as Vec2 };

  it('the perpendicular distance puts the start on the line at that distance from the reference', () => {
    // Distance 5 from y = -3: y = 2 or y = -8; the line has y = x, so (2, 2) or (-8, -8); the cursor decides.
    close(stationPoint(reference, line, 'perpendicular', 5, [3, 3]), [2, 2]);
    close(stationPoint(reference, line, 'perpendicular', 5, [-7, -7]), [-8, -8]);
  });

  it('has none along a line parallel to the reference', () => {
    expect(stationPoint(reference, { a: [0, 0], b: [10, 0] }, 'perpendicular', 5, [3, 0])).toBeNull();
  });

  it('measures from the end nearer the cursor, and from the other', () => {
    const along = Math.SQRT1_2 * 4;
    close(stationPoint(reference, line, 'fromNear', 4, [1, 1]), [along, along]);
    close(stationPoint(reference, line, 'fromNear', 4, [9, 9]), [10 - along, 10 - along]);
    close(stationPoint(reference, line, 'fromFar', 4, [1, 1]), [10 - along, 10 - along]);
  });

  it('works against a circle: the distance from its curve', () => {
    const circle: TangentCurve = { kind: 'circle', center: [0, 0], radius: 5 };
    // The line x = 8 (vertical): points 3 from the circle are at radius 8 or 2: (8, 0) is at radius 8.
    close(stationPoint(circle, { a: [8, -10], b: [8, 10] }, 'perpendicular', 3, [8, 0.5]), [8, 0]);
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
