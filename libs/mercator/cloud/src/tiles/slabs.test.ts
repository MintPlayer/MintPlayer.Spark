import { describe, expect, it } from 'vitest';
import type { KeptCloud } from '../kept';
import type { CloudIndex } from './make';
import { gunzipJson, gzipJson, planSlabs, readSlabs, slabName, slabNumber, slabSizes, slabbed } from './slabs';
import type { TileEntry } from './worker';

const box = { min: [0, 0, 0], max: [1, 1, 1] } as const;
const tile = (level: number, x: number, y: number, z: number, bytes: number, file = 'tiles-0.bin', at = 0): TileEntry => ({ level, x, y, z, count: 1, file, at, bytes, box });

describe('planSlabs', () => {
  it('orders the tiles by level and then by place, and a tile is never across two slabs', () => {
    const tiles = [tile(1, 1, 0, 0, 600), tile(0, 0, 0, 0, 500), tile(1, 0, 0, 0, 600), tile(1, 0, 1, 0, 600), tile(2, 0, 0, 0, 100)];
    const { tiles: placed, sizes } = planSlabs(tiles, 1000);
    expect(placed.map(({ from }) => [from.level, from.x, from.y, from.z])).toEqual([[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [1, 0, 1, 0], [2, 0, 0, 0]]);
    // 500 and 600 don't fit one slab of 1000; nothing straddles.
    expect(placed.map(({ to }) => [to.file, to.at])).toEqual([[slabName(1), 0], [slabName(2), 0], [slabName(3), 0], [slabName(4), 0], [slabName(4), 600]]);
    expect(sizes).toEqual([500, 600, 600, 700]);
    for (const { to } of placed) expect(to.at + to.bytes).toBeLessThanOrEqual(sizes[slabNumber(to.file) - 1]);
  });

  it('puts small tiles together up to the limit, and a tile larger than the limit alone', () => {
    const { sizes, tiles: placed } = planSlabs([tile(0, 0, 0, 0, 40), tile(1, 0, 0, 0, 40), tile(1, 1, 0, 0, 40), tile(2, 0, 0, 0, 500)], 100);
    expect(sizes).toEqual([80, 40, 500]);
    expect(placed.at(-1)!.to).toMatchObject({ file: slabName(3), at: 0, bytes: 500 });
  });

  it('keeps each tile\'s other facts and says where the slabs have it', () => {
    const [{ from, to }] = planSlabs([tile(3, 5, 6, 7, 10, 'tiles-2.bin', 99)]).tiles;
    expect(to).toEqual({ ...from, file: 'slab-000001', at: 0 });
    expect(from.at).toBe(99);
  });

  it('is empty for no tiles', () => {
    expect(planSlabs([])).toEqual({ tiles: [], sizes: [] });
  });
});

describe('readSlabs', () => {
  const pack = (name: string, bytes: number[]) => ({ name, bytes: Uint8Array.from(bytes) });
  const packs = [pack('tiles-0.bin', [1, 2, 3, 4, 5, 6]), pack('tiles-1.bin', [7, 8, 9, 10])];
  const disk = {
    open: async (name: string) => {
      const { bytes } = packs.find((p) => p.name === name)!;
      return { size: bytes.length, read: async (at: number, length: number) => bytes.slice(at, at + length) };
    },
  };

  it('puts every tile at its place in its slab, one slab at a time', async () => {
    const plan = planSlabs([tile(1, 0, 0, 0, 3, 'tiles-0.bin', 3), tile(0, 0, 0, 0, 2, 'tiles-1.bin', 1), tile(1, 1, 0, 0, 4, 'tiles-1.bin', 0)], 5);
    const slabs: [number, number[]][] = [];
    for await (const { number, bytes } of readSlabs(plan, disk)) slabs.push([number, [...bytes]]);
    // The root (2 bytes) and the first tile of level 1 (3 bytes) make 5; the other is alone.
    expect(slabs).toEqual([[1, [8, 9, 4, 5, 6]], [2, [7, 8, 9, 10]]]);
  });

  it('can begin at a later slab, for an upload that goes on', async () => {
    const plan = planSlabs([tile(0, 0, 0, 0, 4, 'tiles-1.bin', 0), tile(1, 0, 0, 0, 4, 'tiles-0.bin', 0)], 5);
    const numbers: number[] = [];
    for await (const { number } of readSlabs(plan, disk, 2)) numbers.push(number);
    expect(numbers).toEqual([2]);
  });

  it('refuses a tile that is cut off', async () => {
    const plan = planSlabs([tile(0, 0, 0, 0, 20, 'tiles-0.bin', 0)]);
    await expect(readSlabs(plan, disk).next()).rejects.toThrow(/cut off/);
  });
});

describe('the index', () => {
  const index = (tiles: readonly TileEntry[]) => ({ version: 1, tiles }) as unknown as CloudIndex;
  const kept = (tiles: readonly TileEntry[]): KeptCloud => ({ index: index(tiles), names: ['a.las'], files: [{ name: 'a.las', points: 5 }], scans: { source: 'b'.repeat(32), stations: [1, null] } });

  it('is the kept cloud with its tiles in the slabs, and what else it has unchanged (the scans too)', () => {
    const original = kept([tile(1, 0, 0, 0, 3), tile(0, 0, 0, 0, 2)]);
    const moved = slabbed(original, planSlabs(original.index.tiles));
    expect(moved.index.tiles.map(({ level, file }) => [level, file])).toEqual([[0, 'slab-000001'], [1, 'slab-000001']]);
    expect(moved.scans).toEqual(original.scans);
    expect(moved.names).toEqual(original.names);
    expect(slabSizes(moved.index.tiles)).toEqual([5]);
  });

  it('goes up gzipped and comes back the same', async () => {
    const value = kept([tile(0, 0, 0, 0, 2, 'slab-000001', 0)]);
    const zipped = await gzipJson(value);
    expect(zipped[0]).toBe(0x1f);
    expect(zipped[1]).toBe(0x8b);
    expect(await gunzipJson<KeptCloud>(zipped)).toEqual(value);
  });

  it('knows a slab by its name alone', () => {
    expect(slabName(12)).toBe('slab-000012');
    expect(slabNumber('slab-000012')).toBe(12);
    expect([slabNumber('tiles-0.bin'), slabNumber('slab-12'), slabNumber('index.json')]).toEqual([0, 0, 0]);
  });
});
