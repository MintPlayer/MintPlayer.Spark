import { describe, expect, it } from 'vitest';
import { directionOfDegrees } from './index';

// The library's own sine and cosine (math/trig.pg), which both builds compute alike.
describe('directionOfDegrees', () => {
  it('gives the axes exactly, without negative zeros', () => {
    const cases: [number, number, number][] = [
      [0, 1, 0], [90, 0, 1], [180, -1, 0], [270, 0, -1], [360, 1, 0], [-90, 0, -1], [450, 0, 1], [-720, 1, 0],
    ];
    for (const [degrees, x, y] of cases) {
      const direction = directionOfDegrees(degrees);
      expect([degrees, direction.x, direction.y]).toEqual([degrees, x, y]);
      expect(Object.is(direction.x, -0) || Object.is(direction.y, -0)).toBe(false);
    }
  });

  it('is within one ULP of V8 up to 45°, where neither reduces the angle', () => {
    // V8's sine and cosine are fdlibm's. Past 45° V8 reduces the radians, whose rounding grows with the angle (2.6e-15
    // at 1000°); the degrees reduce exactly here, so those are compared by symmetry below.
    const ulp = (v: number) => Number.EPSILON * Math.max(Math.abs(v), 0.5);
    for (let degrees = -45; degrees <= 45; degrees += 0.013) {
      const direction = directionOfDegrees(degrees);
      const radians = degrees * (Math.PI / 180);
      expect(Math.abs(direction.x - Math.cos(radians))).toBeLessThanOrEqual(ulp(direction.x));
      expect(Math.abs(direction.y - Math.sin(radians))).toBeLessThanOrEqual(ulp(direction.y));
    }
  });

  it('turns by 90° and 360° exactly', () => {
    for (let degrees = -44.5; degrees <= 44.5; degrees += 0.5) {
      const d = directionOfDegrees(degrees);
      const quarter = directionOfDegrees(degrees + 90);
      const half = directionOfDegrees(degrees + 180);
      const turn = directionOfDegrees(degrees + 720);
      expect([quarter.x, quarter.y]).toEqual([-d.y + 0, d.x + 0]);
      expect([half.x, half.y]).toEqual([-d.x + 0, -d.y + 0]);
      expect([turn.x, turn.y]).toEqual([d.x, d.y]);
    }
  });
});
