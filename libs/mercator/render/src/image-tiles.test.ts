import { describe, expect, it } from 'vitest';
import { TILE_PX, TextureCache, TileRequests, imageAdjust, invert, levelCount, levelFor, parentOf, routeTiles, tileKey, tileUnit, visibleTiles } from './image-tiles';

// A picture 2000 x 1000 pixels placed as 2000 x 1000 metres from (5000, 7000): a pixel is a metre.
const picture = { width: 2000, height: 1000, matrix: [2000, 0, 0, 1000, 5000, 7000] as const };

describe('levels', () => {
  it('halves the picture until one tile holds it', () => {
    expect(levelCount(512, 512)).toBe(1);
    expect(levelCount(513, 100)).toBe(2);
    expect(levelCount(2000, 1000)).toBe(3);
    expect(levelCount(40000, 30000)).toBe(8);
  });

  it('takes the level whose pixel is about a screen pixel, never finer than the picture', () => {
    expect(levelFor(0.25, 5)).toBe(0);
    expect(levelFor(1, 5)).toBe(0);
    expect(levelFor(2.5, 5)).toBe(1);
    expect(levelFor(8, 5)).toBe(3);
    expect(levelFor(1000, 5)).toBe(4);
  });
});

describe('visibleTiles', () => {
  it('gives the tiles a world box touches, with their rectangles of the unit square (v up)', () => {
    const tiles = visibleTiles(picture, 0, [5000, 7000, 5600, 7600]);
    // 600 m of a picture 1000 high: its rows count from the top, so the box (the lower part) touches row 0 and row 1.
    expect(tiles.map((t) => [t.x, t.y])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
    expect(tiles[2].unit).toEqual([0, 0, 512 / 2000, 1 - 512 / 1000]);
  });

  it('leaves out what is outside, and a level that needs too many tiles', () => {
    expect(visibleTiles(picture, 0, [0, 0, 100, 100])).toEqual([]);
    expect(visibleTiles(picture, 0, [5000, 7000, 7000, 8000], 3)).toEqual([]);
  });

  it('covers the whole picture at a coarse level with the last, smaller tile reaching the edge', () => {
    const tiles = visibleTiles(picture, 1, [0, 0, 10000, 10000]);
    expect(tiles).toHaveLength(2);
    expect(tiles[1].unit[2]).toBe(1);
    expect(tiles[0].unit[3]).toBe(1);
    expect(tiles[0].unit[1]).toBe(0);
  });

  it('finds the tiles of a turned picture through the inverse of its matrix', () => {
    // A quarter turn about (5000, 7000): x of the picture runs up the world.
    const turned = { width: 2000, height: 1000, matrix: [0, 2000, -1000, 0, 6000, 7000] as const };
    const tiles = visibleTiles(turned, 0, [5000, 7000, 6000, 7500]);
    expect(tiles.length).toBeGreaterThan(0);
    for (const t of tiles) expect(t.x).toBe(0);
  });
});

describe('geometry', () => {
  it('inverts an affine matrix, and refuses one without area', () => {
    const m = [2, 1, -1, 3, 10, 20] as const;
    const inverse = invert(m)!;
    const x = m[0] * 4 + m[2] * 5 + m[4];
    const y = m[1] * 4 + m[3] * 5 + m[5];
    expect(inverse[0] * x + inverse[2] * y + inverse[4]).toBeCloseTo(4, 12);
    expect(inverse[1] * x + inverse[3] * y + inverse[5]).toBeCloseTo(5, 12);
    expect(invert([1, 2, 2, 4, 0, 0])).toBeNull();
  });

  it('gives a tile its rectangle, the last one cut at the picture\'s edge', () => {
    expect(tileUnit(1000, 1000, 0, 1, 1)).toEqual([512 / 1000, 0, 1, 1 - 512 / 1000]);
    expect(TILE_PX).toBe(512);
  });

  it('names the part of the parent that a tile is', () => {
    expect(parentOf(0, 3, 2, 3)).toEqual({ level: 1, x: 1, y: 1, crop: [0.5, 0.5, 1, 1] });
    expect(parentOf(0, 2, 3, 3)).toEqual({ level: 1, x: 1, y: 1, crop: [0, 0, 0.5, 0.5] });
    expect(parentOf(2, 0, 0, 3)).toBeNull();
  });

  it('keys tiles by picture, level and place', () => {
    expect(tileKey('a.png', 2, 3, 4)).toBe('a.png@2/3/4');
  });

  it('maps AutoCAD\'s brightness, contrast and fade: 50, 50, 0 changes nothing', () => {
    expect(imageAdjust(50, 50, 0)).toEqual({ shift: 0, slope: 1, fade: 0 });
    expect(imageAdjust(100, 100, 100)).toEqual({ shift: 0.5, slope: 4, fade: 1 });
    expect(imageAdjust(-5, 500, 0).shift).toBe(-0.5);
  });
});

describe('TextureCache', () => {
  it('evicts the least recently used past its budget, never what this frame used', () => {
    const dropped: string[] = [];
    const cache = new TextureCache<string>(100, (v) => dropped.push(v));
    cache.beginFrame();
    cache.set('a', 'A', 40);
    cache.set('b', 'B', 40);
    cache.beginFrame();
    cache.get('a');
    cache.set('c', 'C', 40);
    // b is the oldest use and went; a was used in this frame.
    expect(dropped).toEqual(['B']);
    expect(cache.has('a')).toBe(true);
    expect(cache.bytes).toBe(80);
    // Everything used this frame stays, even over the budget.
    cache.set('d', 'D', 60);
    expect(cache.bytes).toBeGreaterThan(100);
    cache.beginFrame();
    cache.set('e', 'E', 10);
    expect(cache.bytes).toBeLessThanOrEqual(100);
  });

  it('replaces an entry by disposing the old one, and deletes by key', () => {
    const dropped: string[] = [];
    const cache = new TextureCache<string>(1000, (v) => dropped.push(v));
    cache.set('a@0', '1', 10);
    cache.set('a@0', '2', 10);
    cache.set('a@1', '3', 10);
    cache.set('b@0', '4', 10);
    expect(dropped).toEqual(['1']);
    cache.deleteWhere((k) => k.startsWith('a@'));
    expect(cache.size).toBe(1);
    expect(dropped.sort()).toEqual(['1', '2', '3']);
  });
});

describe('TileRequests', () => {
  const bitmap = (): ImageBitmap => ({ width: 1, height: 1, close: () => undefined }) as ImageBitmap;
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  it('asks a tile once, runs a few at a time and takes the newest first', async () => {
    const requests = new TileRequests(1);
    const order: string[] = [];
    const gates: (() => void)[] = [];
    const load = (key: string) => (): Promise<ImageBitmap | null> => {
      order.push(key);
      return new Promise((resolve) => gates.push(() => resolve(bitmap())));
    };
    const got: string[] = [];
    for (const key of ['a', 'b', 'c', 'a']) requests.request(key, load(key), () => got.push(key));
    // 'a' started at once; 'a' again is running, so it is not asked twice; of b and c, the newer goes first.
    expect(order).toEqual(['a']);
    gates.shift()!();
    await tick();
    expect(order).toEqual(['a', 'c']);
    gates.shift()!();
    await tick();
    gates.shift()!();
    await tick();
    expect(order).toEqual(['a', 'c', 'b']);
    expect(got).toEqual(['a', 'c', 'b']);
    expect(requests.pending).toBe(0);
  });

  it('asks a tile again that was forgotten while it was on its way and then had no bitmap', async () => {
    const requests = new TileRequests();
    const ran: string[] = [];
    // As a picture does whose file just opened: it says that its tiles are to be asked again, and has none for this request.
    const load = async (): Promise<ImageBitmap | null> => {
      ran.push('asked');
      await tick();
      requests.forget(() => true);
      return null;
    };
    requests.request('a', load, () => undefined);
    requests.request('b', load, () => undefined);
    await tick();
    await tick();
    requests.request('a', async () => bitmap(), () => ran.push('a'));
    requests.request('b', async () => null, () => undefined);
    await tick();
    // The second time it is a failure.
    requests.request('b', async () => bitmap(), () => ran.push('b'));
    await tick();
    expect(ran).toEqual(['asked', 'asked', 'a']);
  });

  it('drops what a new frame does not ask for again, and remembers a failure until forgotten', async () => {
    const requests = new TileRequests(1);
    const ran: string[] = [];
    const gate: (() => void)[] = [];
    requests.request('first', () => new Promise((resolve) => gate.push(() => resolve(bitmap()))), () => ran.push('first'));
    requests.request('stale', async () => (ran.push('stale'), null), () => undefined);
    requests.beginFrame();
    gate[0]();
    await tick();
    expect(ran).toEqual(['first']);
    requests.request('missing', async () => null, () => ran.push('never'));
    await tick();
    requests.request('missing', async () => (ran.push('again'), null), () => undefined);
    await tick();
    expect(ran).toEqual(['first']);
    requests.forget((k) => k === 'missing');
    requests.request('missing', async () => (ran.push('again'), null), () => undefined);
    await tick();
    expect(ran).toEqual(['first', 'again']);
  });

  it('treats a throwing source as a failure', async () => {
    const requests = new TileRequests();
    requests.request('x', () => Promise.reject(new Error('no')), () => undefined);
    await tick();
    expect(requests.pending).toBe(0);
  });
});

describe('routeTiles', () => {
  it('sends a picture\'s question to the source of its id, and null for an unknown one', async () => {
    const asked: string[] = [];
    const source = routeTiles((id) => (id === 'page' ? async (level, x, y) => (asked.push(`${level}/${x}/${y}`), null) : null));
    await source('page', 1, 2, 3);
    await expect(source('other', 0, 0, 0)).resolves.toBeNull();
    expect(asked).toEqual(['1/2/3']);
  });
});
