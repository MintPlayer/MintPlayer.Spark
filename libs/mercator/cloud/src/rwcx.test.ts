import { describe, expect, it } from 'vitest';
import { CLOUD_EXTENSIONS, openCloudFile, readCloudPiece } from './open';
import { memoryFile, pointsOf, problemOf, rwcxFile, type ScanPoint } from './testing';

// docs/mercator_field_scans_PRD.md M2, F10, F11: the SX10's scans, made up by the files document's layout. The proof against the 238 real
// scans is a local script that prints counts only (S10).

/** Points a whole number of millimetres apart, so that their metres print exactly. */
const points = (count: number, from = 0): ScanPoint[] =>
  Array.from({ length: count }, (_, i) => ({ x: 1000 + 3 * (from + i), y: -2000 - (from + i), z: ((from + i) % 700) - 350, brightness: (from + i) % 256 }));

/** A point as `pointsOf` prints it: metres to the millimetre, and the brightness as all of 16 bits. */
const printed = ({ x, y, z, brightness }: ScanPoint): string => [...[x, y, z].map((mm) => (mm / 1000).toFixed(3)), brightness * 257, undefined, undefined].join(' ');

describe('a scan of an SX10', () => {
  it('reads every point, in metres from the instrument\'s axis, with how bright it was', async () => {
    // The first cell ends in the second slab, the second in the third, and the last has fewer than the first slab takes.
    const cells = [points(300), points(1000, 300), points(5, 1300)];
    const bytes = rwcxFile(cells);
    expect((await pointsOf(bytes)).sort()).toEqual(cells.flat().map(printed).sort());
    const [part] = await openCloudFile(memoryFile(bytes));
    expect(part).toMatchObject({
      kind: 'rwcx',
      name: null,
      points: 1305,
      scale: [1e-4, 1e-4, 1e-4],
      offset: [0, 0, 0],
      box: { min: [10000, -33040, -3500], max: [49120, -20000, 3490] },
      has: { brightness: true, kind: false, colors: false },
      crs: null,
    });
  });

  it('reads a slab of more points than a piece has in several pieces, and every point once', async () => {
    // 17 cells of 8,000: the fifth slab has 17 × 4,096 points, more than a piece.
    const cells = Array.from({ length: 17 }, (_, c) => points(8000, 8000 * c));
    const file = memoryFile(rwcxFile(cells));
    const [part] = await openCloudFile(file);
    expect(part.pieces).toBe(7);
    let [count, sum] = [0, 0];
    for (let piece = 0; piece < part.pieces; piece++) {
      const columns = await readCloudPiece(file, part, piece);
      count += columns.count;
      for (let i = 0; i < columns.count; i++) sum += columns.x[i];
    }
    expect([count, sum]).toEqual([136_000, cells.flat().reduce((total, { x }) => total + 10 * x, 0)]);
  });

  it('leaves out a point that is no number, and counts it', async () => {
    const file = memoryFile(rwcxFile([[...points(3), { x: Number.NaN, y: 0, z: 0, brightness: 0 }]]));
    const [part] = await openCloudFile(file);
    const columns = await readCloudPiece(file, part, 0);
    expect([columns.count, columns.lost]).toEqual([3, 1]);
  });

  it('is a kind of file the dialogs ask for', () => {
    expect(CLOUD_EXTENSIONS).toContain('.rwcx');
  });

  it('says what is wrong with a scan that is not as its head says', async () => {
    const whole = rwcxFile([points(300), points(1000, 300)]);
    const otherId = whole.slice();
    otherId[56] ^= 0xff;
    expect(await problemOf(whole.subarray(0, whole.length - 4096))).toBe('damaged');
    expect(await problemOf(whole.subarray(0, 1000))).toBe('damaged');
    expect(await problemOf(otherId)).toBe('damaged');
    expect(await problemOf(rwcxFile([points(300)], { count: 301 }))).toBe('damaged');
    expect(await problemOf(rwcxFile([points(300)], { version: 301 }))).toBe('unsupported');
    expect(await problemOf(rwcxFile([[]]))).toBe('empty');
  });
});
