import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import check from './fixtures/hbg18-check.json';
import { applyHbg18, clearHbg18, geoidSeparation, HBG18_FILE, hbg18Loaded, ostendHeight } from './hbg18';
import { loadHbg18 } from './hbg18-grid';

/**
 * hBG18 (D27): the grid is the core's `generate` output, `be_ign_hBG18.tif` (tools/mercator-grids.mjs). The check values are NGI's
 * own `hBG18.dat`, which the ReadMe says to use with a bilinear interpolation and H = h - N; the fixture's interpolated places
 * come from a separate implementation in double precision.
 */
describe('hBG18', () => {
  afterEach(() => clearHbg18());

  it('gives nothing before it has loaded', () => {
    expect(hbg18Loaded()).toBe(false);
    expect(geoidSeparation(4.35, 50.85)).toBeNull();
    expect(ostendHeight(4.35, 50.85, 60)).toBeNull();
  });

  it('interpolates bilinearly, and is null outside the nodes', () => {
    // A 2 x 2 grid with a cell of 1° by 1°: N is 10 and 20 on the north row, 30 and 40 on the south one.
    applyHbg18({ west: 0, north: 1, stepLongitude: 1, stepLatitude: 1, columns: 2, rows: 2, values: [10, 20, 30, 40] });
    expect(geoidSeparation(0, 1)).toBe(10);
    expect(geoidSeparation(1, 0)).toBe(40);
    expect(geoidSeparation(0.5, 0.5)).toBe(25);
    expect(geoidSeparation(0.25, 0.75)).toBeCloseTo(10 * 0.5625 + 20 * 0.1875 + 30 * 0.1875 + 40 * 0.0625, 12);
    expect(ostendHeight(0.5, 0.5, 100)).toBe(75);
    expect(geoidSeparation(-0.001, 0.5)).toBeNull();
    expect(geoidSeparation(0.5, 1.001)).toBeNull();
    expect(geoidSeparation(Number.NaN, 0.5)).toBeNull();
  });

  it("agrees with NGI's own nodes and interpolation, through the file PROJ publishes", async () => {
    const bytes = readFileSync(fileURLToPath(new URL(`../grids/${HBG18_FILE}`, import.meta.url)));
    await loadHbg18(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    expect(hbg18Loaded()).toBe(true);
    // The file holds 32-bit floats of values with three decimals: within 5 µm of the .dat.
    for (const [lon, lat, n] of check.nodes) expect(Math.abs(geoidSeparation(lon, lat)! - n)).toBeLessThan(5e-6);
    for (const [lon, lat, n] of check.interpolated) expect(Math.abs(geoidSeparation(lon, lat)! - n)).toBeLessThan(5e-6);
    expect(ostendHeight(4.345, 50.85, 100)).toBeCloseTo(100 - 42.844, 5);
    // Outside Belgium's box, the grid has nothing.
    expect(geoidSeparation(0.5, 50)).toBeNull();
    expect(geoidSeparation(4, 53)).toBeNull();
  });

  it('refuses a file that is not the grid', async () => {
    const bytes = readFileSync(fileURLToPath(new URL('../grids/be_ign_bd72lb72_etrs89lb08.tif', import.meta.url)));
    await expect(loadHbg18(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).rejects.toThrow(/hBG18/);
    expect(hbg18Loaded()).toBe(false);
  });
});
