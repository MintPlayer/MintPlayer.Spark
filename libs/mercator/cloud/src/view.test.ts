import { lookAt, mat4Multiply, mat4RotateZ, mat4Translate, TiledCloud, type SceneAsk, type Vec3 } from '@mintplayer/mercator-view3d';
import { describe, expect, it } from 'vitest';
import type { CloudPart } from './file';
import { measureCloud, type CloudMeasure } from './measure';
import { openCloudFile } from './open';
import { fixture, memoryDisk, memoryFile, textFile } from './testing';
import { makeTiles, tileJob, type CloudIndex } from './tiles/make';
import { TileWorker, type TileSizes } from './tiles/worker';
import { CloudTiles, type CloudLook } from './view';

const SMALL: TileSizes = { batch: 700, unit: 900, leaf: 60, crumb: 8 };

async function tilesOf(contents: readonly Uint8Array[]): Promise<{ index: CloudIndex; measure: CloudMeasure; tiles: CloudTiles; opened: string[] }> {
  const files = contents.map(memoryFile);
  const parts: CloudPart[] = [];
  const fileOf: number[] = [];
  for (const [at, file] of files.entries())
    for (const part of await openCloudFile(file)) {
      parts.push(part);
      fileOf.push(at);
    }
  const job = tileJob(parts, fileOf, SMALL);
  const disk = memoryDisk();
  const index = await makeTiles({ job, hands: [new TileWorker(0, disk, files, job), new TileWorker(1, disk, files, job)], remove: disk.remove });
  const opened: string[] = [];
  const measure = await measureCloud(index, disk);
  const counted = {
    open: (name: string) => {
      opened.push(name);
      return disk.open(name);
    },
  };
  return { index, measure, tiles: new CloudTiles(JSON.parse(JSON.stringify(index)) as CloudIndex, counted, measure), opened };
}

/** Everything that a cloud gives: its places, and its colours. */
async function all(tiles: CloudTiles): Promise<{ places: string[]; colors: string[] }> {
  const [places, colors]: [string[], string[]] = [[], []];
  for await (const block of new TiledCloud(tiles).pointsAfter([]))
    for (let i = 0; i < block.positions.length; i += 3) {
      places.push([0, 1, 2].map((a) => (block.origin[a] + block.positions[i + a]).toFixed(2)).join(' '));
      colors.push(block.colors!.slice(i, i + 3).join());
    }
  return { places, colors };
}

/** A field of 60 by 60 m at Belgian coordinates: a point each metre, each 2 cm where the scanner stood, and a pole of 9 m in the middle. */
const field = (from: number, more: (n: number) => string = () => ''): string => {
  const line = (n: number, x: number, y: number, z: number): string => `${(150000 + from + x).toFixed(2)} ${(170000 + y).toFixed(2)} ${(20 + z).toFixed(2)}${more(n)}\n`;
  return [
    ...Array.from({ length: 3600 }, (_, n) => line(n, n % 60, Math.floor(n / 60), (n % 60) / 60)),
    ...Array.from({ length: 900 }, (_, n) => line(n, 10 + (n % 30) / 50, 10 + Math.floor(n / 30) / 50, 0.5)),
    ...Array.from({ length: 90 }, (_, n) => line(n, 30, 30, n / 10)),
  ].join('');
};
const POINTS = 4590;

/** Which of red, green and blue there is most of, and how much of the others, in the lightest of these. */
const hueOf = (colors: Set<string>): string => {
  const lightest = [...colors].map((color) => color.split(',').map(Number)).reduce((a, b) => (Math.max(...b) > Math.max(...a) ? b : a));
  return lightest.map((one) => Math.round((10 * one) / Math.max(...lightest))).join();
};
const show = (colors: CloudLook['colors'], ...hidden: number[]): CloudLook => ({ colors, hidden: new Set(hidden) });

