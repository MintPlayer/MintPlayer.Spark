import { describe, expect, it } from 'vitest';
import { followedBy, mapped, NO_CHANGE, pasteCorner, planOf, placeBaseAt, pointAfterShape, wholePlan, type PasteShape } from './paste-special';

// Paste special's order (surveying PRD D31): the axes, then the mirror, then the scale, in the system about its origin, then the place.

const near = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9));
};
const world = { name: null, origin: [0, 0] as const, angle: 0 };
const shape = (change: Partial<PasteShape>): PasteShape => ({ ...NO_CHANGE, ...change });

describe('paste special', () => {
  it('composes matrices: the first, then the second', () => {
    near(mapped(followedBy([1, 0, 0, 1, 10, 0], [2, 0, 0, 2, 0, 0]), [1, 1]), [22, 2]);
  });

  it('scales in percent and mirrors over an axis of the system, about its origin', () => {
    near(mapped(wholePlan(planOf(shape({ percent: 50 }), world))!, [10, 4]), [5, 2]);
    near(mapped(wholePlan(planOf(shape({ mirror: 'x' }), world))!, [10, 4]), [10, -4]);
    near(mapped(wholePlan(planOf(shape({ mirror: 'y' }), world))!, [10, 4]), [-10, 4]);
  });

  it('works in a turned system: the mirror runs along its axis, not the world one', () => {
    const turned = { name: 'Wall', origin: [100, 200] as const, angle: Math.PI / 2 };
    // The system's X axis points north: a point on it stays when mirrored over it.
    near(mapped(wholePlan(planOf(shape({ mirror: 'x' }), turned))!, [100, 210]), [100, 210]);
    // A point east of the origin is below the axis in the system; mirrored it goes west.
    near(mapped(wholePlan(planOf(shape({ mirror: 'x' }), turned))!, [110, 200]), [90, 200]);
  });

  it('leaves the axes to the worker: the plan has no whole matrix then', () => {
    expect(wholePlan(planOf(shape({ axes: 'front' }), world))).toBeNull();
  });

  it('puts the place last', () => {
    const plan = planOf(shape({ percent: 200 }), world, [1, 0, 0, 1, 1000, 0]);
    near(mapped(wholePlan(plan)!, [1, 1]), [1002, 2]);
  });

  it('puts a survey point where the axes, the mirror and the scale leave it', () => {
    near(pointAfterShape(shape({ axes: 'front' }), world, { x: 150000, y: 170000, height: 8 })!, [150000, 8]);
    near(pointAfterShape(shape({ axes: 'side', percent: 50 }), world, { x: 150000, y: 170000, height: 8 })!, [85000, 4]);
    expect(pointAfterShape(shape({ axes: 'front' }), world, { x: 1, y: 2, height: null })).toBeNull();
    near(pointAfterShape(shape({ mirror: 'y' }), world, { x: 3, y: 4, height: null })!, [-3, 4]);
  });

  it('hangs the shapes by the point they were copied with, or else by their own lower-left corner', () => {
    near(mapped(placeBaseAt([-3, 4], [100, 100]), [-3, 4]), [100, 100]);
    const at = { point: [0, 0] as const, shape: shape({ mirror: 'y' }), ucs: world };
    const places = [[-10, 5], [-2, 1], [0, 7]] as const;
    near(pasteCorner(at, null, places, null), [-10, 1]);
    near(pasteCorner(at, [7, 8], places, null), [-7, 8]);
    near(pasteCorner(at, null, [], null), [0, 0]);
  });

  it('takes the height of an elevation from its shapes, or from the survey point at the copy\'s base point', () => {
    const at = { point: [0, 0] as const, shape: shape({ axes: 'front' }), ucs: world };
    const places = [[150010, 21.1], [150000, 21.3], [150004, 20.9]] as const;
    near(pasteCorner(at, null, places, null), [150000, 20.9]);
    near(pasteCorner(at, [150004, 170000], places, null), [150004, 20.9]);
    near(pasteCorner(at, [150004, 170000], places, 21.2), [150004, 21.2]);
    // In a turned system the corner is along its axes: u runs north and v runs west.
    const turned = { name: 'Wall', origin: [100, 200] as const, angle: Math.PI / 2 };
    near(pasteCorner({ ...at, ucs: turned }, null, [[95, 210], [98, 205]], null), [98, 205]);
  });
});
