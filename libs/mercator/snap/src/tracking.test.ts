import { describe, expect, it } from 'vitest';
import type { Ucs, Vec2 } from '@mintplayer/mercator-core';
import {
  Acquisition,
  DEFAULT_INPUT,
  extensionSnap,
  gridPoints,
  gridSnap,
  orthoPoint,
  parallelSnap,
  polarIncrement,
  polarTrack,
  resolveCursor,
  trackingPoint,
  type Acquired,
  type InputSettings,
} from './tracking';
import type { SnapResult } from './snap-index';

const close = (actual: Vec2, expected: Vec2) => {
  expect(actual[0]).toBeCloseTo(expected[0], 6);
  expect(actual[1]).toBeCloseTo(expected[1], 6);
};

describe('orthoPoint', () => {
  it('runs horizontally when the cursor is further across than up', () => {
    expect(orthoPoint([0, 0], [10, 3])).toEqual([10, 0]);
  });
  it('runs vertically when it is further up', () => {
    expect(orthoPoint([5, 5], [6, 20])).toEqual([5, 20]);
  });
});

describe('polarTrack', () => {
  const step = Math.PI / 4;
  it('projects a cursor within eight pixels of a 45 degree ray onto it', () => {
    // One unit per pixel; the cursor at 10, 11 is 0.7 pixels off the ray at 45 degrees.
    const found = polarTrack([0, 0], [10, 11], step, 1)!;
    close(found.point, [10.5, 10.5]);
    expect(found.guide.kind).toBe('polar');
    expect(found.guide.angle).toBeCloseTo(Math.PI / 4, 9);
    expect(found.guide.distance).toBeCloseTo(Math.hypot(10.5, 10.5), 6);
  });
  it('lets go beyond eight pixels', () => {
    expect(polarTrack([0, 0], [100, 60], step, 1)).toBeNull();
  });
  it('scales the tolerance with the zoom', () => {
    expect(polarTrack([0, 0], [100, 60], step, 20)).not.toBeNull();
  });
  it('has no ray at the start point', () => {
    expect(polarTrack([1, 1], [1, 1], step, 1)).toBeNull();
  });
  it('reads gon increments', () => {
    close([Math.cos(polarIncrement(50, 'gon')), Math.sin(polarIncrement(50, 'gon'))], [Math.SQRT1_2, Math.SQRT1_2]);
  });
});

describe('extensionSnap', () => {
  it('runs on along a line past its acquired end', () => {
    const acquired: Acquired[] = [{ point: [10, 0], outward: [1, 0] }];
    const found = extensionSnap(acquired, [25, 2], 1)!;
    close(found.point, [25, 0]);
    expect(found.guide.kind).toBe('extension');
  });
  it('does not run back over the line', () => {
    expect(extensionSnap([{ point: [10, 0], outward: [1, 0] }], [5, 1], 1)).toBeNull();
  });
  it('follows an arc past its end on its circle', () => {
    // A unit circle's counter-clockwise arc ending at (1, 0), its extension climbs from there.
    const acquired: Acquired[] = [{ point: [100, 0], arc: { center: [0, 0], radius: 100, ccw: true } }];
    const found = extensionSnap(acquired, [95, 40], 1)!;
    close(found.point, [100 * Math.cos(Math.atan2(40, 95)), 100 * Math.sin(Math.atan2(40, 95))]);
    // Clockwise past the end is back along the arc itself.
    expect(extensionSnap(acquired, [95, -40], 1)).toBeNull();
  });
});

describe('parallelSnap', () => {
  it('takes the direction of an acquired line from the base point', () => {
    const acquired: Acquired[] = [{ point: [0, 0], direction: [Math.SQRT1_2, Math.SQRT1_2] }];
    const found = parallelSnap(acquired, [20, 0], [30, 11], 1)!;
    close(found.point, [30.5, 10.5]);
    expect(found.guide.kind).toBe('parallel');
  });
  it('runs either way along the line', () => {
    const acquired: Acquired[] = [{ point: [0, 0], direction: [1, 0] }];
    close(parallelSnap(acquired, [0, 5], [-20, 6], 1)!.point, [-20, 5]);
  });
  it('ignores a point with no line', () => {
    expect(parallelSnap([{ point: [0, 0] }], [0, 5], [-20, 5], 1)).toBeNull();
  });
});

describe('trackingPoint', () => {
  const acquired: Acquired[] = [{ point: [0, 0] }, { point: [100, 50] }];
  it('projects onto one horizontal line', () => {
    const found = trackingPoint(acquired, [60, 2], null, 1)!;
    close(found.point, [60, 0]);
    expect(found.guide.lines).toHaveLength(1);
  });
  it('takes the intersection of two lines', () => {
    // Vertical from (100, 50) and horizontal from (0, 0)... the cursor is near (100, 0).
    const found = trackingPoint(acquired, [101, 1], null, 1)!;
    close(found.point, [100, 0]);
    expect(found.guide.lines).toHaveLength(2);
  });
  it('follows polar angles when it is given an increment', () => {
    const found = trackingPoint([{ point: [0, 0] }], [20, 21], Math.PI / 4, 1)!;
    close(found.point, [20.5, 20.5]);
  });
  it('finds nothing far from every line', () => {
    expect(trackingPoint(acquired, [40, 30], null, 1)).toBeNull();
  });
});

