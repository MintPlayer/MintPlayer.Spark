import { describe, expect, it } from 'vitest';
import { placementMatrix } from './import-into';

const apply = (m: readonly number[], p: [number, number]): [number, number] => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

describe('placementMatrix', () => {
  it('places by system: the origin and the angle, after the unit scale', () => {
    const placed = placementMatrix({ kind: 'system', ucs: { name: 'S', origin: [100, 200], angle: Math.PI / 2 } }, null, 1);
    const [x, y] = apply(placed!.matrix, [1, 0]);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(201);
  });

  it('scales by the unit scale', () => {
    const placed = placementMatrix({ kind: 'system', ucs: { name: null, origin: [0, 0], angle: 0 } }, null, 0.001);
    expect(apply(placed!.matrix, [1000, 0])[0]).toBeCloseTo(1);
  });

  it('places by CRS: identical systems leave the shapes where they are', () => {
    const placed = placementMatrix({ kind: 'crs', from: 'EPSG:31370', to: 'EPSG:31370' }, [100000, 100000, 100100, 100100], 1);
    expect(placed).not.toBeNull();
    expect(placed!.error).toBeLessThan(0.01);
    const [x, y] = apply(placed!.matrix, [100050, 100050]);
    expect(x).toBeCloseTo(100050, 2);
    expect(y).toBeCloseTo(100050, 2);
  });

  it('refuses a CRS proj4 does not know', () => {
    expect(placementMatrix({ kind: 'crs', from: 'EPSG:999999', to: 'EPSG:31370' }, [0, 0, 10, 10], 1)).toBeNull();
  });
});
