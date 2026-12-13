/**
 * The viewer's cache (D33, PRD §5.17): a drawing's cells and rasters as fetched, kept by name within a budget, so a
 * drawing opened again draws without asking the server for what it already has. A name carries the drawing, its
 * generation, the item and its version, so a name that is there is current, and a save's new version is a new name.
 */

/** A directory of named byte files: the origin-private file system's, or a test's. */
export interface CacheDirectory {
  /** Every file, with its size and when it was written (ms). */
  entries(): Promise<{ name: string; size: number; written: number }[]>;
  /** The file's bytes, or null when it is not there. */
  read(name: string): Promise<ArrayBuffer | null>;
  write(name: string, bytes: ArrayBuffer): Promise<void>;
  remove(name: string): Promise<void>;
}

/** What a file is a version of: the item it belongs to and its version (§5.45). */
export interface CacheVersion {
  readonly item: string;
  readonly version: number;
}

/**
 * The name of an item's file at a version (§5.45): `<item>~<version>`, the one format the cache reads versions from.
 * A caller whose files have versions makes their names here, so the cache and its callers cannot disagree about it.
 */
export function cacheFileName(item: string, version: number): string {
  if (!Number.isSafeInteger(version) || version < 0) throw new RangeError(`A cache version is a whole number, not ${version}.`);
  return `${item}~${version}`;
}

/**
 * The item and version of a name {@link cacheFileName} made, or null for a name without a version. A name that ends in
 * `~` and digits is read as one, so a caller that keeps plain files names them otherwise.
 */
export function cacheFileVersion(name: string): CacheVersion | null {
  const at = name.lastIndexOf('~');
  if (at < 0) return null;
  const digits = name.slice(at + 1);
  return /^\d+$/.test(digits) ? { item: name.slice(0, at), version: Number(digits) } : null;
}

/** 1 GB. */
export const CACHE_BUDGET = 2 ** 30;

/** A directory of the origin-private file system; null where the browser has none (or refuses it). */
export async function opfsDirectory(path: string): Promise<CacheDirectory | null> {
  let directory: FileSystemDirectoryHandle;
  try {
    const root = await navigator.storage.getDirectory();
    directory = await root.getDirectoryHandle(path, { create: true });
  } catch {
    return null;
  }
  const iterable = directory as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> };
  return {
    async entries() {
      const found: { name: string; size: number; written: number }[] = [];
      for await (const [name, handle] of iterable.entries()) {
        if (handle.kind !== 'file') continue;
        const file = await (handle as FileSystemFileHandle).getFile();
        found.push({ name, size: file.size, written: file.lastModified });
      }
      return found;
    },
    async read(name) {
      try {
        return await (await (await directory.getFileHandle(name)).getFile()).arrayBuffer();
      } catch {
        return null;
      }
    },
    async write(name, bytes) {
      const writable = await (await directory.getFileHandle(name, { create: true })).createWritable();
      await writable.write(bytes);
      await writable.close();
    },
    async remove(name) {
      try {
        await directory.removeEntry(name);
      } catch {
        // Gone already.
      }
    },
  };
}

/**
 * Files by name within a budget. What was used longest ago goes first: this session's reads and writes in order, and
 * before them the files a past session wrote, oldest first.
 *
 * An empty file counts as not there: the browser makes a file empty and fills it when its write ends, so a tab that closes
 * in between leaves an empty one, and another tab's write shows as one for a moment. Nothing that is kept here is empty.
 */
export class ByteCache {
  private readonly files = new Map<string, number>();
  private total = 0;

  private constructor(
    private readonly directory: CacheDirectory,
    readonly budget: number,
  ) {}

  static async open(directory: CacheDirectory, budget = CACHE_BUDGET): Promise<ByteCache> {
    const cache = new ByteCache(directory, budget);
    const entries = await directory.entries();
    entries.sort((a, b) => a.written - b.written);
    // A Map keeps its insertion order: the first is the one used longest ago.
    for (const entry of entries) {
      cache.files.set(entry.name, entry.size);
      cache.total += entry.size;
    }
    await cache.trim();
    return cache;
  }

  /** The bytes held. */
  get bytes(): number {
    return this.total;
  }

  has(name: string): boolean {
    return (this.files.get(name) ?? 0) > 0;
  }

  async get(name: string): Promise<ArrayBuffer | null> {
    const size = this.files.get(name) ?? 0;
    if (size === 0) return null;
    const bytes = await this.directory.read(name);
    this.files.delete(name);
    if (bytes === null) this.total -= size;
    else this.files.set(name, size);
    return bytes;
  }

  /**
   * Keeps a file. One named by {@link cacheFileName} drops the files of the same item at a lower version, a past
   * session's too: a save's new version of a cell is a new name, and the old one is never asked for again (M12, §5.45).
   */
  async put(name: string, bytes: ArrayBuffer): Promise<void> {
    await this.directory.write(name, bytes);
    this.total += bytes.byteLength - (this.files.get(name) ?? 0);
    this.files.delete(name);
    this.files.set(name, bytes.byteLength);
    const stored = cacheFileVersion(name);
    if (stored !== null) {
      await this.removeWhere((other) => {
        const known = other === name ? null : cacheFileVersion(other);
        return known !== null && known.item === stored.item && known.version < stored.version;
      });
    }
    await this.trim();
  }

  /** Removes every file a test picks: a drawing's other generations, say. */
  async removeWhere(test: (name: string) => boolean): Promise<void> {
    for (const name of [...this.files.keys()]) if (test(name)) await this.remove(name);
  }

  private async remove(name: string): Promise<void> {
    const size = this.files.get(name);
    if (size === undefined) return;
    this.files.delete(name);
    this.total -= size;
    await this.directory.remove(name);
  }

  private async trim(): Promise<void> {
    for (const name of [...this.files.keys()]) {
      if (this.total <= this.budget) return;
      await this.remove(name);
    }
  }
}
