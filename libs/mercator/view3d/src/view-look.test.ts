import { describe, expect, it } from 'vitest';
import { onScreen } from './look';
import { lookOfView } from './view-look';
import type { Vec3 } from './math';

// A view as a picture (docs/mercator_3d_views_PRD.md D38).

const CUBE = { min: [0, 0, 0] as Vec3, max: [10, 10, 10] as Vec3 };
const FRONT = { direction: [0, 1, 0] as Vec3, up: [0, 0, 1] as Vec3 };
const SIZE = { width: 300, height: 200 };

describe('lookOfView', () => {
  it('shows a cube of 10 mm from the front as 100 by 100 pixels, at 10 pixels a millimetre', () => {
    const look = lookOfView(FRONT, CUBE, SIZE, 10);
    const at = (point: Vec3) => onScreen(look, SIZE.width, SIZE.height, point)!;
    // Its near and its far side alike: there is no perspective.
    for (const y of [0, 10]) {
      expect(at([0, y, 0]).x).toBeCloseTo(100, 6);
      expect(at([0, y, 0]).y).toBeCloseTo(150, 6);
      expect(at([10, y, 10]).x).toBeCloseTo(200, 6);
      expect(at([10, y, 10]).y).toBeCloseTo(50, 6);
    }
  });

  it('fits what there is, by its height or by its width, with room when asked', () => {
    const high = lookOfView(FRONT, CUBE, SIZE);
    const top = (look: typeof high) => onScreen(look, SIZE.width, SIZE.height, [5, 5, 10])!.y;
    expect(top(high)).toBeCloseTo(100 - 100 / 1.02, 6);
    expect(top(lookOfView(FRONT, CUBE, SIZE, null, 0.1))).toBeCloseTo(100 - 80 / 1.02, 6);
    const wide = lookOfView(FRONT, { min: [0, 0, 0], max: [60, 10, 10] }, SIZE);
    expect(onScreen(wide, SIZE.width, SIZE.height, [60, 0, 5])!.x).toBeCloseTo(150 + 150 / 1.02, 6);
  });

  it('has north up from above, and all of the box before the eye', () => {
    const look = lookOfView({ direction: [0, 0, -1], up: [0, 1, 0] }, CUBE, SIZE, 10);
    expect(onScreen(look, SIZE.width, SIZE.height, [5, 10, 0])!.y).toBeCloseTo(50, 6);
    expect(look.eye[2]).toBeGreaterThan(10);
  });
});
