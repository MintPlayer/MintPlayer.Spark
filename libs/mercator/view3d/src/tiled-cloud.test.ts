import { describe, expect, it } from 'vitest';
import { bentBounds, type Bend } from './bend';
import { cutPlanes, staysAfter, type Cut } from './cut';
import { lookAt, type Look } from './look';
import { mat4Identity, mat4Multiply, mat4RotateZ, mat4Scale, mat4Translate, transformPoint, type Vec3 } from './math';
import { movedPoints, type PointBlock } from './points';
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

/**
 * A made-up conversion, as Lambert 72's into Lambert 2008's is (docs/mercator_field_scans_PRD.md D41): 500 km away, turned by 25", and not affine,
 * so that one map for a coarse tile would put its points millimetres off.
 */
function madeUpBend(turn = 1.2e-4): Bend {
  const point = (x: number, y: number): readonly [number, number] => {
    const [dx, dy] = [x - FAR[0], y - FAR[1]];
    return [FAR[0] + 499_000_000 + dx * Math.cos(turn) - dy * Math.sin(turn) + 1e-10 * dx * dy, FAR[1] + 500_000_000 + dx * Math.sin(turn) + dy * Math.cos(turn)];
  };
  return {
    point,
    points: ([ox, oy], positions) => {
      const origin = point(ox, oy);
      const converted = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        const [x, y] = point(ox + positions[i], oy + positions[i + 1]);
        [converted[i], converted[i + 1], converted[i + 2]] = [x - origin[0], y - origin[1], positions[i + 2]];
      }
      return { origin, positions: converted };
    },
    near: (x, y) => {
      // Its derivative there, a step each way.
      const [p, east, north] = [point(x, y), point(x + 1, y), point(x, y + 1)];
      const [a, c, b, d] = [east[0] - p[0], east[1] - p[1], north[0] - p[0], north[1] - p[1]];
      return new Float64Array([a, c, 0, 0, b, d, 0, 0, 0, 0, 1, 0, p[0] - a * x - b * y, p[1] - c * x - d * y, 0, 1]);
    },
  };
}

async function blocksOf(cloud: TiledCloud): Promise<PointBlock[]> {
  const all: PointBlock[] = [];
  for await (const block of cloud.pointsAfter([])) all.push(block);
  return all;
}

/** How far the points of `bent` are from where `bend` puts those of `own`, block by block, in mm. */
function farthest(own: readonly PointBlock[], bent: readonly PointBlock[], bend: Bend): number {
  let worst = 0;
  own.forEach(({ origin, positions }, b) => {
    const there = bent[b];
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y] = bend.point(origin[0] + positions[i], origin[1] + positions[i + 1]);
      worst = Math.max(worst, Math.hypot(there.origin[0] + there.positions[i] - x, there.origin[1] + there.positions[i + 1] - y), Math.abs(there.positions[i + 2] - positions[i + 2]));
    }
  });
  return worst;
}

