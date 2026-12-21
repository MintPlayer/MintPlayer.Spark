import { describe, expect, it } from 'vitest';
import { cutPlanes, staysAfter, type Cut } from './cut';
import { lookAt, type Look } from './look';
import type { Vec3 } from './math';
import type { SceneAsk } from './source';
import { FAR, madeUpCloud } from './test-util';
import { TiledCloud, type CloudTile } from './tiled-cloud';

// S10 of docs/mercator_3d_views_PRD.md was run with CLOUD_POINTS=10000000.
const POINTS = Number(process.env['CLOUD_POINTS'] ?? 200_000);

const at = (east: number, north: number, high = 0): Vec3 => [FAR[0] + east, FAR[1] + north, FAR[2] + high];
const fromAbove = (east: number, north: number, halfHeight: number): Look =>
  lookAt(at(east, north, 100_000), at(east, north), [0, 0, 1], { kind: 'parallel', halfHeight });
const ask = (look: Look, more: Partial<SceneAsk> = {}): SceneAsk => ({ look, width: 800, height: 800, cut: [], points: Infinity, spacing: 2, ...more });

const tilesOf = (tile: CloudTile): CloudTile[] => [tile, ...tile.children.flatMap(tilesOf)];

describe('a cloud in tiles', () => {
  it('gives what is there, starts on the rest, and tells when more has come', async () => {
    const cloud = new TiledCloud(madeUpCloud(POINTS));
    let told = 0;
    const stop = cloud.arrived(() => told++);
    const whole = ask(fromAbove(100_000, 100_000, 100_000));
    const first = cloud.ask(whole);
    expect(first).toEqual({ parts: [], complete: false, trimmed: false });

    await cloud.load(whole);
    const then = cloud.ask(whole);
    expect(then.complete).toBe(true);
    expect(then.parts).toHaveLength(told);
    stop();
  });

  it('reads each tile once, however many pictures wait for it', async () => {
    const store = madeUpCloud(POINTS);
    const cloud = new TiledCloud(store);
    const whole = ask(fromAbove(100_000, 100_000, 100_000));
    cloud.ask(whole);
    await Promise.all([cloud.load(whole), cloud.load(whole)]);
    expect(store.reads).toHaveLength(new Set(store.reads).size);
  });

  it('gives a close look the finest tiles that it sees, and only those', async () => {
    const cloud = new TiledCloud(madeUpCloud(POINTS));
    const close = ask(fromAbove(30_000, 30_000, 5_000));
    await cloud.load(close);
    const { parts } = cloud.ask(close);
    // One tile a level over this place, and at the finest level a few that the picture touches.
    expect(parts.length).toBeGreaterThanOrEqual(5);
    expect(parts.length).toBeLessThan(12);
    for (const { bounds } of parts) {
      expect(bounds.min[0]).toBeLessThanOrEqual(at(35_000, 0)[0]);
      expect(bounds.max[0]).toBeGreaterThanOrEqual(at(25_000, 0)[0]);
    }
  });

  it('takes away detail for a budget, and never a place', async () => {
    const store = madeUpCloud(POINTS);
    const cloud = new TiledCloud(store);
    const each = store.root.count;
    const small = ask(fromAbove(100_000, 100_000, 100_000), { points: each * 7, spacing: 0.01 });
    await cloud.load(small);
    const { parts, complete, trimmed } = cloud.ask(small);
    expect({ complete, trimmed, tiles: parts.length }).toEqual({ complete: true, trimmed: true, tiles: 7 });
    expect(parts[0].bounds).toEqual(cloud.bounds());
  });

  it('chooses the detail for the whole picture when only a part is drawn', async () => {
    const cloud = new TiledCloud(madeUpCloud(POINTS));
    const look = fromAbove(100_000, 100_000, 100_000);
    const large = { width: 8192, height: 8192 };
    const corner = ask(look, { ...large, part: { left: 0, right: 0.1, bottom: 0, top: 0.1 } });
    await cloud.load(corner);
    const parts = cloud.ask(corner).parts;
    const smallest = Math.min(...parts.map(({ bounds }) => bounds.max[0] - bounds.min[0]));
    expect(smallest).toBe(200_000 / 16);
    expect(parts.every(({ bounds }) => bounds.min[0] <= at(20_000, 0)[0] && bounds.min[1] <= at(0, 20_000)[1])).toBe(true);
  });

  it('counts its points from an origin of their own, so that 32-bit numbers hold them', async () => {
    const cloud = new TiledCloud(madeUpCloud(POINTS));
    const close = ask(fromAbove(190_000, 190_000, 5_000));
    await cloud.load(close);
    for (const { points, place, bounds } of cloud.ask(close).parts) {
      expect([place[12], place[13], place[14]]).toEqual(points!.origin);
      expect(Math.max(...points!.positions.subarray(0, 300))).toBeLessThanOrEqual(bounds.max[0] - bounds.min[0]);
    }
  });

  it.each<[string, Cut]>([
    ['a slice across', { kind: 'slice', at: at(77_000, 0), normal: [1, 0, 0], thickness: 100 }],
    ['a slice at an angle', { kind: 'slice', at: at(90_000, 60_000, 4_000), normal: [3, 2, 1], thickness: 250 }],
    ['a turned box', { kind: 'box', center: at(120_000, 80_000, 4_000), size: [30_000, 9_000, 3_000], turn: 0.4 }],
    ['one side of a plane', { kind: 'plane', at: at(0, 0, 6_500), normal: [0, 0, -1] }],
  ])('keeps exactly the points that lie in %s', async (_name, cut) => {
    const store = madeUpCloud(POINTS);
    const planes = cutPlanes([cut]);
    // The judge looks at every point of every tile, by itself.
    let expected = 0;
    let sum = 0;
    for (const tile of tilesOf(store.root)) {
      const { origin, positions } = await store.read(tile);
      for (let i = 0; i < positions.length; i += 3) {
        const p = [origin[0] + positions[i], origin[1] + positions[i + 1], origin[2] + positions[i + 2]];
        if (!staysAfter(planes, p)) continue;
        expected++;
        sum += positions[i] + positions[i + 1];
      }
    }
    let found = 0;
    let foundSum = 0;
    for await (const { positions, colors } of new TiledCloud(store).pointsAfter(planes)) {
      found += positions.length / 3;
      expect(colors).toHaveLength(positions.length);
      for (let i = 0; i < positions.length; i += 3) foundSum += positions[i] + positions[i + 1];
    }
    expect(expected).toBeGreaterThan(0);
    expect(found).toBe(expected);
    expect(foundSum / sum).toBeCloseTo(1, 9);
  });

  it('leaves tiles out of a picture that a cut takes away', async () => {
    const cloud = new TiledCloud(madeUpCloud(POINTS));
    const cut = cutPlanes([{ kind: 'slice', at: at(10_000, 0), normal: [1, 0, 0], thickness: 100 }]);
    const sliced = ask(fromAbove(100_000, 100_000, 100_000), { cut, spacing: 0.01 });
    await cloud.load(sliced);
    // One column of tiles a level.
    expect(cloud.ask(sliced).parts).toHaveLength(1 + 2 + 4 + 8 + 16);
  });

  it('says so when a tile can not be read, and when nobody waits any more', async () => {
    const store = madeUpCloud(POINTS);
    const broken = new TiledCloud({ root: store.root, read: (tile) => (tile.id === '1-0-0' ? Promise.reject(new Error('gone')) : store.read(tile)) });
    const whole = ask(fromAbove(100_000, 100_000, 100_000), { spacing: 0.01 });
    expect(broken.ask(whole).complete).toBe(false);
    await expect(broken.load(whole)).rejects.toThrow('gone');
    expect(broken.ask(whole).complete).toBe(false);
    await expect(new TiledCloud(store).load(whole, AbortSignal.abort())).rejects.toThrow();
  });

  it('forgets what was used longest ago, and never what the picture needs', async () => {
    const store = madeUpCloud(POINTS);
    const cloud = new TiledCloud(store, store.root.count * 6);
    const here = ask(fromAbove(30_000, 30_000, 5_000));
    const there = ask(fromAbove(170_000, 170_000, 5_000));
    await cloud.load(here);
    expect(cloud.ask(here).complete).toBe(true);
    await cloud.load(there);
    expect(cloud.ask(there).complete).toBe(true);
    expect(cloud.ask(here).complete).toBe(false);
  });
});
