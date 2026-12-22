import { photographProjector, type ScanPhotograph, type ScanStation } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { viewOf, type CloudPart } from './file';
import { lookInto } from './look';
import { openCloudFile, readCloudPiece } from './open';
import { coloredScan, placeScan, type RwcxPart } from './rwcx';
import { colorRoom, colorScan, colorScans, scansToColor, type ColorPhotograph, type PhotoPixels, type ScanToColor } from './scan-colors';
import { memoryFile, rwcxFile, type ScanPoint } from './testing';

// docs/mercator_field_scans_PRD.md D31, M11: a scan's colours from its photographs, and the scan read with them. The photographs are small and made up,
// and each pixel's colour says which pixel it is. The proof on real photographs is S8a's, a local measurement.

/** A photograph of 64 by 48 pixels with a camera that sees about 26° to either side, looking where `turn` turns down to. */
const photograph = (record: number, turn: readonly [number, number, number]): ScanPhotograph => ({
  record,
  file: `OverviewCamera_${record}.JPG`,
  width: 64,
  height: 48,
  upsideDown: false,
  turn,
  camera: { distortion: [0, 0, 0], decentering: [0, 0], main: { column: 32, row: 24 }, focal: 64, offset: [0, 0, 0], turn: [0, 0, 0] },
});
const EAST = photograph(1, [0, -Math.PI / 2, 0]);
const NORTH = photograph(2, [Math.PI / 2, 0, 0]);

/** Its pixels: red and green from the column and the row, blue from the photograph. */
const pixelsOf = ({ record, width, height }: ScanPhotograph, size = { width, height }): PhotoPixels => {
  const data = new Uint8Array(4 * size.width * size.height);
  for (let row = 0; row < size.height; row++)
    for (let column = 0; column < size.width; column++) data.set([3 * column, 5 * row, 100 + record, 255], 4 * (row * size.width + column));
  return { ...size, data };
};

/** The photographs, each counting how often it was opened. */
const given = (photos: readonly ScanPhotograph[], opened: number[] = [], size?: { width: number; height: number }): ColorPhotograph[] =>
  photos.map((photo, i) => ({
    photograph: photo,
    open: async () => {
      opened[i] = (opened[i] ?? 0) + 1;
      return pixelsOf(photo, size);
    },
  }));

const point = (x: number, y: number, z: number, brightness = 40): ScanPoint => ({ x, y, z, brightness });

/** Each point's colour as the scan's file has the points: the reader keeps their order within a slab, and a cell this small is in one. */
const colorsOf = (colors: Uint8Array): number[][] => Array.from({ length: colors.length / 3 }, (_, i) => [...colors.subarray(3 * i, 3 * i + 3)]);

/** The colour a point should have from a photograph. */
const expected = (photo: ScanPhotograph, { x, y, z }: ScanPoint): number[] => {
  const pixel = photographProjector(photo)(x / 1000, y / 1000, z / 1000)!;
  return [3 * Math.round(pixel.column), 5 * Math.round(pixel.row), 100 + photo.record];
};

