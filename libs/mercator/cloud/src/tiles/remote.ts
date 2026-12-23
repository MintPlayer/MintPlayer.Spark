import type { ByteFile } from '../file';
import type { CloudDisk } from './disk';
import { slabNumber, slabSizes } from './slabs';
import type { TileEntry } from './worker';

// The tiles of a cloud that is on the server and not in this browser (docs/mercator_field_notes_PRD.md D55): a tile is fetched by range from its slab, or
// the whole slab when a view wants most of it, and what was fetched is kept in the cloud's folder, so that the next view of it is local.

/** What the browser keeps of what it fetched; best effort: a failing write only means the next view asks again. */
export interface BlobCache {
  /** Null when `name` isn't there. */
  read(name: string, at: number, length: number): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array): Promise<void>;
}

/** Where the bytes come from: the server's slabs. */
export interface SlabSource {
  range(slab: number, at: number, length: number): Promise<Uint8Array>;
  whole(slab: number): Promise<Uint8Array>;
}

/** When a view has asked for more than this part of a slab, the rest comes with it. */
const MOST_BY_RANGE = 0.5;

const wholeName = (slab: number): string => `s-${slab}`;
const tileName = (slab: number, at: number): string => `t-${slab}-${at}`;

/** The files of a cloud as the server has them: `open` of a slab's name gives bytes that are fetched when they are read. */
export function remoteDisk(tiles: readonly TileEntry[], source: SlabSource, cache: BlobCache, mostByRange = MOST_BY_RANGE): Pick<CloudDisk, 'open'> {
  const sizes = slabSizes(tiles);
  /** Bytes of each slab that were fetched by range and weren't there. */
  const fetched = new Map<number, number>();
  const asked = new Map<string, Promise<Uint8Array>>();
  /** One request for what several readers ask for at once. */
  const once = (name: string, fetch: () => Promise<Uint8Array>): Promise<Uint8Array> => {
    let pending = asked.get(name);
    if (pending === undefined) {
      pending = fetch().finally(() => asked.delete(name));
      asked.set(name, pending);
    }
    return pending;
  };
  const keep = (name: string, bytes: Uint8Array): Promise<void> => cache.write(name, bytes).catch(() => undefined);

  return {
    open: async (name): Promise<ByteFile> => {
      const slab = slabNumber(name);
      if (slab === 0 || slab > sizes.length) throw new DOMException(`There is no ${name}.`, 'NotFoundError');
      const size = sizes[slab - 1];
      return {
        size,
        read: async (at, length) => {
          const whole = await cache.read(wholeName(slab), at, length);
          if (whole !== null) return whole;
          const tile = await cache.read(tileName(slab, at), 0, length);
          if (tile !== null && tile.length === length) return tile;
          const missed = (fetched.get(slab) ?? 0) + length;
          if (missed > mostByRange * size) {
            const all = await once(wholeName(slab), () => source.whole(slab));
            await keep(wholeName(slab), all);
            return all.slice(at, at + length);
          }
          fetched.set(slab, missed);
          const bytes = await once(tileName(slab, at), () => source.range(slab, at, length));
          await keep(tileName(slab, at), bytes);
          return bytes;
        },
      };
    },
  };
}
