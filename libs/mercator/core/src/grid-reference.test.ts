import reference from './fixtures/bd72-etrs89-grid.json';
import { transform } from './transforms';
import type { Vec2 } from './geometry';

/**
 * S6: Mercator's transformation from Lambert 72 to Lambert 2008 against NGI's own grid as PROJ 9.5.1 applies it
 * (`be_ign_bd72lb72_etrs89lb08.tif`, accuracy 1 cm). The fixture is a 20 km lattice over Belgium (168 points) written
 * by `apps/Mercator/spikes/s6/reference.py`; each point holds Lambert 72, PROJ's grid result and PROJ's seven-parameter
 * result. With the same grid loaded, proj4js lands within 0.064 mm of PROJ (`spikes/s6/grid-check.mjs`, PRD §5.1).
 */
describe('BD72 to ETRS89 against the NGI grid (S6)', () => {
  const points = reference.points as number[][];
  const l72: Vec2[] = points.map((p) => [p[0], p[1]]);
  const ours = transform('EPSG:31370', 'EPSG:3812', l72);
  const gaps = (x: number, y: number): number[] => points.map((p, i) => Math.hypot(ours[i][0] - p[x], ours[i][1] - p[y]));

  it('applies the same seven-parameter shift as PROJ', () => {
    // Measured 0.16 mm: proj4js inverts the shift approximately (crs.test.ts) and the fixture is rounded to 0.1 mm.
    expect(Math.max(...gaps(4, 5))).toBeLessThan(0.0005);
  });

  it('is decimetres from the grid with seven parameters alone, so the browser needs the grid (D20)', () => {
    const sorted = gaps(2, 3).sort((a, b) => a - b);
    // Measured: p50 11.3 cm, p95 21.7 cm, max 29.7 cm.
    expect(sorted[sorted.length >> 1]).toBeGreaterThan(0.05);
    expect(sorted[sorted.length - 1]).toBeLessThan(0.5);
  });
});
