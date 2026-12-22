import { describe, expect, it } from 'vitest';
import type { CloudPart } from '../file';
import { openCloudFile } from '../open';
import { fixture, memoryDisk, memoryFile, pointsOf, textFile } from '../testing';
import { makeTiles, roomToMake, tileJob, type CloudIndex, type TileHand } from './make';
import { RECORD, unpackTile, type TilePoints } from './records';
import { TileWorker, type TileEntry, type TileSizes } from './worker';

/** So small that a few thousand points go through everything that a few hundred million do. */
const SMALL: TileSizes = { batch: 700, unit: 900, leaf: 60, crumb: 8 };

async function tiled(contents: readonly Uint8Array[], options: { sizes?: TileSizes; workers?: number; change?: (part: CloudPart) => CloudPart; signal?: AbortSignal } = {}) {
  const files = contents.map(memoryFile);
  const opened = await Promise.all(files.map(openCloudFile));
  const parts = opened.flat().map(options.change ?? ((part) => part));
  const job = tileJob(parts, opened.flatMap((some, file) => some.map(() => file)), options.sizes ?? SMALL);
  const disk = memoryDisk();
  const kinds: Record<string, number> = {};
  const hands: TileHand[] = Array.from({ length: options.workers ?? 3 }, (_, id) => {
    const worker = new TileWorker(id, disk, files, job);
    return {
      run: (task) => {
        kinds[task.kind] = (kinds[task.kind] ?? 0) + 1;
        return worker.run(task);
      },
    };
  });
  const steps: number[] = [];
  const index = await makeTiles({ job, hands, remove: disk.remove, progress: (part) => steps.push(part), signal: options.signal });
  const tiles = await Promise.all(index.tiles.map(async (tile) => ({ tile, points: await unpackTile(await (await disk.open(tile.file)).read(tile.at, tile.bytes), tile.count) })));
  return { index, tiles, disk, kinds, steps };
}

const placeIn = ({ frame }: CloudIndex, points: TilePoints, i: number): number[] =>
  [points.x, points.y, points.z].map((axis, a) => (axis[i] + points.min[a]) * frame.step + frame.origin[a]);

/** As `pointsOf` writes them. */
const written = (index: CloudIndex, tiles: readonly { points: TilePoints }[], { has } = index.parts[0]): string[] =>
  tiles.flatMap(({ points }) =>
    Array.from({ length: points.count }, (_, i) =>
      [
        ...placeIn(index, points, i).map((value) => value.toFixed(3)),
        has.brightness ? points.brightness[i] : undefined,
        has.kind ? points.kind[i] : undefined,
        has.colors ? points.colors.slice(3 * i, 3 * i + 3) : undefined,
      ].join(' '),
    ),
  );

const inside = (index: CloudIndex, { level, x, y, z, box }: TileEntry): boolean => {
  const side = 2 ** (index.cube.bits - level);
  return [x, y, z].every((at, a) => box.min[a] >= index.cube.corner[a] + at * side && box.max[a] < index.cube.corner[a] + (at + 1) * side);
};

/** A cloud of points on a hilly ground, which are always the same. */
function ground(count: number, from = 0): string {
  let seed = 7 + from;
  const next = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => {
    const [x, y] = [from + 80 * next(), 50 * next()];
    return `${x.toFixed(3)} ${y.toFixed(3)} ${(5 * Math.sin(x / 9) + 3 * Math.cos(y / 7)).toFixed(3)}\n`;
  }).join('');
}

describe('roomToMake (docs/mercator_field_scans_PRD.md D30)', () => {
  it('asks more than the largest survey took at most, and a record a point more when the files don\'t say their box', () => {
    const points = 185_059_921;
    // S13: 6,269 MiB on the disk at most, of which 902 MiB were the tiles that stayed.
    expect(roomToMake(points, true)).toBeGreaterThan(6269 * 2 ** 20);
    expect(roomToMake(points, true) / points).toBe(40);
    expect(roomToMake(points, false) - roomToMake(points, true)).toBe(points * RECORD);
  });
});

