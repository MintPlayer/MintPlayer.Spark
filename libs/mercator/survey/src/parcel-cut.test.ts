import { describe, expect, it } from 'vitest';
import {
  cutAround,
  cutAroundToArea,
  cutEqual,
  cutParallel,
  cutParallelToArea,
  dividedRings,
  hasArea,
  nearestSide,
} from './parcel-cut';
import { ringMeasure, type ParcelCorner } from './parcel-division';

// Invented coordinates at the size of Lambert 72 ones.
const X0 = 150000.123;
const Y0 = 170000.456;
const parcel = (...corners: readonly (readonly [number, number, number?])[]): ParcelCorner[] => corners.map(([x, y, bulge]) => ({ x: X0 + x, y: Y0 + y, bulge: bulge ?? 0 }));
const point = (x: number, y: number): [number, number] => [X0 + x, Y0 + y];

// 20 by 10, counter-clockwise: the sides are 0 bottom, 1 right, 2 top, 3 left.
const RECT = parcel([0, 0], [20, 0], [20, 10], [0, 10]);

const ok = <T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> => {
  if (!result.ok) throw new Error('refused');
  return result as Extract<T, { ok: true }>;
};

describe('the side the user clicked (surveying PRD D23)', () => {
  it('is the side nearest the click', () => {
    expect(nearestSide(RECT, point(10, 0.5))).toBe(0);
    expect(nearestSide(RECT, point(19.6, 5))).toBe(1);
    expect(nearestSide(RECT, point(10, 9))).toBe(2);
    expect(nearestSide(RECT, point(-3, 5))).toBe(3);
  });

  it('knows an arc by its curve, not its chord', () => {
    // A half circle bulging out of the top: a click on the arc is on side 2.
    const arched = parcel([0, 0], [10, 0], [10, 10, 1], [0, 10]);
    expect(nearestSide(arched, point(5, 14.9))).toBe(2);
  });
});

describe('a side moved to a place', () => {
  it('cuts off, with the clicked side, the part between the side and the line', () => {
    const cut = cutParallel(RECT, 0, point(7, 4))!;
    expect(cut.cutOff.area).toBeCloseTo(20 * 4, 9);
    expect(cut.rest.area).toBeCloseTo(20 * 6, 9);
  });

  it('does so for a clockwise parcel too, and on the far side', () => {
    const clockwise = parcel([0, 0], [0, 10], [20, 10], [20, 0]);
    // Side 3 of the clockwise ring runs from (20, 0) to (0, 0): the bottom again.
    expect(nearestSide(clockwise, point(10, 0.2))).toBe(3);
    expect(cutParallel(clockwise, 3, point(7, 4))!.cutOff.area).toBeCloseTo(80, 9);
    expect(cutParallel(clockwise, 1, point(7, 4))!.cutOff.area).toBeCloseTo(20 * 6, 9);
  });

  it('cuts off nothing for a place outside the parcel, behind the side', () => {
    const cut = cutParallel(RECT, 0, point(7, -2))!;
    expect(hasArea(cut.cutOff)).toBe(false);
    expect(cut.rest.area).toBeCloseTo(200, 9);
  });
});

describe('a side moved until the part has a given area', () => {
  it('meets the area exactly, at Lambert magnitudes', () => {
    const { cut } = ok(cutParallelToArea(RECT, 0, 123.4567));
    expect(cut.cutOff.area).toBeCloseTo(123.4567, 9);
    expect(ringMeasure(cut.cutOff.rings[0]).area).toBeCloseTo(123.4567, 9);
    // The line is parallel to the side, 123.4567 / 20 above it.
    expect(cut.line.point[1] - Y0).toBeCloseTo(123.4567 / 20, 9);
  });

  it('cuts off the area at the clicked side whichever way the ring runs', () => {
    const clockwise = parcel([0, 0], [0, 10], [20, 10], [20, 0]);
    const { cut } = ok(cutParallelToArea(clockwise, 3, 50));
    expect(cut.cutOff.area).toBeCloseTo(50, 9);
    expect(cut.line.point[1] - Y0).toBeCloseTo(2.5, 9);
    const top = ok(cutParallelToArea(RECT, 2, 50)).cut;
    expect(top.line.point[1] - Y0).toBeCloseTo(10 - 2.5, 9);
  });

  it('refuses an area that is the whole or more, and one that is nothing', () => {
    expect(cutParallelToArea(RECT, 0, 200)).toMatchObject({ ok: false, reason: 'area-too-large' });
    expect(cutParallelToArea(RECT, 0, 250)).toMatchObject({ ok: false, reason: 'area-too-large' });
    expect(cutParallelToArea(RECT, 0, 0)).toMatchObject({ ok: false, reason: 'no-solution' });
  });

  it('meets an area through an arc', () => {
    const arched = parcel([0, 0], [10, 0], [10, 10, 1], [0, 10]);
    const { cut } = ok(cutParallelToArea(arched, 0, 40));
    expect(cut.cutOff.area).toBeCloseTo(40, 9);
    expect(cut.cutOff.rings[0].every((c) => c.bulge === 0)).toBe(true);
  });
});

