import { describe, expect, it } from 'vitest';
import { cachedIn, keepRemote, keptIn, type KeptCloud } from '../kept';
import { remoteDisk, type BlobCache, type SlabSource } from './remote';
import { slabName } from './slabs';
import type { TileEntry } from './worker';

const box = { min: [0, 0, 0], max: [1, 1, 1] } as const;
const tile = (slab: number, at: number, bytes: number): TileEntry => ({ level: 0, x: at, y: 0, z: 0, count: 1, file: slabName(slab), at, bytes, box });

/** Slab 1 has 100 bytes, each the number of its place; slab 2 has 10. */
const slabs = new Map<number, Uint8Array>([
  [1, Uint8Array.from({ length: 100 }, (_, i) => i)],
  [2, Uint8Array.from({ length: 10 }, (_, i) => 200 + i)],
]);
const tiles = [tile(1, 0, 10), tile(1, 10, 10), tile(1, 20, 10), tile(1, 30, 10), tile(1, 40, 60), tile(2, 0, 10)];

function setup(failWrites = false) {
  const calls: string[] = [];
  const source: SlabSource = {
    range: async (slab, at, length) => {
      calls.push(`range ${slab} ${at} ${length}`);
      return slabs.get(slab)!.slice(at, at + length);
    },
    whole: async (slab) => {
      calls.push(`whole ${slab}`);
      return slabs.get(slab)!.slice();
    },
  };
  const files = new Map<string, Uint8Array>();
  const cache: BlobCache = {
    read: async (name, at, length) => files.get(name)?.slice(at, at + length) ?? null,
    write: async (name, bytes) => {
      if (failWrites) throw new DOMException('full', 'QuotaExceededError');
      files.set(name, bytes);
    },
  };
  return { calls, files, disk: remoteDisk(tiles, source, cache) };
}

describe('remoteDisk', () => {
  it('knows the size of each slab from the index, and has no other file', async () => {
    const { disk } = setup();
    expect((await disk.open(slabName(1))).size).toBe(100);
    expect((await disk.open(slabName(2))).size).toBe(10);
    await expect(disk.open(slabName(3))).rejects.toMatchObject({ name: 'NotFoundError' });
    await expect(disk.open('tiles-0.bin')).rejects.toMatchObject({ name: 'NotFoundError' });
  });

  it('fetches a tile by range once, and the second time reads what it kept', async () => {
    const { disk, calls, files } = setup();
    const slab = await disk.open(slabName(1));
    expect([...(await slab.read(10, 10))]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect([...(await slab.read(10, 10))]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(calls).toEqual(['range 1 10 10']);
    expect([...files.keys()]).toEqual(['t-1-10']);
  });

  it('asks once for what two readers ask at once', async () => {
    const { disk, calls } = setup();
    const slab = await disk.open(slabName(1));
    const [a, b] = await Promise.all([slab.read(0, 10), slab.read(0, 10)]);
    expect([...a]).toEqual([...b]);
    expect(calls).toEqual(['range 1 0 10']);
  });

  it('takes the whole slab when a view wants most of it, and reads everything else from it', async () => {
    const { disk, calls } = setup();
    const slab = await disk.open(slabName(1));
    await slab.read(0, 10);
    await slab.read(10, 10);
    await slab.read(20, 10);
    await slab.read(30, 10);
    // 40 of 100 fetched by range; this tile would make 100.
    expect([...(await slab.read(40, 60)).slice(0, 3)]).toEqual([40, 41, 42]);
    expect(calls.at(-1)).toBe('whole 1');
    expect(calls).toHaveLength(5);
    // Now nothing is asked any more, also not for a tile that was never read.
    expect([...(await slab.read(25, 3))]).toEqual([25, 26, 27]);
    expect(calls).toHaveLength(5);
  });

  it('counts each slab for itself', async () => {
    const { disk, calls } = setup();
    await (await disk.open(slabName(1))).read(0, 45);
    await (await disk.open(slabName(2))).read(0, 4);
    // Slab 1's 45 bytes don't make slab 2's 4 a whole one: each is counted by itself.
    expect(calls).toEqual(['range 1 0 45', 'range 2 0 4']);
  });

  it('still answers when the browser cannot keep what it fetched', async () => {
    const { disk, calls } = setup(true);
    const slab = await disk.open(slabName(1));
    expect([...(await slab.read(0, 3))]).toEqual([0, 1, 2]);
    expect([...(await slab.read(0, 3))]).toEqual([0, 1, 2]);
    expect(calls).toEqual(['range 1 0 3', 'range 1 0 3']);
  });
});

describe('a cache folder and a cloud that was made here', () => {
  const kept = { index: { version: 1, tiles }, names: [], files: [] } as unknown as KeptCloud;
  const folder = (names: Record<string, string>) => ({
    open: async (name: string) => {
      if (!(name in names)) throw new DOMException('no', 'NotFoundError');
      const bytes = new TextEncoder().encode(names[name]);
      return { size: bytes.length, read: async (at: number, length: number) => bytes.slice(at, at + length) };
    },
  });

  it('is told apart: index.json is a cloud made here, remote.json alone is a cache', async () => {
    const written: Record<string, string> = {};
    await keepRemote({ write: async (name, bytes) => void (written[name] = new TextDecoder().decode(bytes)) }, kept);
    expect(Object.keys(written)).toEqual(['remote.json']);

    const cache = folder(written);
    expect(await keptIn(cache)).toBeNull();
    expect(await cachedIn(cache)).toEqual(kept);

    const made = folder({ 'index.json': JSON.stringify(kept) });
    expect(await keptIn(made)).toEqual(kept);
    expect(await cachedIn(made)).toBeNull();
  });
});
