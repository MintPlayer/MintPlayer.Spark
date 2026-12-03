import { describe, expect, it } from 'vitest';
import { angleAt, inverse, Measurement, measureReadout, polygonMeasure } from './measure';

describe('inverse', () => {
  it('gives the distance, the differences and the bearing, clockwise from north', () => {
    const result = inverse([150000, 200000], [150003, 200004]);
    expect(result.distance).toBeCloseTo(5, 12);
    expect(result.dx).toBeCloseTo(3, 9);
    expect(result.dy).toBeCloseTo(4, 9);
    expect(result.bearing).toBeCloseTo(Math.atan2(3, 4), 12);
    // Due west is three quarters of a turn.
    expect(inverse([0, 0], [-1, 0]).bearing).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(inverse([0, 0], [0, 1]).bearing).toBe(0);
  });
});

describe('polygonMeasure', () => {
  it('gives the area and the perimeter of the closed polygon, whichever way it runs', () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]] as const;
    expect(polygonMeasure(square)).toEqual({ area: 100, perimeter: 40 });
    expect(polygonMeasure([...square].reverse())).toEqual({ area: 100, perimeter: 40 });
    // At Lambert magnitudes, as precise as at the origin.
    const far = square.map(([x, y]) => [x + 150000.125, y + 200000.375] as const);
    expect(polygonMeasure(far).area).toBeCloseTo(100, 9);
  });

  it('gives a line\'s length twice as its perimeter, and no area', () => {
    expect(polygonMeasure([[0, 0], [3, 4]])).toEqual({ area: 0, perimeter: 10 });
  });
});

describe('angleAt', () => {
  it('gives the angle between two arms, at most a half turn', () => {
    expect(angleAt([0, 0], [1, 0], [0, 1])).toBeCloseTo(Math.PI / 2, 12);
    expect(angleAt([0, 0], [0, 1], [1, 0])).toBeCloseTo(Math.PI / 2, 12);
    expect(angleAt([0, 0], [1, 0], [-1, 0])).toBeCloseTo(Math.PI, 12);
    expect(angleAt([5, 5], [6, 5], [5, 4])).toBeCloseTo(Math.PI / 2, 12);
  });
});

describe('a measurement', () => {
  it('measures a distance from two points, and gives a live result with the cursor before the second', () => {
    const m = new Measurement('distance');
    expect(m.add([0, 0])).toBe(false);
    expect(m.result([3, 4])).toMatchObject({ kind: 'distance', distance: 5 });
    expect(m.add([6, 8])).toBe(true);
    expect(m.done).toBe(true);
    expect(m.result()).toMatchObject({ kind: 'distance', distance: 10 });
    // A done measurement takes no more points.
    expect(m.add([1, 1])).toBe(true);
    expect(m.points).toHaveLength(2);
  });

  it('measures an area until a click on its first point, or until finished, and not with fewer than three points', () => {
    const m = new Measurement('area');
    for (const p of [[0, 0], [10, 0], [10, 10]] as const) expect(m.add(p)).toBe(false);
    expect(m.result([0, 10])).toMatchObject({ kind: 'area', area: 100, perimeter: 40, points: 4 });
    expect(m.add([0, 10])).toBe(false);
    expect(m.add([0, 0])).toBe(true);
    expect(m.points).toHaveLength(4);
    expect(m.result()).toMatchObject({ kind: 'area', area: 100, perimeter: 40, points: 4 });

    const short = new Measurement('area');
    short.add([0, 0]);
    short.add([1, 0]);
    expect(short.finish()).toBe(false);
    short.add([1, 1]);
    expect(short.finish()).toBe(true);
    expect(short.result()).toMatchObject({ area: 0.5 });
  });

  it('measures an angle from its vertex and two arms, and a point from one', () => {
    const angle = new Measurement('angle');
    angle.add([0, 0]);
    angle.add([1, 0]);
    expect(angle.add([0, 2])).toBe(true);
    expect(angle.result()).toMatchObject({ kind: 'angle' });
    expect((angle.result() as { angle: number }).angle).toBeCloseTo(Math.PI / 2, 12);

    const point = new Measurement('point');
    expect(point.result([1, 2])).toEqual({ kind: 'point', x: 1, y: 2 });
    expect(point.add([150000.5, 200000.25])).toBe(true);
    expect(point.result()).toEqual({ kind: 'point', x: 150000.5, y: 200000.25 });
  });

  it('has no result before it has what it needs', () => {
    expect(new Measurement('distance').result()).toBeNull();
    expect(new Measurement('angle').result([1, 1])).toBeNull();
  });
});

describe('the readout (D10)', () => {
  it('gives metres to 3 decimals and a bearing in gon by default, each with its unit', () => {
    expect(measureReadout({ kind: 'distance', ...inverse([0, 0], [3, 4]) })).toEqual([
      { label: 'distance', value: '5.000 m' },
      { label: 'dx', value: '3.000 m' },
      { label: 'dy', value: '4.000 m' },
      { label: 'bearing', value: '40.9666g' },
    ]);
  });

  it('gives angles in degrees or DMS when asked', () => {
    const result = { kind: 'distance' as const, ...inverse([0, 0], [3, 4]) };
    expect(measureReadout(result, 'deg').at(-1)?.value).toBe('36.8699°');
    expect(measureReadout(result, 'dms').at(-1)?.value).toBe('36°52\'11.6"');
    expect(measureReadout({ kind: 'angle', angle: Math.PI / 2 })).toEqual([{ label: 'angle', value: '100.0000g' }]);
  });

  it('gives areas in m² to 2 decimals, and coordinates as X (east) and Y (north)', () => {
    expect(measureReadout({ kind: 'area', area: 4, perimeter: 8, points: 4 })).toEqual([
      { label: 'area', value: '4.00 m²' },
      { label: 'perimeter', value: '8.000 m' },
    ]);
    expect(measureReadout({ kind: 'point', x: 150_000.12345, y: 170_000.5 })).toEqual([
      { label: 'x', value: '150000.123 m' },
      { label: 'y', value: '170000.500 m' },
    ]);
  });

  it('never shows a negative zero, nor the bearing of no distance', () => {
    expect(measureReadout({ kind: 'distance', ...inverse([0, 0], [-0.0001, 1]) })[1]).toEqual({ label: 'dx', value: '0.000 m' });
    // The cursor on the first point: atan2(-0, -0) would read 200g.
    expect(measureReadout({ kind: 'distance', ...inverse([5, 5], [5, 5]) })[3]).toEqual({ label: 'bearing', value: '–' });
  });
});
