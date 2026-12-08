import { describe, expect, it } from 'vitest';
import { parsePointEntry, type PointEntryContext } from './commands';
import { fromUcs, rectangleAlong, toUcs, ucsFromLine, ucsFromPoints, ucsAngleFromWorld, ucsAngleToWorld, WORLD_UCS, type Ucs } from './ucs';
import type { Vec2 } from './geometry';

const near = (a: Vec2, b: Vec2): void => {
  expect(a[0]).toBeCloseTo(b[0], 9);
  expect(a[1]).toBeCloseTo(b[1], 9);
};

// A system turned a quarter turn, with its origin at (10, 20): its X runs along world +y.
const quarter: Ucs = { name: 'Q', origin: [10, 20], angle: Math.PI / 2 };

describe('user coordinate systems (D37, D8)', () => {
  it('World changes nothing', () => {
    near(toUcs(WORLD_UCS, [3, 4]), [3, 4]);
    near(fromUcs(WORLD_UCS, [3, 4]), [3, 4]);
  });

  it('converts points both ways', () => {
    near(fromUcs(quarter, [5, 0]), [10, 25]);
    near(fromUcs(quarter, [0, 5]), [5, 20]);
    near(toUcs(quarter, [10, 25]), [5, 0]);
    const p: Vec2 = [-7.5, 3.25];
    near(fromUcs(quarter, toUcs(quarter, p)), p);
  });

  it('converts angles both ways', () => {
    expect(ucsAngleToWorld(quarter, 0)).toBeCloseTo(Math.PI / 2, 12);
    expect(ucsAngleFromWorld(quarter, Math.PI / 2)).toBeCloseTo(0, 12);
    expect(ucsAngleFromWorld(quarter, 0)).toBeCloseTo((3 * Math.PI) / 2, 12);
  });

  it('is made by an origin and a point on its X axis', () => {
    const s = ucsFromPoints('A', [1, 1], [1, 6]);
    expect(s?.angle).toBeCloseTo(Math.PI / 2, 12);
    expect(s?.origin).toEqual([1, 1]);
    expect(ucsFromPoints('A', [1, 1], [1, 1])).toBeNull();
  });

  it('is made by a line: its start is the origin, its direction the X axis', () => {
    const s = ucsFromLine('L', [0, 0], [1, 1]);
    expect(s?.angle).toBeCloseTo(Math.PI / 4, 12);
    expect(s?.name).toBe('L');
  });

  it('a rectangle runs along the axes', () => {
    // Corners (0,0) and (2,3) in the system: the far corner is at (2,3) in it.
    const corners = rectangleAlong([10, 20], fromUcs(quarter, [2, 3]), quarter);
    near(corners[0], [10, 20]);
    near(corners[1], fromUcs(quarter, [2, 0]));
    near(corners[2], fromUcs(quarter, [2, 3]));
    near(corners[3], fromUcs(quarter, [0, 3]));
  });
});

describe('point entry under a system (M8, D37)', () => {
  const context = (over: Partial<PointEntryContext> = {}): PointEntryContext => ({
    last: [100, 100],
    cursor: null,
    angle: (text) => (Number.isNaN(Number(text)) ? null : (Number(text) * Math.PI) / 180),
    ucs: quarter,
    ...over,
  });

  it('absolute coordinates are the system\'s', () => {
    near(parsePointEntry('5,0', context())!, [10, 25]);
  });

  it('relative coordinates turn with it', () => {
    near(parsePointEntry('@5,0', context())!, [100, 105]);
    near(parsePointEntry('@0,5', context())!, [95, 100]);
  });

  it('a polar angle is counted from its X axis', () => {
    near(parsePointEntry('@5<0', context())!, [100, 105]);
    near(parsePointEntry('5<90', context())!, [5, 20]);
  });

  it('a lone distance still runs towards the cursor', () => {
    near(parsePointEntry('4', context({ cursor: [100, 200] }))!, [100, 104]);
  });

  it('without a system the entry is the world\'s', () => {
    const { ucs: _ignored, ...world } = context();
    near(parsePointEntry('@5,0', world)!, [105, 100]);
  });
});
