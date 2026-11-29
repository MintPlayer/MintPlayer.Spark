import { BELGIAN_LAMBERT_2008, BELGIAN_LAMBERT_72, lccInverse } from './crs';
import { transform, WGS84 } from './transforms';

describe('datum transformations', () => {
  const brussels: [number, number] = [4.35, 50.85];

  it('round-trips WGS 84 through both Belgian grids to a millimetre', () => {
    // Not exactly: proj4js inverts BD72's Helmert by negating its parameters, which is off by 4e-9° (0.4 mm, S6).
    for (const code of [BELGIAN_LAMBERT_72.code, BELGIAN_LAMBERT_2008.code]) {
      const [projected] = transform(WGS84, code, [brussels]);
      const [back] = transform(code, WGS84, [projected]);
      expect(Math.abs(back[0] - brussels[0])).toBeLessThan(1e-8);
      expect(Math.abs(back[1] - brussels[1])).toBeLessThan(1e-8);
    }
  });

  it('shifts BD72 by the order of the datum difference, about a hundred metres', () => {
    // Lambert 72 coordinates read back on BD72 itself (no shift) against the same point on WGS 84.
    const [l72] = transform(WGS84, BELGIAN_LAMBERT_72.code, [brussels]);
    const [lon, lat] = lccInverse(BELGIAN_LAMBERT_72.projection, l72[0], l72[1]);
    const metres = Math.hypot((lon - brussels[0]) * 70_000, (lat - brussels[1]) * 111_000);
    expect(metres).toBeGreaterThan(50);
    expect(metres).toBeLessThan(200);
  });

  it('maps Lambert 72 to Lambert 2008 near the 500 km offset the 2008 grid was designed around', () => {
    const [l72] = transform(WGS84, BELGIAN_LAMBERT_72.code, [brussels]);
    const [l08] = transform(BELGIAN_LAMBERT_72.code, BELGIAN_LAMBERT_2008.code, [l72]);
    expect(Math.abs(l08[0] - l72[0] - 500_000)).toBeLessThan(100);
    expect(Math.abs(l08[1] - l72[1] - 500_000)).toBeLessThan(100);
  });
});