describe('a scan coloured from its photographs', () => {
  it('gives each point the colour of its pixel in the photograph whose axis is nearest, and the grey of its brightness when none shows it', async () => {
    // 5 m to the east, 5 m to the north, and straight up, where neither looks.
    const points = [point(5000, 300, -200), point(5000, -900, 700), point(-400, 5000, 100), point(0, 0, 5000, 77)];
    const file = memoryFile(rwcxFile([points]));
    const [part] = (await openCloudFile(file)) as RwcxPart[];
    const opened: number[] = [];
    const steps: number[][] = [];
    const colors = await colorScan(file, part, given([EAST, NORTH], opened), (done, of) => steps.push([done, of]));
    expect(colorsOf(colors)).toEqual([expected(EAST, points[0]), expected(EAST, points[1]), expected(NORTH, points[2]), [77, 77, 77]]);
    expect(opened).toEqual([1, 1]);
    expect(steps).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it('opens no photograph that no point takes, and leaves the grey where a photograph is not as big as its record says', async () => {
    const points = [point(5000, 0, 0, 90)];
    const file = memoryFile(rwcxFile([points]));
    const [part] = (await openCloudFile(file)) as RwcxPart[];
    const opened: number[] = [];
    expect(colorsOf(await colorScan(file, part, given([NORTH, EAST], opened)))).toEqual([expected(EAST, points[0])]);
    expect(opened).toEqual([undefined, 1]);
    expect(colorsOf(await colorScan(file, part, given([EAST], [], { width: 32, height: 48 })))).toEqual([[90, 90, 90]]);
  });

  it("leaves the grey where a photograph can't be opened, and colours the rest", async () => {
    const points = [point(5000, 0, 0, 90), point(0, 5000, 0, 70)];
    const file = memoryFile(rwcxFile([points]));
    const [part] = (await openCloudFile(file)) as RwcxPart[];
    const [north, east] = given([NORTH, EAST]);
    const broken: ColorPhotograph = { ...east, open: () => Promise.reject(new Error('The source image could not be decoded.')) };
    expect(colorsOf(await colorScan(file, part, [north, broken]))).toEqual([[90, 90, 90], expected(NORTH, points[1])]);
  });

  it('takes the photograph next nearest when the nearest doesn\'t show the point', async () => {
    // Two photographs to the east; the first one's main point is on its left edge, so it sees only what is north of its axis.
    const narrow: ScanPhotograph = { ...EAST, record: 3, camera: { ...EAST.camera, main: { column: 0, row: 24 } } };
    const points = [point(5000, -1000, 0), point(5000, 1000, 0)];
    const file = memoryFile(rwcxFile([points]));
    const [part] = (await openCloudFile(file)) as RwcxPart[];
    expect(photographProjector(narrow)(5, -1, 0)).toBeNull();
    expect(colorsOf(await colorScan(file, part, given([narrow, EAST])))).toEqual([expected(EAST, points[0]), expected(narrow, points[1])]);
  });
});

describe('a coloured scan read in pieces', () => {
  it('gives each point its colour, in the order of the file, over pieces and slabs', async () => {
    // 17 cells of 8,000 points: 7 pieces, in slabs that hold some of each cell.
    const cells = Array.from({ length: 17 }, (_, c) => Array.from({ length: 8000 }, (_, i) => point(1000 + 8000 * c + i, -2000, 300)));
    const file = memoryFile(rwcxFile(cells));
    const [opened] = (await openCloudFile(file)) as RwcxPart[];
    // The colour of the point at each place in the file: made from its x, read from the file itself.
    const colors = new Uint8Array(3 * 136_000);
    let i = 0;
    for (const [at, count] of opened.how.runs) {
      const view = viewOf(await file.read(at, 20 * count));
      for (let p = 0; p < 20 * count; p += 20, i++) {
        const x = view.getFloat32(p, true);
        colors.set([x % 256, Math.floor(x / 256) % 256, 7], 3 * i);
      }
    }
    const station: ScanStation = { record: 34, place: { x: 150000, y: 170000, z: 20 }, instrumentHeight: 1.6, refraction: 0.13, lambert: false };
    const part = coloredScan(placeScan(opened, station), 'colors-0');
    expect([part.has.colors, part.how.colors, part.pieces]).toEqual([true, 'colors-0', 7]);
    const disk = async (name: string) => (name === 'colors-0' ? memoryFile(colors) : Promise.reject(new Error(name)));
    let checked = 0;
    for (let piece = 0; piece < part.pieces; piece++) {
      const columns = await readCloudPiece(file, part, piece, disk);
      for (let j = 0; j < columns.count; j++) {
        // x in tenths of a millimetre from the station's place, which is a whole number of metres.
        const x = Math.round((columns.x[j] * part.scale[0] + part.offset[0] - 150000) * 1000);
        expect([...columns.colors!.subarray(3 * j, 3 * j + 3)]).toEqual([x % 256, Math.floor(x / 256) % 256, 7]);
        checked++;
      }
    }
    expect(checked).toBe(136_000);
    await expect(readCloudPiece(file, part, 0)).rejects.toThrow();
  }, 30_000); // 136,000 points coloured: 2.0 s on an idle CI runner, 5.9 s beside two other suites (PR #935), past vitest's default 5 s

  it('is another cloud with its photographs than without, and another again with other photographs', async () => {
    const bytes = rwcxFile([[point(5000, 0, 0)]]);
    const station: ScanStation = { record: 34, place: { x: 150000, y: 170000, z: 20 }, instrumentHeight: 1.6, refraction: 0.13, lambert: true };
    const print = async (photographs?: readonly ScanPhotograph[]) => (await lookInto([{ name: 'scan.rwcx', file: memoryFile(bytes), station, ...(photographs && { photographs }) }])).fingerprint;
    const [without, none, colored, again, other] = await Promise.all([print(), print([]), print([EAST, NORTH]), print([EAST, NORTH]), print([EAST])]);
    expect(new Set([without, colored, other]).size).toBe(3);
    expect([none, again]).toEqual([without, colored]);
  });
});

describe('the scans of a cloud coloured side by side', () => {
  /** A scan of so many points, as `openRwcx` gives it, and a file of another kind. */
  const scan = (points: number): CloudPart => ({ kind: 'rwcx', name: null, points, scale: [1e-4, 1e-4, 1e-4], offset: [0, 0, 0], box: null, has: { brightness: true, kind: false, colors: false }, crs: null, pieces: 1, how: { runs: [], station: null, colors: null } }) as CloudPart;
  const las = { ...scan(5), kind: 'las' } as CloudPart;

  /** Colours that end when they are told to, and what was under way at each start. */
  const colorer = () => {
    const ends = new Map<number, (failure?: Error) => void>();
    const under: number[][] = [];
    const color = (one: ScanToColor<string>, _name: string, progress: (share: number) => void): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        progress(0.5);
        ends.set(one.at, (failure) => (failure === undefined ? resolve() : reject(failure)));
        under.push([...ends.keys()]);
      });
    const end = async (at: number, failure?: Error): Promise<void> => {
      const done = ends.get(at)!;
      ends.delete(at);
      done(failure);
      await new Promise((settle) => setTimeout(settle, 0));
    };
    return { color, end, under };
  };

  it('takes a scan of an SX10 alone in its file, and only one that has something to be coloured from', () => {
    const files = [{ parts: [scan(10)] }, { parts: [las] }, { parts: [scan(20)] }, { parts: [scan(30), scan(40)] }];
    expect(scansToColor(files, (at) => (at === 2 ? null : `photographs of ${at}`)).map(({ at, given }) => [at, given])).toEqual([[0, 'photographs of 0']]);
  });

  it('colours as many side by side as the workers and the room allow, a larger one alone, and marks those it coloured', async () => {
    // Room for two small ones together, not for a third; the large one needs it all.
    const small = 1_000_000;
    const room = 2 * colorRoom(small) + 1;
    const files = [{ parts: [scan(small)] }, { parts: [las] }, { parts: [scan(small)] }, { parts: [scan(small)] }, { parts: [scan(30_000_000)] }];
    const scans = scansToColor(files, (at) => `photographs of ${at}`);
    const { color, end, under } = colorer();
    const shares: number[] = [];
    const done = colorScans({ files, scans, color, workers: 4, room, progress: (share) => shares.push(share) });
    await end(0);
    await end(2);
    await end(3);
    await end(4);
    const { parts, written } = await done;
    expect(under).toEqual([[0], [0, 2], [2, 3], [4]]);
    expect(parts.map(({ kind, has, how }) => [kind, has.colors, (how as RwcxPart['how']).colors ?? null])).toEqual([
      ['rwcx', true, 'colors-0'],
      ['las', false, null],
      ['rwcx', true, 'colors-2'],
      ['rwcx', true, 'colors-3'],
      ['rwcx', true, 'colors-4'],
    ]);
    expect(written).toEqual(['colors-0', 'colors-2', 'colors-3', 'colors-4']);
    // Each scan's half, by its points: the large one weighs ten times the three others.
    expect(shares.at(-1)).toBeCloseTo(0.5, 12);
  });

  it('starts no more once one fails, and fails when those under way are done', async () => {
    const files = [{ parts: [scan(10)] }, { parts: [scan(10)] }, { parts: [scan(10)] }];
    const { color, end, under } = colorer();
    let settled = false;
    const done = colorScans({ files, scans: scansToColor(files, () => 'photographs'), color, workers: 2 }).finally(() => (settled = true));
    const failed = expect(done).rejects.toThrow('broken');
    await end(0, new Error('broken'));
    expect(settled).toBe(false);
    await end(1);
    await failed;
    expect(under).toEqual([[0], [0, 1]]);
  });
});
