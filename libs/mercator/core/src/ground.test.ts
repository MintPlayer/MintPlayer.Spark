import { describe, expect, it } from 'vitest';
import { BELGIAN_LAMBERT_2008, BELGIAN_LAMBERT_72, GRS80, lccForward } from './crs';
import type { Vec2 } from './geometry';
import { groundDistance } from './ground';
import { transformPoint } from './transforms';

const DEG = Math.PI / 180;

/** A place at an ellipsoidal height, in space: the straight line between two of them is the ground distance, over a short way. */
function inSpace([lon, lat]: Vec2, height: number): [number, number, number] {
  const f = 1 / GRS80.invF;
  const e2 = f * (2 - f);
  const n = GRS80.a / Math.sqrt(1 - e2 * Math.sin(lat * DEG) ** 2);
  return [(n + height) * Math.cos(lat * DEG) * Math.cos(lon * DEG), (n + height) * Math.cos(lat * DEG) * Math.sin(lon * DEG), (n * (1 - e2) + height) * Math.sin(lat * DEG)];
}

describe('the distance on the ground (surveying PRD D28)', () => {
  const places: readonly (readonly [string, Vec2, Vec2])[] = [
    ['near Brussels, east to west', [4.35, 50.85], [4.36, 50.85]],
    ['near Arlon, south to north', [5.81, 49.68], [5.81, 49.689]],
    ['near Ostend, at an angle', [2.92, 51.22], [2.93, 51.226]],
  ];

  it.each(places)('is what the ellipsoid gives: %s', (_, from, to) => {
    const [a, b] = [from, to].map(([lon, lat]) => lccForward(BELGIAN_LAMBERT_2008.projection, lon, lat) as Vec2);
    for (const height of [0, 250, 650]) {
      // 43 m from sea level to the ellipsoid, as the function takes it.
      const [p, q] = [inSpace(from, height + 43), inSpace(to, height + 43)];
      const straight = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      // The radius is the country's middle one: over a kilometre at 650 m that is worth a tenth of a millimetre.
      expect(Math.abs(groundDistance(BELGIAN_LAMBERT_2008.code, a, b, height)! - straight)).toBeLessThan(3e-4);
    }
  });

  it('is the same in both Belgian systems, where the drawn distances differ', () => {
    const a: Vec2 = [150_000, 170_000];
    const b: Vec2 = [151_000, 170_400];
    const [c, d] = [a, b].map((place) => transformPoint(BELGIAN_LAMBERT_72.code, BELGIAN_LAMBERT_2008.code, place).point);
    expect(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - Math.hypot(d[0] - c[0], d[1] - c[1]))).toBeGreaterThan(1e-3);
    expect(groundDistance(BELGIAN_LAMBERT_72.code, a, b, 60)).toBeCloseTo(groundDistance(BELGIAN_LAMBERT_2008.code, c, d, 60)!, 6);
  });

  it('is longer the higher the ground lies: 1.6 mm over 100 m for each 100 m', () => {
    const a: Vec2 = [650_000, 670_000];
    const b: Vec2 = [650_100, 670_000];
    const at = (height: number) => groundDistance(BELGIAN_LAMBERT_2008.code, a, b, height)!;
    expect((at(100) - at(0)) * 1000).toBeCloseTo(1.567, 2);
  });

  it('says nothing about a system Mercator does not know', () => {
    expect(groundDistance('EPSG:28992', [0, 0], [1, 1], 0)).toBeNull();
  });
});
