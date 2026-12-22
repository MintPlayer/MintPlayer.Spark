import type { ScanStation } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { lookInto } from './look';
import { CLOUD_EXTENSIONS, openCloudFile, readCloudPiece } from './open';
import { placeScan } from './rwcx';
import { fixture, memoryFile, pointsOf, problemOf, rwcxFile, type ScanPoint } from './testing';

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

describe('a scan placed from its station', () => {
  const EARTH = 6371000;
  const station = (lambert: boolean, x = 150000): ScanStation => ({ record: 34, place: { x, y: 170000, z: 20 }, instrumentHeight: 1.6, refraction: 0.13, lambert });
  /** Each point read from the placed part, in metres. */
  const placedPoints = async (bytes: Uint8Array, at: ScanStation): Promise<{ part: ReturnType<typeof placeScan>; points: number[][]; whole: number[][] }> => {
    const file = memoryFile(bytes);
    const [opened] = await openCloudFile(file);
    const part = placeScan(opened, at);
    const [points, whole]: number[][][] = [[], []];
    for (let piece = 0; piece < part.pieces; piece++) {
      const { count, x, y, z } = await readCloudPiece(file, part, piece);
      for (let i = 0; i < count; i++) {
        whole.push([x[i], y[i], z[i]]);
        points.push([x[i], y[i], z[i]].map((value, a) => value * part.scale[a] + part.offset[a]));
      }
    }
    return { part, points, whole };
  };

  it('puts each point where its station says, to a tenth of a millimetre', async () => {
    const cells = [points(300), points(1000, 300)];
    const { part, points: placed } = await placedPoints(rwcxFile(cells), station(false));
    expect(part).toMatchObject({ kind: 'rwcx', points: 1300, offset: [150000, 170000, 20], crs: null });
    const want = cells.flat().map(({ x, y, z }) => {
      const [east, north, up] = [x / 1000, y / 1000, z / 1000];
      return [150000 + east, 170000 + north, 20 + 1.6 + up + (0.87 * (east * east + north * north)) / (2 * EARTH)];
    });
    // The reader goes through the slabs, so the order is another; the places are the same. No two points are less than 3 mm apart in x.
    const sorted = (all: readonly number[][]) => [...all].sort((a, b) => a[0] - b[0]);
    const [got, wanted] = [sorted(placed), sorted(want)];
    expect(got.length).toBe(1300);
    got.forEach((point, i) => point.forEach((value, a) => expect(Math.abs(value - wanted[i][a])).toBeLessThanOrEqual(0.00005 + 1e-9)));
  });

  it('has a box that holds every point, and the system of the job on Lambert 72', async () => {
    // Points up to 200 m away, below and above the instrument.
    const far = Array.from({ length: 400 }, (_, i) => ({ x: Math.round(200_000 * Math.sin(i)), y: Math.round(200_000 * Math.cos(i)), z: ((i * 37) % 4000) - 2000, brightness: 7 }));
    const { part, whole } = await placedPoints(rwcxFile([far]), station(true));
    expect(part.crs).toEqual({ epsg: 31370, verticalEpsg: 5710, wkt: null, unit: null });
    const { min, max } = part.box!;
    for (const point of whole) point.forEach((value, a) => expect(value >= min[a] && value <= max[a]).toBe(true));
  });

  it('places only a scan of an SX10', async () => {
    const [las] = await openCloudFile(memoryFile(fixture('simple.las')));
    expect(() => placeScan(las, station(false))).toThrow();
  });

  it('is another cloud when another station places it, and the same one when the station is the same to a tenth of a millimetre', async () => {
    const bytes = rwcxFile([points(300)]);
    const print = async (at?: ScanStation) => (await lookInto([{ name: 'scan.rwcx', file: memoryFile(bytes), ...(at && { station: at }) }])).fingerprint;
    const [alone, placed, again, nearly, moved] = await Promise.all([print(), print(station(true)), print(station(true)), print(station(true, 150000.00004)), print(station(true, 150000.0002))]);
    expect(new Set([alone, placed, moved]).size).toBe(3);
    expect([again, nearly]).toEqual([placed, placed]);
  });
});
