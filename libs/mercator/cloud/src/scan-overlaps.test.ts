import { describe, expect, it } from 'vitest';
import type { CloudPart } from './file';
import type { Vec3 } from './match';
import { openCloudFile } from './open';
import { scanOverlaps, scanPoints, type CloudScan } from './scan-overlaps';
import { BASE, memoryDisk, memoryFile, moved, room, textFile } from './testing';
import { makeTiles, tileJob } from './tiles/make';
import { TileWorker, type TileSizes } from './tiles/worker';

// The overlaps of a job's scans from its cloud (docs/mercator_field_scans_PRD.md D25, D37, S17): each scan's points read from the tiles, and the
// scans matched with their nearest scans of other stations.

const SMALL: TileSizes = { batch: 700, unit: 900, leaf: 60, crumb: 8 };

/** Tiles of text files, one part each. */
async function tilesOf(texts: readonly string[]) {
  const files = texts.map((text) => memoryFile(textFile(text)));
  const parts: CloudPart[] = [];
  const fileOf: number[] = [];
  for (const [at, file] of files.entries())
    for (const part of await openCloudFile(file)) {
      parts.push(part);
      fileOf.push(at);
    }
  const job = tileJob(parts, fileOf, SMALL);
  const disk = memoryDisk();
  const index = await makeTiles({ job, hands: [new TileWorker(0, disk, files, job)], remove: disk.remove });
  return { index, disk };
}

const at = (x: number, y: number, z: number): Vec3 => [BASE[0] + x, BASE[1] + y, BASE[2] + z];

describe('scanPoints', () => {
  // A scan whose points lie every half metre along a line from its instrument, out to 80 m; another scan nobody asks for.
  const place = at(0, 0, 0);
  const eye = at(0, 0, 1.5);
  const line = Array.from({ length: 160 }, (_, k) => `${(eye[0] + 0.5 * (k + 1)).toFixed(2)} ${eye[1].toFixed(2)} ${eye[2].toFixed(2)}\n`).join('');
  const other = Array.from({ length: 50 }, (_, k) => `${(eye[0] + k).toFixed(2)} ${(eye[1] + 5).toFixed(2)} 20.00\n`).join('');
  const scan: CloudScan = { part: 0, station: 34, place, eye };

  it('reads the points of the scans asked for, 1 to 60 m from the instrument, relative to the nail', async () => {
    const { index, disk } = await tilesOf([line, other]);
    const points = await scanPoints(index, disk, [scan]);
    expect([...points.keys()]).toEqual([0]);
    const found = points.get(0)!;
    // 1.5 m to 59.5 m: 117 of the 160.
    expect(found.length / 3).toBe(117);
    for (let i = 0; i < found.length; i += 3) {
      const reach = Math.hypot(found[i], found[i + 1], found[i + 2] - 1.5);
      expect(reach).toBeGreaterThan(1);
      expect(reach).toBeLessThan(60);
      expect(found[i + 2]).toBeCloseTo(1.5, 5);
    }
  });

  it('thins a scan with more points than it needs, evenly, to between that many and twice as many', async () => {
    const { index, disk } = await tilesOf([line, other]);
    const found = (await scanPoints(index, disk, [scan], 1, 20)).get(0)!;
    expect(found.length / 3).toBeGreaterThanOrEqual(20);
    expect(found.length / 3).toBeLessThanOrEqual(40);
    const reaches = Array.from({ length: found.length / 3 }, (_, i) => found[i * 3]).sort((a, b) => a - b);
    // From near the instrument to near the end of the range.
    expect(reaches[0]).toBeLessThan(10);
    expect(reaches.at(-1)!).toBeGreaterThan(50);
  });
});

describe('scanOverlaps', () => {
  const placeA = at(3, 4, 0);
  const placeB = at(8, 5, 0);
  const eyeOf = (place: Vec3): Vec3 => [place[0], place[1], place[2] + 1.5];
  const relative = (points: Float64Array, place: Vec3): Float64Array => points.map((value, i) => value - place[i % 3]);
  const error: Vec3 = [0.024, -0.018, 0.02];
  const turn = (0.1 * Math.PI) / 180;
  const scans: CloudScan[] = [
    { part: 0, station: 21, place: placeA, eye: eyeOf(placeA) },
    { part: 1, station: 22, place: placeB, eye: eyeOf(placeB) },
    // A second scan of the first station, and a station 100 m away.
    { part: 2, station: 21, place: placeA, eye: eyeOf(placeA) },
    { part: 3, station: 23, place: at(103, 5, 0), eye: eyeOf(at(103, 5, 0)) },
  ];
  const points = new Map<number, Float64Array>([
    [0, relative(room(0.05, 0, 1), placeA)],
    [1, relative(moved(room(0.05, 0.025, 2), placeB, turn, error), placeB)],
    [2, relative(room(0.05, 0.0125, 3), placeA)],
    [3, relative(moved(room(0.05, 0, 4), placeA, 0, [100, 0, 0]), at(103, 5, 0))],
  ]);

  it('matches each scan with the scans of other stations near it, once for two stations, and finds how the second has to move', () => {
    const steps: number[] = [];
    const overlaps = scanOverlaps(scans, points, (done) => steps.push(done));
    expect(overlaps.map(({ from, to }) => `${from}→${to}`)).toEqual(['21→22']);
    const [overlap] = overlaps;
    // The room's surfaces, each scan's own noise: the error put in, back to half a millimetre, and its turn.
    error.forEach((part, i) => expect(Math.abs(overlap.shift[i] + part)).toBeLessThan(0.0005));
    expect(Math.abs(overlap.turn + turn)).toBeLessThan(1e-5);
    expect(overlap.after).toBeLessThan(0.002);
    expect(overlap.covariance).toHaveLength(16);
    // Scans 0 and 2 of station 21 each with 22's: two pairs, and the progress ends at their number.
    expect(steps).toEqual([0, 1, 2]);
  });
});