describe('a line turned around a point', () => {
  it('follows the pointer, and cuts off the part the clicked side is in', () => {
    // Around the middle of the left side, pointing right and up: the bottom side lies on the line's right.
    // From (0, 5) to (20, 10): the part below it, with the bottom side, is a trapezium 5 and 10 high over 20.
    const cut = cutAround(RECT, 0, point(0, 5), point(20, 10))!;
    expect(cut.cutOff.area).toBeCloseTo(150, 9);
    expect(cut.rest.area).toBeCloseTo(50, 9);
    // The top side is on the other part: the same line cuts off that one.
    expect(cutAround(RECT, 2, point(0, 5), point(20, 10))!.cutOff.area).toBeCloseTo(50, 9);
  });

  it('meets an area with the part the clicked side is in', () => {
    const { cut } = ok(cutAroundToArea(RECT, 0, point(0, 5), 40, point(20, 9)));
    expect(cut.cutOff.area).toBeCloseTo(40, 9);
    // The part holds the middle of the bottom side: it is the triangle between the pivot, the bottom left corner and the bottom.
    expect(Math.min(...cut.cutOff.rings[0].map((c) => c.y)) - Y0).toBeCloseTo(0, 9);
    expect(cut.line.point).toEqual(point(0, 5));
  });

  it('takes, of the lines that give the area, the one nearest the pointer', () => {
    // Around (10, 2), 45 m2 on the bottom side: the line tilts up to the west or down to the west.
    const up = ok(cutAroundToArea(RECT, 0, point(10, 2), 45, point(5, 5)));
    const down = ok(cutAroundToArea(RECT, 0, point(10, 2), 45, point(5, -1)));
    expect(up.cut.cutOff.area).toBeCloseTo(45, 9);
    expect(down.cut.cutOff.area).toBeCloseTo(45, 9);
    expect(up.cut.line.direction[1]).toBeGreaterThan(0);
    expect(down.cut.line.direction[1]).toBeLessThan(0);
    expect(up.cut.line.direction[0]).toBeLessThan(0);
  });

  it('turns around a corner of the parcel', () => {
    const { cut } = ok(cutAroundToArea(RECT, 0, point(0, 0), 50, point(20, 10)));
    expect(cut.cutOff.area).toBeCloseTo(50, 9);
  });

  it('refuses what no line gives', () => {
    expect(cutAroundToArea(RECT, 0, point(0, 5), 200, point(20, 9))).toMatchObject({ ok: false, reason: 'area-too-large' });
  });
});

describe('equal parts', () => {
  it('come in order from the clicked side, whichever way the ring runs', () => {
    const [first, second, third] = ok(cutEqual(RECT, 0, 3)).parts;
    for (const part of [first, second, third]) expect(part.area).toBeCloseTo(200 / 3, 9);
    // The first part touches the bottom side.
    expect(Math.min(...first.rings[0].map((c) => c.y)) - Y0).toBeCloseTo(0, 9);
    expect(Math.max(...third.rings[0].map((c) => c.y)) - Y0).toBeCloseTo(10, 9);
    const clockwise = parcel([0, 0], [0, 10], [20, 10], [20, 0]);
    const parts = ok(cutEqual(clockwise, 3, 2)).parts;
    expect(Math.min(...parts[0].rings[0].map((c) => c.y)) - Y0).toBeCloseTo(0, 9);
  });

  it('is refused for fewer than two', () => {
    expect(cutEqual(RECT, 0, 1)).toMatchObject({ ok: false });
  });
});

describe('the rings a division leaves', () => {
  it('keeps every corner of the parcel at its own coordinates, with its place, and gives the new ones none', () => {
    const { cut } = ok(cutParallelToArea(RECT, 0, 80));
    const [cutOff, rest] = dividedRings(RECT, [cut.cutOff, cut.rest]);
    expect(cutOff).toHaveLength(4);
    expect(rest).toHaveLength(4);
    const kept = [...cutOff, ...rest].filter((c) => c.from !== null);
    expect(kept).toHaveLength(4);
    for (const corner of kept) {
      expect(RECT.some((p) => p.x === corner.x && p.y === corner.y)).toBe(true);
      expect(corner.from).toEqual([corner.x, corner.y]);
    }
    expect([...cutOff, ...rest].filter((c) => c.from === null)).toHaveLength(4);
  });

  it('gives a ring for every ring of a part: a concave parcel is cut into pieces', () => {
    // A U, open at the top; a line across the prongs makes two rings in the part above it.
    const u = parcel([0, 0], [10, 0], [10, 10], [7, 10], [7, 3], [3, 3], [3, 10], [0, 10]);
    const { cut } = ok(cutParallelToArea(u, 0, 40));
    expect(cut.rest.rings).toHaveLength(2);
    expect(dividedRings(u, [cut.cutOff, cut.rest])).toHaveLength(3);
  });
});