describe('the grid', () => {
  it('draws its lines at the spacing', () => {
    const grid = gridPoints([0, 0], [30, 20], 10, 0.1)!;
    expect(grid.spacing).toBe(10);
    expect(grid.xs).toEqual([0, 10, 20, 30]);
    expect(grid.ys).toEqual([0, 10, 20]);
  });
  it('thins by powers of ten until the lines are twelve pixels apart', () => {
    // 10 units at 5 units a pixel is 2 pixels; 100 is 20.
    expect(gridPoints([0, 0], [1000, 1000], 10, 5)!.spacing).toBe(100);
  });
  it('thins by five in feet', () => {
    expect(gridPoints([0, 0], [1000, 1000], 10, 5, 5)!.spacing).toBe(250);
  });
  it('has no grid without a spacing', () => {
    expect(gridPoints([0, 0], [1, 1], 0, 1)).toBeNull();
  });
  it('rounds the cursor to the snap spacing from a base', () => {
    expect(gridSnap([13, 27], 5)).toEqual([15, 25]);
    expect(gridSnap([13, 27], 5, [1, 1])).toEqual([11, 26]);
  });
});

describe('Acquisition', () => {
  const a: Acquired = { point: [1, 2] };
  it('acquires after half a second of rest, once', () => {
    const acquisition = new Acquisition();
    expect(acquisition.rest(a, 0)).toBe(false);
    expect(acquisition.rest(a, 400)).toBe(false);
    expect(acquisition.rest(a, 500)).toBe(true);
    expect(acquisition.points).toHaveLength(1);
    expect(acquisition.rest(a, 2000)).toBe(false);
  });
  it('releases when it rests on the point again', () => {
    const acquisition = new Acquisition();
    acquisition.rest(a, 0);
    acquisition.rest(a, 500);
    acquisition.rest(null, 600);
    acquisition.rest(a, 700);
    expect(acquisition.rest(a, 1200)).toBe(true);
    expect(acquisition.points).toHaveLength(0);
  });
  it('restarts the clock when the cursor moves to another point', () => {
    const acquisition = new Acquisition();
    acquisition.rest(a, 0);
    acquisition.rest({ point: [3, 3] }, 400);
    expect(acquisition.rest({ point: [3, 3] }, 800)).toBe(false);
  });
  it('holds seven at most, the oldest let go first', () => {
    const acquisition = new Acquisition();
    let t = 0;
    for (let i = 0; i < 8; i++) {
      acquisition.rest({ point: [i, 0] }, t);
      t += 500;
      acquisition.rest({ point: [i, 0] }, t);
      t += 1;
    }
    expect(acquisition.points).toHaveLength(7);
    expect(acquisition.points[0].point).toEqual([1, 0]);
  });
});

describe('aids under a user coordinate system (D8, D37)', () => {
  // X runs along world +y: a quarter turn, origin (10, 20).
  const turned: Ucs = { name: 'Q', origin: [10, 20], angle: Math.PI / 2 };

  it('ortho runs along the system\'s axes', () => {
    // In the system the cursor is further along X (world up) than across: the point stays on the X axis through `from`.
    close(orthoPoint([0, 0], [2, 9], Math.PI / 2), [0, 9]);
    close(orthoPoint([0, 0], [9, 2], Math.PI / 2), [9, 0]);
    // A system at 45 degrees: the cursor near the X axis lands on it.
    close(orthoPoint([0, 0], [10, 9], Math.PI / 4), [9.5, 9.5]);
  });

  it('polar rays are multiples of the increment from the system\'s X axis', () => {
    const found = polarTrack([0, 0], [-5, 10.2], Math.PI / 4, 1, Math.PI / 2)!;
    // World angle 116 degrees is 26 degrees in the system: the nearest ray is 45 degrees in it, 135 in the world.
    expect(found.guide.angle).toBeCloseTo(Math.PI / 4, 9);
  });

  it('tracking lines follow the system', () => {
    const found = trackingPoint([{ point: [0, 0] }], [0.2, 10], null, 1, Math.PI / 2)!;
    close(found.point, [0, 10]);
    expect(trackingPoint([{ point: [0, 0] }], [30, 10], null, 1, Math.PI / 2)).toBeNull();
  });

  it('the grid snap runs in the system', () => {
    close(gridSnap([10.1, 24.9], 5, [0, 0], 0), [10, 25]);
    // From the system's origin, turned: its grid point (5, 5) is world (5, 25).
    close(gridSnap([5.2, 24.8], 5, [10, 20], Math.PI / 2), [5, 25]);
  });

  it('the grid lines are the system\'s, thinned as before', () => {
    const grid = gridPoints([10, 20], [30, 50], 10, 0.1, 10, turned)!;
    // The view's corners in the system: x from 0 to 30 (world y 20..50), y from -20 to 0 (world x 30..10).
    expect(grid.ucs).toBe(turned);
    expect(grid.xs).toEqual([0, 10, 20, 30]);
    expect(grid.ys).toEqual([-20, -10, 0]);
  });

  it('resolveCursor uses the system for ortho and the grid', () => {
    const settings: InputSettings = { ...DEFAULT_INPUT, ortho: true, ucs: turned };
    const found = resolveCursor({ cursor: [3, 9], from: [0, 0], snap: null, acquired: [], pixels: 1, settings });
    close(found.point, [0, 9]);
    expect(Math.cos(found.guide?.angle ?? 1)).toBeCloseTo(1, 9);
    const grid = resolveCursor({ cursor: [5.2, 24.8], snap: null, acquired: [], pixels: 1, settings: { ...DEFAULT_INPUT, gridSnap: true, snapSpacing: 5, ucs: turned } });
    close(grid.point, [5, 25]);
  });
});

