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
    return this.files.has(name);
  }

  async get(name: string): Promise<ArrayBuffer | null> {
    const size = this.files.get(name);
    if (size === undefined) return null;
    const bytes = await this.directory.read(name);
    this.files.delete(name);
    if (bytes === null) this.total -= size;
    else this.files.set(name, size);
    return bytes;
  }

  async put(name: string, bytes: ArrayBuffer): Promise<void> {
    await this.directory.write(name, bytes);
    this.total += bytes.byteLength - (this.files.get(name) ?? 0);
    this.files.delete(name);
    this.files.set(name, bytes.byteLength);
    // A save's new version of a cell is a new name; the old one is never asked for again (M12, §5.45).
    await this.removeOlderVersions(name);
    await this.trim();
  }

  /** Removes the files of the same item (a name up to its last `~`) whose version, the number after it, is lower. */
  private async removeOlderVersions(name: string): Promise<void> {
    const at = name.lastIndexOf('~');
    const version = at < 0 ? NaN : Number(name.slice(at + 1));
    if (!Number.isInteger(version)) return;
    const item = name.slice(0, at + 1);
    await this.removeWhere((other) => {
      if (other === name || !other.startsWith(item)) return false;
      const older = other.slice(item.length);
      // A longer rest is another item whose name begins with this one's.
      return /^\d+$/.test(older) && Number(older) < version;
    });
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
