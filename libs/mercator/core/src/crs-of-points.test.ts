import { PROJECTED_CRS } from './crs';
import { areaOf, crsOfOrigin, crsOfPoints } from './crs-of-points';
import type { Vec2 } from './geometry';

describe('the system a list is in (surveying PRD D10)', () => {
  it('tells the two Lamberts apart by where the points lie', () => {
    expect(crsOfPoints([[150_000, 170_000], [251_000, 121_000]])).toBe('EPSG:31370');
    expect(crsOfPoints([[650_000, 670_000], [751_000, 621_000]])).toBe('EPSG:3812');
  });

  it('says nothing of a system of their own, of points in the sea between, and of no points', () => {
    expect(crsOfPoints([[1000, 1000], [1012, 1040]])).toBeNull();
    expect(crsOfPoints([[450_000, 450_000]])).toBeNull();
    expect(crsOfPoints([])).toBeNull();
  });

  it('lets one point in ten lie elsewhere, and no more', () => {
    const inside = Array.from({ length: 9 }, (_, i): Vec2 => [150_000 + i, 170_000]);
    expect(crsOfPoints([...inside, [0, 0]])).toBe('EPSG:31370');
    expect(crsOfPoints([...inside, [0, 0], [0, 0]])).toBeNull();
  });

  it('keeps the areas of the two apart: no point is in both', () => {
    const [a, b] = ['EPSG:31370', 'EPSG:3812'].map((code) => areaOf(PROJECTED_CRS[code]));
    expect(a[2]).toBeLessThan(b[0]);
    expect(a[3]).toBeLessThan(b[1]);
  });

  it('knows a projection by its false origin, as an instrument names it', () => {
    expect(crsOfOrigin(150_000, 5_400_088)).toBe('EPSG:31370');
    expect(crsOfOrigin(649_328, 665_262)).toBe('EPSG:3812');
    expect(crsOfOrigin(500_000, 0)).toBeNull();
  });
});