describe('makeTiles', () => {
  it('keeps every point once, with all of its values', async () => {
    for (const name of ['simple.las', 'with-color.copc.laz']) {
      const { index, tiles } = await tiled([fixture(name)]);
      expect(index.count).toBe(1065);
      expect(written(index, tiles).sort(), name).toEqual((await pointsOf(fixture(name))).sort());
    }
  });

  it('puts each point in the tile that its place says, and divides until the tiles are small', async () => {
    const text = ground(6000);
    const { index, tiles, kinds } = await tiled([textFile(text)]);
    expect(written(index, tiles).sort()).toEqual((await pointsOf(textFile(text))).sort());
    expect(index.tiles.every((tile) => inside(index, tile))).toBe(true);
    // 128 cells on a side: few of so few points share one, so nearly all stay in the outermost tile.
    expect(new Set(index.tiles.map(({ level, x, y, z }) => `${level} ${x} ${y} ${z}`)).size).toBe(index.tiles.length);
    expect(kinds['build']).toBeGreaterThan(4);
    expect(kinds['join']).toBeGreaterThan(0);
  });

  it('leaves the outer tiles a thin selection of all points, and their children the points in between', async () => {
    // A wall of 20 cm by 20 cm, measured every mm: 40,401 points in 201 steps, so 2 of them in a cell.
    const wall = Array.from({ length: 201 }, (_, x) => Array.from({ length: 201 }, (_, z) => `${(x / 1000).toFixed(3)} 0.000 ${(z / 1000).toFixed(3)}\n`).join('')).join('');
    const { index, tiles } = await tiled([textFile(wall)], { sizes: { batch: 9000, unit: 12_000, leaf: 4000, crumb: 50 } });
    expect(index.count).toBe(40_401);
    expect(tiles.reduce((sum, { points }) => sum + points.count, 0)).toBe(40_401);
    const root = index.tiles.filter(({ level }) => level === 0);
    expect(root).toHaveLength(1);
    // One of every 2 × 2 points, over the whole wall.
    expect(root[0].count).toBe(101 * 101);
    expect(root[0].box.max[0] - root[0].box.min[0]).toBeGreaterThan(198);
  });

  it('gives each file its share of the outer tiles, whichever comes first, and the same tiles each time (docs/mercator_field_scans_PRD.md D39)', async () => {
    // Two scans of one wall: every cell has points of both.
    const wall = Array.from({ length: 201 }, (_, x) => Array.from({ length: 201 }, (_, z) => `${(x / 1000).toFixed(3)} 0.000 ${(z / 1000).toFixed(3)}\n`).join('')).join('');
    const sizes = { batch: 9000, unit: 12_000, leaf: 4000, crumb: 50 };
    const made = await tiled([textFile(wall), textFile(wall)], { sizes });
    const root = made.tiles.find(({ tile }) => tile.level === 0)!.points;
    expect(root.count).toBe(101 * 101);
    // The first file used to take every cell before the second came.
    const second = root.part.filter((part) => part === 1).length / root.count;
    expect(second).toBeGreaterThan(0.45);
    expect(second).toBeLessThan(0.55);
    const byTile = ({ index, tiles }: typeof made): string[] =>
      tiles.map(({ tile, points }) => `${tile.level} ${tile.x} ${tile.y} ${tile.z}: ${written(index, [{ points }]).map((point, i) => `${point} ${points.part[i]}`).sort().join(',')}`).sort();
    expect(byTile(await tiled([textFile(wall), textFile(wall)], { sizes, workers: 2 }))).toEqual(byTile(made));
  }, 30_000); // two scans of 40,401 points, tiled twice: 2.2 s on an idle CI runner, 5.0 s beside two other suites (PR #935), past vitest's default 5 s

  it('sorts again when a file is wrong about its box, or says nothing of it', async () => {
    const wrong = await tiled([fixture('simple.las')], { change: (part) => ({ ...part, box: { min: part.box!.min, max: part.box!.min.map((low) => low + 50) as unknown as [number, number, number] } }) });
    expect(wrong.kinds['sort']).toBeGreaterThan(0);
    expect(written(wrong.index, wrong.tiles).sort()).toEqual((await pointsOf(fixture('simple.las'))).sort());
    expect(wrong.index.tiles.every((tile) => inside(wrong.index, tile))).toBe(true);
  });

  it('is not misled by a point that is far away, or by many points at one place', async () => {
    const text = `${ground(4000)}900000 900000 0\n${'1.000 1.000 1.000\n'.repeat(3000)}`;
    const { index, tiles } = await tiled([textFile(text)]);
    expect(index.count).toBe(7001);
    expect(written(index, tiles).sort()).toEqual((await pointsOf(textFile(text))).sort());
    expect(index.tiles.every((tile) => tile.level > index.cube.bits || inside(index, tile))).toBe(true);
  });

  it('makes one cloud of several files, and knows of which each point is', async () => {
    const [first, second] = [textFile(ground(2000)), textFile(ground(1500, 100).replaceAll('\n', '5\n'))];
    const { index, tiles } = await tiled([first, second]);
    expect(index.parts.map(({ count }) => count)).toEqual([2000, 1500]);
    // The finest of their steps.
    expect(index.frame.step).toBeCloseTo(0.0001, 12);
    const of = (part: number): number[] => tiles.flatMap(({ points }) => [...points.part].flatMap((one, i) => (one === part ? [placeIn(index, points, i)[0]] : [])));
    expect([of(0).length, of(1).length]).toEqual([2000, 1500]);
    expect(Math.max(...of(0))).toBeLessThan(80.1);
    expect(Math.min(...of(1))).toBeGreaterThan(99.9);
  });

  it('leaves nothing behind but the tiles, and says how far it is', async () => {
    const { disk, steps, index } = await tiled([textFile(ground(6000))]);
    expect(disk.names().every((name) => name.startsWith('tiles-'))).toBe(true);
    expect(new Set(index.tiles.map(({ file }) => file))).toEqual(new Set(disk.names()));
    expect(steps.at(-1)).toBe(1);
    expect(steps.every((step, i) => i === 0 || step >= steps[i - 1])).toBe(true);
  });

  it('stops when it is told to, and when a file is damaged', async () => {
    await expect(tiled([textFile(ground(3000))], { signal: AbortSignal.abort() })).rejects.toThrow();
    const cut = fixture('simple.laz');
    cut.fill(255, 9000, 9400);
    // Damage that decodes to something is seen by nobody; here the coder runs out of bytes.
    await expect(tiled([cut.slice(0, 12_000)])).rejects.toMatchObject({ problem: 'damaged' });
    await expect(tiled([textFile('1 2 3\n')], { change: (part) => ({ ...part, offset: [1e15, 0, 0], scale: [1e-9, 1, 1] }) })).rejects.toMatchObject({ problem: 'empty' });
  });
});
