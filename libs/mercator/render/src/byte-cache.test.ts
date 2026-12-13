import { ByteCache, cacheFileName, cacheFileVersion, type CacheDirectory } from './byte-cache';

// A directory in memory; `written` counts up, as a file's last-modified time does.
function directory(initial: [name: string, size: number][] = []) {
  const files = new Map<string, { bytes: ArrayBuffer; written: number }>();
  let clock = 0;
  for (const [name, size] of initial) files.set(name, { bytes: new ArrayBuffer(size), written: ++clock });
  const dir: CacheDirectory = {
    entries: async () => [...files].map(([name, f]) => ({ name, size: f.bytes.byteLength, written: f.written })),
    read: async (name) => files.get(name)?.bytes ?? null,
    write: async (name, bytes) => void files.set(name, { bytes, written: ++clock }),
    remove: async (name) => void files.delete(name),
  };
  return { dir, names: () => [...files.keys()].sort() };
}

describe('the viewer\'s cache (D33, PRD §5.17)', () => {
  it('gives back what it was given', async () => {
    const { dir } = directory();
    const cache = await ByteCache.open(dir, 1000);
    expect(await cache.get('a')).toBeNull();
    await cache.put('a', new Uint8Array([1, 2, 3]).buffer);
    expect(new Uint8Array((await cache.get('a'))!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(cache.bytes).toBe(3);
  });

  it('lets what was used longest ago go once over its budget', async () => {
    const { dir, names } = directory();
    const cache = await ByteCache.open(dir, 250);
    await cache.put('a', new ArrayBuffer(100));
    await cache.put('b', new ArrayBuffer(100));
    // Reading a makes b the one used longest ago.
    await cache.get('a');
    await cache.put('c', new ArrayBuffer(100));
    expect(names()).toEqual(['a', 'c']);
    expect(cache.bytes).toBe(200);
  });

  it('takes up a past session\'s files, oldest written first, within its budget', async () => {
    const { dir, names } = directory([
      ['old', 100],
      ['middle', 100],
      ['new', 100],
    ]);
    const cache = await ByteCache.open(dir, 250);
    expect(names()).toEqual(['middle', 'new']);
    expect(cache.has('old')).toBe(false);
    expect(cache.bytes).toBe(200);
  });

  it('takes an empty file, which a tab that closed while it wrote leaves, as one that is not there', async () => {
    const { dir, names } = directory([['cell~3', 0]]);
    const cache = await ByteCache.open(dir, 250);
    expect(cache.has('cell~3')).toBe(false);
    expect(await cache.get('cell~3')).toBeNull();
    await cache.put('cell~3', new ArrayBuffer(100));
    expect((await cache.get('cell~3'))!.byteLength).toBe(100);
    // One of an older version goes with the next one, as a whole file does.
    await cache.put('cell~4', new ArrayBuffer(100));
    expect(names()).toEqual(['cell~4']);
    expect(cache.bytes).toBe(100);
  });

  it('drops the older versions of an item when a newer one is stored (M12, §5.45)', async () => {
    const { dir, names } = directory();
    const cache = await ByteCache.open(dir, 1000);
    await cache.put(cacheFileName('k~g~5', 2), new ArrayBuffer(10));
    await cache.put(cacheFileName('k~g~5', 3), new ArrayBuffer(10));
    await cache.put(cacheFileName('k~g~50', 1), new ArrayBuffer(10));
    await cache.put(cacheFileName('k~g~r_x', 1), new ArrayBuffer(10));
    expect(names()).toEqual(['k~g~50~1', 'k~g~5~3', 'k~g~r_x~1']);
    await cache.put(cacheFileName('k~g~5', 10), new ArrayBuffer(10));
    // 3 is older than 10 (numerically, not as text); item 50 and the raster are other items.
    expect(names()).toEqual(['k~g~50~1', 'k~g~5~10', 'k~g~r_x~1']);
    expect(cache.bytes).toBe(30);
    // An older version stored late (a tab on an old save) does not displace the newer one.
    await cache.put(cacheFileName('k~g~5', 4), new ArrayBuffer(10));
    expect(names()).toEqual(['k~g~50~1', 'k~g~5~10', 'k~g~5~4', 'k~g~r_x~1']);
  });

  it('drops a past session\'s older version too, and keeps plain names out of it (§5.45)', async () => {
    const { dir, names } = directory([
      ['k~g~5~2', 10],
      ['k~g~6~9', 10],
      ['plain', 10],
    ]);
    const cache = await ByteCache.open(dir, 1000);
    await cache.put(cacheFileName('k~g~5', 3), new ArrayBuffer(10));
    expect(names()).toEqual(['k~g~5~3', 'k~g~6~9', 'plain']);
    await cache.put('plain-too', new ArrayBuffer(10));
    expect(names()).toEqual(['k~g~5~3', 'k~g~6~9', 'plain', 'plain-too']);
  });

  it('reads back the item and version of the names it makes, and only those', () => {
    expect(cacheFileVersion(cacheFileName('k~g~r_x', 12))).toEqual({ item: 'k~g~r_x', version: 12 });
    expect(cacheFileVersion('k~g~r_x')).toBeNull();
    expect(cacheFileVersion('k~g~1e3')).toBeNull();
    expect(cacheFileVersion('plain')).toBeNull();
    expect(() => cacheFileName('x', 1.5)).toThrow(RangeError);
    expect(() => cacheFileName('x', -1)).toThrow(RangeError);
  });

  it('removes what a test picks, and forgets a file gone from under it', async () => {
    const { dir, names } = directory([
      ['d1~g1~x', 10],
      ['d1~g2~x', 10],
      ['d2~g1~x', 10],
    ]);
    const cache = await ByteCache.open(dir);
    await cache.removeWhere((name) => name.startsWith('d1~') && !name.startsWith('d1~g2~'));
    expect(names()).toEqual(['d1~g2~x', 'd2~g1~x']);
    await dir.remove('d2~g1~x');
    expect(await cache.get('d2~g1~x')).toBeNull();
    expect(cache.has('d2~g1~x')).toBe(false);
    expect(cache.bytes).toBe(10);
  });
});