describe('the direction lock (D41)', () => {
  const base = { from: [0, 0] as Vec2, snap: null, acquired: [] as Acquired[], pixels: 1 };

  it('holds the cursor to the line through the previous point', () => {
    const lock: Vec2 = [Math.SQRT1_2, Math.SQRT1_2];
    const settings: InputSettings = { ...DEFAULT_INPUT, lock };
    const found = resolveCursor({ ...base, cursor: [10, 4], settings });
    close(found.point, [7, 7]);
    expect(found.guide?.kind).toBe('lock');
  });

  it('beats ortho, and runs both ways', () => {
    const settings: InputSettings = { ...DEFAULT_INPUT, ortho: true, lock: [0, 1] };
    close(resolveCursor({ ...base, cursor: [10, -4], settings }).point, [0, -4]);
  });

  it('needs a previous point', () => {
    const settings: InputSettings = { ...DEFAULT_INPUT, lock: [0, 1] };
    expect(resolveCursor({ ...base, from: undefined, cursor: [10, 4], settings }).point).toEqual([10, 4]);
  });
});

describe('resolveCursor', () => {
  const on =(settings: Partial<InputSettings>): InputSettings => ({ ...DEFAULT_INPUT, ...settings });
  const snap: SnapResult = { kind: 'endpoint', point: [7, 7], ids: ['a'], distance: 0 };
  const base = { cursor: [10, 3] as Vec2, from: [0, 0] as Vec2, snap: null, acquired: [] as Acquired[], pixels: 1 };

  it('leaves the cursor alone with every aid off', () => {
    expect(resolveCursor({ ...base, settings: on({}) }).point).toEqual([10, 3]);
  });
  it('lets an object snap win over everything', () => {
    const found = resolveCursor({ ...base, snap, settings: on({ ortho: true, gridSnap: true, otrack: true }), acquired: [{ point: [10, 0] }] });
    expect(found.point).toEqual([7, 7]);
    expect(found.snap).toBe(snap);
  });
  it('lets tracking win over ortho and the grid', () => {
    const found = resolveCursor({ ...base, settings: on({ ortho: true, otrack: true, gridSnap: true }), acquired: [{ point: [50, 2] }] });
    expect(found.guide!.kind).toBe('tracking');
    close(found.point, [10, 2]);
  });
  it('lets extension win over ortho', () => {
    const found = resolveCursor({ ...base, settings: on({ ortho: true }), acquired: [{ point: [0, 3], outward: [1, 0] }] });
    expect(found.guide!.kind).toBe('extension');
  });
  it('applies ortho before the grid', () => {
    const found = resolveCursor({ ...base, settings: on({ ortho: true, gridSnap: true, snapSpacing: 5 }) });
    expect(found.guide!.kind).toBe('ortho');
    expect(found.point).toEqual([10, 0]);
  });
  it('applies polar before the grid, and the grid when no ray is near', () => {
    const polar = resolveCursor({ ...base, cursor: [20, 21], settings: on({ polar: true, gridSnap: true, snapSpacing: 5 }) });
    expect(polar.guide!.kind).toBe('polar');
    const grid = resolveCursor({ ...base, cursor: [47, 21], settings: on({ polar: true, gridSnap: true, snapSpacing: 5 }) });
    expect(grid.guide).toBeNull();
    expect(grid.point).toEqual([45, 20]);
  });
  it('has no ortho or polar without a previous point', () => {
    expect(resolveCursor({ ...base, from: undefined, settings: on({ ortho: true }) }).point).toEqual([10, 3]);
  });
});