describe('a cloud in tiles', () => {
  it('in another system, converts its points where they are read, a coarse tile as exactly as a fine one, and carries a move through (D41)', async () => {
    const store = madeUpCloud(20_000);
    const [own, bent] = [new TiledCloud(store), new TiledCloud(store)];
    const bend = madeUpBend();
    bent.put(mat4Identity(), bend);
    const [mine, theirs] = [await blocksOf(own), await blocksOf(bent)];
    expect(theirs.map(({ positions }) => positions.length)).toEqual(mine.map(({ positions }) => positions.length));
    expect(farthest(mine, theirs, bend)).toBeLessThan(0.05);
    expect(bent.bounds()).toEqual(bentBounds(own.bounds()!, bend));

    // A move made in the cloud's own numbers moves its converted points where the conversion puts its own moved ones.
    const pivot = at(100_000, 100_000);
    const shift = mat4Multiply(mat4Translate(pivot[0] + 300, pivot[1] - 200, 50), mat4Multiply(mat4RotateZ(0.000_01), mat4Translate(-pivot[0], -pivot[1], 0)));
    for (const cloud of [own, bent]) cloud.move(new Map([[0, shift]]));
    expect(farthest(await blocksOf(own), await blocksOf(bent), bend)).toBeLessThan(0.05);

    // Another conversion reads the tiles again; until then they stand as they were. The look is where the converted cloud stands.
    const [x, y] = bend.point(...at(100_000, 100_000).slice(0, 2) as [number, number]);
    const whole = ask(lookAt([x, y, FAR[2] + 100_000], [x, y, FAR[2]], [0, 0, 1], { kind: 'parallel', halfHeight: 100_000 }));
    await bent.load(whole);
    const reads = store.reads.length;
    bent.put(mat4Identity(), madeUpBend(2e-4));
    expect(bent.ask(whole).complete).toBe(false);
    await bent.load(whole);
    expect(store.reads.length).toBeGreaterThan(reads);
    expect(bent.ask(whole).complete).toBe(true);
  });

  it('moves a part without reading it again, and its box goes with it (docs/mercator_field_scans_PRD.md D23)', async () => {
    const store = madeUpCloud(POINTS);
    const cloud = new TiledCloud(store);
    const whole = ask(fromAbove(100_000, 100_000, 100_000));
    await cloud.load(whole);
    const reads = store.reads.length;
    const { min, max } = cloud.bounds()!;

    cloud.move(new Map([[0, mat4Translate(0, 0, 1000)]]));
    const lifted = cloud.ask(whole);
    expect([lifted.complete, store.reads.length]).toEqual([true, reads]);
    expect(cloud.bounds()!.min).toEqual(min);
    expect(cloud.bounds()!.max[2]).toBeCloseTo(max[2] + 1000, 6);
    for (const { points, moves } of lifted.parts) {
      expect(moves).toBeDefined();
      expect(movedPoints(points!, moves).positions[2]).toBeCloseTo(points!.positions[2] + 1000, 2);
    }

    // A turn about a place far from every block's origin: in the block's own numbers, as exact as its 32-bit points.
    const pivot = at(50_000, 50_000);
    const turn = mat4Multiply(mat4Translate(...pivot), mat4Multiply(mat4RotateZ(0.001), mat4Translate(-pivot[0], -pivot[1], -pivot[2])));
    cloud.move(new Map([[0, turn]]));
    let worst = 0;
    for (const { points, moves } of cloud.ask(whole).parts) {
      const { origin, positions } = points!;
      const moved = movedPoints(points!, moves).positions;
      for (let i = 0; i < positions.length; i += 3 * 97) {
        const expected = transformPoint(turn, [origin[0] + positions[i], origin[1] + positions[i + 1], origin[2] + positions[i + 2]]);
        for (let a = 0; a < 3; a++) worst = Math.max(worst, Math.abs(origin[a] + moved[i + a] - expected[a]));
      }
    }
    expect(worst).toBeLessThan(0.05);

    cloud.move(new Map());
    expect(cloud.ask(whole).parts.every(({ moves }) => moves === undefined)).toBe(true);
    expect(cloud.bounds()).toEqual({ min, max });
  });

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

  it('stands where it is put, as large as it is put, without reading anything again', async () => {
    const store = madeUpCloud(POINTS);
    const cloud = new TiledCloud(store);
    const whole = ask(fromAbove(100_000, 100_000, 100_000));
    await cloud.load(whole);
    const before = cloud.ask(whole).parts;
    const read = store.reads.length;

    // In millimetres instead of metres, twice as high, a quarter turn round its corner, and that corner at 0.
    const place = mat4Multiply(mat4Multiply(mat4RotateZ(Math.PI / 2), mat4Scale(1000, 1000, 2000)), mat4Translate(-FAR[0], -FAR[1], -FAR[2]));
    let told = 0;
    cloud.arrived(() => told++);
    cloud.put(place);
    expect(told).toBe(1);
    const { min, max } = cloud.bounds()!;
    [-200e6, 0, 0].forEach((low, a) => expect(min[a]).toBeCloseTo(low, 3));
    [0, 200e6, 16e6].forEach((high, a) => expect(max[a]).toBeCloseTo(high, 3));

    // The same look at it from there wants the same tiles, and each point is where the place puts it.
    const eye: Vec3 = [-100e6, 100e6, 200e6];
    const same = ask(lookAt(eye, [-100e6, 100e6, 0], [0, 1, 0], { kind: 'parallel', halfHeight: 100e6 }));
    await cloud.load(same);
    const after = cloud.ask(same).parts;
    expect(after).toHaveLength(before.length);
    expect(store.reads).toHaveLength(read);
    after.forEach(({ place: there, points }, i) => {
      const [x, y, z] = points!.positions;
      const expected = transformPoint(place, transformPoint(before[i].place, [x, y, z]));
      transformPoint(there, [x, y, z]).forEach((value, a) => expect(value).toBeCloseTo(expected[a], 3));
    });
  });

  it('keeps showing what it has until it was read anew, and never goes back', async () => {
    const store = madeUpCloud(POINTS);
    let red = 1;
    const slow: (() => void)[] = [];
    let waits = false;
    const cloud = new TiledCloud({
      root: store.root,
      read: async (tile) => {
        const colour = red;
        if (waits) await new Promise<void>((go) => slow.push(go));
        const block = await store.read(tile);
        return { ...block, colors: new Uint8Array(block.positions.length).fill(colour) };
      },
    });
    const top = ask(fromAbove(100_000, 100_000, 100_000), { spacing: 1000 });
    const shown = (): number | undefined => cloud.ask(top).parts[0]?.points!.colors![0];
    await cloud.load(top);
    expect(shown()).toBe(1);

    waits = true;
    red = 2;
    cloud.renew();
    expect(shown()).toBe(1);
    expect(cloud.ask(top).complete).toBe(false);
    red = 3;
    cloud.renew();
    const last = cloud.load(top);
    // The later one arrives first.
    expect(slow).toHaveLength(2);
    slow[1]();
    await last;
    expect(shown()).toBe(3);
    slow[0]();
    await new Promise((done) => setTimeout(done, 5));
    expect(shown()).toBe(3);
    expect(cloud.ask(top).complete).toBe(true);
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