describe('CloudTiles', () => {
  it('gives every point at its place in the files unit, from tiles that hold each other', async () => {
    const text = field(0);
    const { index, tiles, opened } = await tilesOf([textFile(text)]);
    expect(index.tiles.length).toBeGreaterThan(8);
    const expected = text.trim().split('\n').sort();
    expect((await all(tiles)).places.sort()).toEqual(expected);
    // Each file is opened once.
    expect(new Set(opened).size).toBe(opened.length);

    let found = 0;
    const walk = (tile: CloudTiles['root'], spacing: number): void => {
      if (tile.count > 0) found++;
      expect(tile.spacing).toBe(spacing);
      for (const child of tile.children) {
        for (let a = 0; a < 3; a++) {
          expect(child.bounds.min[a]).toBeGreaterThanOrEqual(tile.bounds.min[a]);
          expect(child.bounds.max[a]).toBeLessThanOrEqual(tile.bounds.max[a]);
        }
        walk(child, spacing / 2);
      }
    };
    walk(tiles.root, tiles.root.spacing);
    expect(found).toBe(index.tiles.length);
    expect(tiles.root.bounds.min.map((v) => v.toFixed(2))).toEqual(['150000.00', '170000.00', '20.00']);
    expect(tiles.root.bounds.max.map((v) => v.toFixed(2))).toEqual(['150059.00', '170059.00', '28.90']);
  });

  it('has the tiles above one that stands alone, though they have no points', async () => {
    const { index, measure, tiles } = await tilesOf([textFile(field(0))]);
    const deep = index.tiles.filter(({ level }) => level === Math.max(...index.tiles.map((tile) => tile.level))).slice(0, 2);
    const alone = new CloudTiles({ ...index, tiles: deep }, { open: () => Promise.reject(new Error('not asked for')) }, measure);
    let [level, tile] = [0, alone.root];
    while (tile.count === 0) [level, tile] = [level + 1, tile.children[0]];
    expect(level).toBe(deep[0].level);
    expect(alone.root.count).toBe(0);
    expect(tile.bounds).toEqual(find(tiles.root, tile.id)!.bounds);
    expect((await alone.read(alone.root)).positions).toHaveLength(0);
  });

  it('colours the points by what is asked, and by the next best thing where a part has none', async () => {
    // One list with colours, one that has only brightness, and one with nothing.
    const { tiles } = await tilesOf([textFile(field(0, () => ' 100 10 20 30')), textFile(field(100, (n) => ` ${n % 200}`)), textFile(field(200))]);
    const only = async (colors: CloudLook['colors'], part: number): Promise<Set<string>> => {
      tiles.show(show(colors, ...[0, 1, 2].filter((one) => one !== part)));
      const given = await all(tiles);
      expect(given.places).toHaveLength(POINTS);
      expect(given.places.every((place) => Math.floor((Number(place.split(' ')[0]) - 150000) / 100) === part)).toBe(true);
      return new Set(given.colors);
    };
    const grey = (colors: Set<string>): boolean => [...colors].every((color) => new Set(color.split(',')).size === 1);

    expect([...(await only('own', 0))]).toEqual(['10,20,30']);
    const bright = await only('own', 1);
    expect(grey(bright) && bright.size > 50).toBe(true);
    const high = await only('own', 2);
    expect(!grey(high) && high.size > 20).toBe(true);
    expect(await only('brightness', 1)).toEqual(bright);
    expect((await only('brightness', 0)).size).toBe(1);

    // One colour each, with the points' brightness in it.
    const parts = [await only('part', 0), await only('part', 1), await only('part', 2)];
    expect([parts[0].size, parts[1].size > 50, parts[2].size]).toEqual([1, true, 1]);
    expect(new Set(parts.map(hueOf)).size).toBe(3);
    expect((await only('kind', 0)).size).toBe(1);
  });

  it('knows the colours of the classes, and the heights that most points are at', async () => {
    const { tiles } = await tilesOf([fixture('simple.las')]);
    tiles.show(show('kind'));
    const { colors } = await all(tiles);
    expect(new Set(colors).size).toBeGreaterThan(1);
    const ground = colors.map((color) => color.split(',').map(Number)).filter(([red, green, blue]) => Math.abs(green - (red * 132) / 176) <= 1 && Math.abs(blue - (red * 84) / 176) <= 1);
    expect(ground.length).toBeGreaterThan(0);
    expect(ground.every(([red]) => red >= 88 && red <= 176)).toBe(true);

    // The pole isn't what most points are at.
    const { low, high } = (await tilesOf([textFile(field(0))])).measure.heights;
    expect(low).toBeGreaterThanOrEqual(20);
    expect(high).toBeLessThan(26);
  });

  it('knows the box round nearly all points: with the pole, and without a bird far away', async () => {
    const place = ({ min, max }: { min: readonly number[]; max: readonly number[] }): number[] => [...min, ...max].map((v) => Math.round(v));
    const whole = [150000, 170000, 20, 150059, 170059, 29];
    expect(place((await tilesOf([textFile(field(0))])).measure.main)).toEqual(whole);
    const { index, measure, tiles } = await tilesOf([textFile(`${field(0)}153000.00 171000.00 400.00\n`)]);
    expect(place(tiles.root.bounds)).toEqual([150000, 170000, 20, 153000, 171000, 400]);
    const main = place(measure.main);
    // The room for a chimney is half of what the others take.
    expect(main.slice(0, 3)).toEqual(whole.slice(0, 3));
    expect([main[3] < 150_100, main[4] < 170_100, main[5] < 45, main[5] >= 29]).toEqual([true, true, true, true]);
    const cloud = new TiledCloud(tiles);
    cloud.put(mat4Translate(-150_000, -170_000, 0));
    expect([place(cloud.bounds()!)[3], place(cloud.main()!)[3]]).toEqual([3000, main[3] - 150_000]);
    // Nothing to measure: everything there is.
    expect((await measureCloud({ ...index, tiles: [] }, memoryDisk())).main).toEqual(tiles.root.bounds);
  });

  it('is a cloud that the renderer can ask for a picture', async () => {
    const { tiles } = await tilesOf([textFile(field(0))]);
    const cloud = new TiledCloud(tiles);
    const look = lookAt([150030, 170030, 500], [150030, 170030, 20], [0, 1, 0], { kind: 'parallel', halfHeight: 40 });
    const ask: SceneAsk = { look, width: 1000, height: 1000, cut: [], points: Infinity, spacing: 1 };
    await cloud.load(ask);
    const { parts, complete } = cloud.ask(ask);
    expect(complete).toBe(true);
    expect(parts.reduce((sum, { points }) => sum + points!.positions.length / 3, 0)).toBeGreaterThan(500);
    // A small picture takes the coarsest tile alone.
    const small = { ...ask, width: 20, height: 20, spacing: 20 };
    expect(cloud.ask(small).parts).toHaveLength(1);
  });

  it('puts the points of each part together, and gives a moved part where its move puts it (docs/mercator_field_scans_PRD.md D23)', async () => {
    const { tiles } = await tilesOf([textFile(field(0)), textFile(field(100)), textFile(field(200))]);
    const partOf = (x: number): number => Math.floor((x - 150000) / 100);
    const everyTile = (tile: CloudTiles['root']): CloudTiles['root'][] => [tile, ...tile.children.flatMap(everyTile)];

    tiles.show(show('own', 1));
    let [mixed, wrong] = [0, 0];
    for (const tile of everyTile(tiles.root)) {
      const { origin, positions, slots, parts = [] } = await tiles.read(tile);
      expect(parts).not.toContain(1);
      expect([...parts].sort((a, b) => a - b)).toEqual(parts);
      if (slots === undefined) {
        expect(parts.length).toBeLessThanOrEqual(1);
        continue;
      }
      mixed++;
      for (let i = 0; i < slots.length; i++)
        if ((i > 0 && slots[i] < slots[i - 1]) || partOf(origin[0] + positions[3 * i]) !== parts[slots[i]]) wrong++;
    }
    expect([mixed > 0, wrong]).toEqual([true, 0]);

    tiles.show(show('own'));
    const cloud = new TiledCloud(tiles);
    const byPart = async (): Promise<string[][]> => {
      const places: Vec3[][] = [[], [], []];
      for await (const { origin, positions } of cloud.pointsAfter([]))
        for (let i = 0; i < positions.length; i += 3) {
          const place: Vec3 = [origin[0] + positions[i], origin[1] + positions[i + 1], origin[2] + positions[i + 2]];
          places[partOf(place[0])].push(place);
        }
      return places.map((list) => list.map(key).sort());
    };
    const key = (place: Vec3): string => place.map((v) => v.toFixed(2)).join(' ');
    const before = await byPart();
    // The second scan 5 m higher; the third turned a quarter about its station, which stands far from the cloud's origin.
    const [east, north] = [150230, 170030];
    const turn = mat4Multiply(mat4Translate(east, north, 0), mat4Multiply(mat4RotateZ(Math.PI / 2), mat4Translate(-east, -north, 0)));
    cloud.move(new Map([[1, mat4Translate(0, 0, 5)], [2, turn]]));
    const after = await byPart();
    const parsed = (text: string): Vec3 => text.split(' ').map(Number) as Vec3;
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual(before[1].map(parsed).map(([x, y, z]) => key([x, y, z + 5])).sort());
    expect(after[2]).toEqual(before[2].map(parsed).map(([x, y, z]) => key([east - (y - north), north + (x - east), z])).sort());
  });
});

const find = (tile: CloudTiles['root'], id: string): CloudTiles['root'] | undefined => (tile.id === id ? tile : tile.children.map((child) => find(child, id)).find((one) => one !== undefined));
