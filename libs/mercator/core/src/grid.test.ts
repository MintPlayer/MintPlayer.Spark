import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import reference from './fixtures/bd72-etrs89-grid.json';
import type { Vec2 } from './geometry';
import { loadBd72Grid } from './bd72-grid';
import { approximate, bd72Grid, BD72_GRID_FILE, bd72GridLoaded, crossesBd72, ETRS89, transform, transformPoint } from './transforms';

/**
 * D20 with NGI's grid (PRD §5.25): Lambert 72 to Lambert 2008 through `be_ign_bd72lb72_etrs89lb08.tif`, read by
 * geotiff.js, against PROJ 9.5.1 applying the same grid (S6's 168 points). The grid is the core's `generate` output
 * (`tools/mercator-grids.mjs`), which this project's `test` target depends on.
 */
describe('BD72 to ETRS89 through NGI\'s grid (D20)', () => {
  const points = reference.points as number[][];

  it('is decimetres off until the grid loads, then within a millimetre of PROJ both ways', async () => {
    expect(bd72GridLoaded()).toBe(false);
    expect(bd72Grid()).toBeNull();
    // Lambert 72's (0, 0) is west of the grid's area (2.46° to 6.54° E, 49.45° to 51.57° N).
    const [outside] = transform('EPSG:31370', 'EPSG:3812', [[0, 0]]);
    expect(transformPoint('EPSG:31370', 'EPSG:3812', [150000, 160000]).approximate).toBe(true);
    expect(approximate('EPSG:31370', 'EPSG:3812')).toBe(true);
    expect(approximate('EPSG:3812', ETRS89)).toBe(false);
    expect(crossesBd72('EPSG:31370', ETRS89)).toBe(true);
    expect(crossesBd72('EPSG:3812', ETRS89)).toBe(false);

    const bytes = readFileSync(fileURLToPath(new URL(`../grids/${BD72_GRID_FILE}`, import.meta.url)));
    await loadBd72Grid(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    expect(bd72GridLoaded()).toBe(true);
    expect(approximate('EPSG:31370', 'EPSG:3812')).toBe(false);

    // What goes to a worker: plain values that can be cloned, a shift for every node.
    const grid = bd72Grid()!;
    const posted = structuredClone(grid);
    expect(posted.images.map(({ columns, rows, box, scale }) => ({ columns, rows, box, scale }))).toEqual(grid.images.map(({ columns, rows, box, scale }) => ({ columns, rows, box, scale })));
    // Compared by hand: toEqual takes seconds over the hundred thousand shifts.
    const sameShifts = posted.images.every((image, i) =>
      (['latitude', 'longitude'] as const).every((axis) => image[axis].length === image.columns * image.rows && Array.from(image[axis]).every((shift, node) => shift === grid.images[i][axis][node])),
    );
    expect(sameShifts).toBe(true);

    const l72: Vec2[] = points.map((p) => [p[0], p[1]]);
    const forward = transform('EPSG:31370', 'EPSG:3812', l72);
    const back = transform('EPSG:3812', 'EPSG:31370', points.map((p) => [p[2], p[3]] as Vec2));
    // S6 measured 0.064 mm forward and 0.066 mm back; the fixture is rounded to 0.1 mm.
    expect(Math.max(...points.map((p, i) => Math.hypot(forward[i][0] - p[2], forward[i][1] - p[3])))).toBeLessThan(0.001);
    expect(Math.max(...points.map((p, i) => Math.hypot(back[i][0] - p[0], back[i][1] - p[1])))).toBeLessThan(0.001);

    // Outside the grid's area, PROJ takes another operation, and so does Mercator: the seven parameters, marked "≈".
    expect(transformPoint('EPSG:31370', 'EPSG:3812', [150000, 160000]).approximate).toBe(false);
    expect(transformPoint('EPSG:31370', 'EPSG:3812', [0, 0])).toEqual({ point: outside, approximate: true });
    expect(transformPoint('EPSG:3812', 'EPSG:31370', outside).approximate).toBe(true);
  });
});
