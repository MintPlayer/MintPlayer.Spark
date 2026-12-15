// Tiles of a drawn page (Stage 4 PRD F6, S6, D26). 512 px tiles by level, in 1:2 steps; level 0 is the finest, as in the pyramid of an
// image. Tiles are drawn one at a time, a tile that left the screen is cancelled, and a cache with a memory budget keeps what was drawn,
// so a page is never drawn again for a zoom step that has its tiles. The drawing itself is a `TilePainter`: pdf.js's is in pdf-file.ts.

export const TILE_SIZE = 512;

/** The same shape as the tiles of an image: null for a tile outside the page or one that was cancelled. */
export type TileSource = (level: number, x: number, y: number) => Promise<ImageBitmap | null>;

export type TileBackground = 'paper' | 'transparent';

export interface TileJob {
  /** Pixels per page unit. */
  readonly scale: number;
  /** The tile's top-left corner in the level's pixels. */
  readonly pixelX: number;
  readonly pixelY: number;
  /** The tile's size in pixels (smaller than 512 at the right and bottom edge). */
  readonly width: number;
  readonly height: number;
  readonly background: TileBackground;
  /** What `setLayerKey` was given: a painter that has layers builds its optional-content state from it. */
  readonly layerKey: string;
}

export interface TileTask {
  readonly result: Promise<ImageBitmap | null>;
  /** Stops the drawing; `result` then gives null. */
  cancel(): void;
}

export interface TilePainter {
  paint(job: TileJob): TileTask;
}

export interface PyramidLevel {
  readonly level: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
}

export interface TileServiceOptions {
  /** The page's size in page units, rotation applied. */
  readonly pageWidth: number;
  readonly pageHeight: number;
  /** Pixels per page unit at level 0. Default 4 (288 dpi), lowered so that level 0 is at most `maxLevelPixels` on its long side. */
  readonly resolution?: number;
  /** Default 32768. */
  readonly maxLevelPixels?: number;
  /** The cache budget in bytes of pixels (4 per pixel). Default 128 MB. */
  readonly budgetBytes?: number;
  readonly background?: TileBackground;
  /** Called with a bitmap that leaves the cache. Default: `bitmap.close()`. */
  readonly onEvict?: (bitmap: ImageBitmap) => void;
  /** Called when the painter fails on a tile; the tile then gives null. */
  readonly onError?: (error: unknown) => void;
}

export interface TileStats {
  /** Tiles drawn by the painter (cancelled ones too). */
  readonly painted: number;
  readonly hits: number;
  readonly cancelled: number;
  readonly cachedTiles: number;
  readonly cachedBytes: number;
}

export interface TileService {
  /** The levels, finest first. The last one fits in one tile. */
  readonly levels: readonly PyramidLevel[];
  readonly source: TileSource;
  /**
   * A tile, from the cache or drawn. With a signal that aborts, the request stops and gives null; a tile that nobody waits for any more is
   * cancelled, or left out of the queue.
   */
  getTile(level: number, x: number, y: number, signal?: AbortSignal): Promise<ImageBitmap | null>;
  /** The tiles on the screen: every other tile that is waiting or being drawn is cancelled. */
  retain(visible: Iterable<readonly [level: number, x: number, y: number]>): void;
  /** The layer states as part of the key. The tiles of other states stay in the cache until they age out. */
  setLayerKey(key: string): void;
  setBackground(background: TileBackground): void;
  readonly stats: TileStats;
  dispose(): void;
}

/** The levels of a page: 1:2 steps from `resolution` down to one tile. */
export function pyramidLevels(pageWidth: number, pageHeight: number, resolution = 4, maxLevelPixels = 32768): PyramidLevel[] {
  const longSide = Math.max(pageWidth, pageHeight, 1e-9);
  const base = Math.min(resolution, maxLevelPixels / longSide);
  const levels: PyramidLevel[] = [];
  for (let level = 0; ; level++) {
    const scale = base / 2 ** level;
    const width = Math.max(1, Math.ceil(pageWidth * scale));
    const height = Math.max(1, Math.ceil(pageHeight * scale));
    levels.push({ level, scale, width, height, columns: Math.ceil(width / TILE_SIZE), rows: Math.ceil(height / TILE_SIZE) });
    if (width <= TILE_SIZE && height <= TILE_SIZE) return levels;
  }
}

interface Waiter {
  resolve: (bitmap: ImageBitmap | null) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface Entry {
  readonly key: string;
  readonly job: TileJob;
  readonly level: number;
  readonly x: number;
  readonly y: number;
  readonly waiters: Waiter[];
  task: TileTask | null;
}

const keyOf = (layerKey: string, background: string, level: number, x: number, y: number): string => `${layerKey}|${background}|${level}|${x}|${y}`;

export function createTileService(painter: TilePainter, options: TileServiceOptions): TileService {
  const levels = pyramidLevels(options.pageWidth, options.pageHeight, options.resolution, options.maxLevelPixels);
  const budget = options.budgetBytes ?? 128 * 1024 * 1024;
  const evict = options.onEvict ?? ((bitmap: ImageBitmap) => bitmap.close());
  let layerKey = '';
  let background: TileBackground = options.background ?? 'paper';
  let disposed = false;

  const cache = new Map<string, { bitmap: ImageBitmap; bytes: number }>();
  let cachedBytes = 0;
  let painted = 0;
  let hits = 0;
  let cancelled = 0;
  /** Waiting entries, the latest request last: the latest is drawn first, as it is the nearest to what the user looks at. */
  const queue: Entry[] = [];
  const entries = new Map<string, Entry>();
  let running: Entry | null = null;

  const remember = (key: string, bitmap: ImageBitmap): void => {
    const bytes = bitmap.width * bitmap.height * 4;
    cache.set(key, { bitmap, bytes });
    cachedBytes += bytes;
    for (const [oldKey, old] of cache) {
      if (cachedBytes <= budget || cache.size <= 1) break;
      if (oldKey === key) continue;
      cache.delete(oldKey);
      cachedBytes -= old.bytes;
      evict(old.bitmap);
    }
  };

  const settle = (entry: Entry, bitmap: ImageBitmap | null): void => {
    entries.delete(entry.key);
    for (const waiter of entry.waiters) {
      if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
      waiter.resolve(bitmap);
    }
    entry.waiters.length = 0;
  };

  const drop = (entry: Entry): void => {
    const at = queue.indexOf(entry);
    if (at >= 0) queue.splice(at, 1);
    if (running === entry && entry.task) {
      entry.task.cancel();
      cancelled++;
    } else if (at >= 0) {
      cancelled++;
    }
    settle(entry, null);
  };

  const pump = (): void => {
    if (running || disposed) return;
    const entry = queue.pop();
    if (!entry) return;
    running = entry;
    painted++;
    let task: TileTask;
    try {
      task = painter.paint(entry.job);
    } catch (error) {
      options.onError?.(error);
      running = null;
      settle(entry, null);
      pump();
      return;
    }
    entry.task = task;
    task.result.then(
      (bitmap) => finish(entry, bitmap),
      (error: unknown) => {
        options.onError?.(error);
        finish(entry, null);
      },
    );
  };

  const finish = (entry: Entry, bitmap: ImageBitmap | null): void => {
    if (running === entry) running = null;
    // A bitmap of a tile nobody waits for any more is still worth keeping, unless the service is gone.
    if (bitmap && !disposed) {
      remember(entry.key, bitmap);
    } else if (bitmap) {
      evict(bitmap);
      bitmap = null;
    }
    settle(entry, bitmap);
    pump();
  };

  const getTile = (level: number, x: number, y: number, signal?: AbortSignal): Promise<ImageBitmap | null> => {
    const info = levels[level];
    if (disposed || !info || x < 0 || y < 0 || x >= info.columns || y >= info.rows || signal?.aborted) return Promise.resolve(null);
    const key = keyOf(layerKey, background, level, x, y);
    const hit = cache.get(key);
    if (hit) {
      // Most recently used goes last.
      cache.delete(key);
      cache.set(key, hit);
      hits++;
      return Promise.resolve(hit.bitmap);
    }
    return new Promise<ImageBitmap | null>((resolve) => {
      let entry = entries.get(key);
      if (!entry) {
        const pixelX = x * TILE_SIZE;
        const pixelY = y * TILE_SIZE;
        entry = {
          key,
          level,
          x,
          y,
          waiters: [],
          task: null,
          job: {
            scale: info.scale,
            pixelX,
            pixelY,
            width: Math.min(TILE_SIZE, info.width - pixelX),
            height: Math.min(TILE_SIZE, info.height - pixelY),
            background,
            layerKey,
          },
        };
        entries.set(key, entry);
        queue.push(entry);
      } else {
        // Asked again: it is the latest request now.
        const at = queue.indexOf(entry);
        if (at >= 0) {
          queue.splice(at, 1);
          queue.push(entry);
        }
      }
      const owner = entry;
      const waiter: Waiter = { resolve, signal };
      if (signal) {
        waiter.onAbort = () => {
          const at = owner.waiters.indexOf(waiter);
          if (at < 0) return;
          owner.waiters.splice(at, 1);
          resolve(null);
          if (owner.waiters.length === 0) drop(owner);
        };
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      owner.waiters.push(waiter);
      pump();
    });
  };

  return {
    levels,
    source: (level, x, y) => getTile(level, x, y),
    getTile,
    retain(visible) {
      const keep = new Set<string>();
      for (const [level, x, y] of visible) keep.add(keyOf(layerKey, background, level, x, y));
      for (const entry of [...entries.values()]) if (!keep.has(entry.key)) drop(entry);
    },
    setLayerKey(key) {
      layerKey = key;
    },
    setBackground(value) {
      background = value;
    },
    get stats(): TileStats {
      return { painted, hits, cancelled, cachedTiles: cache.size, cachedBytes };
    },
    dispose() {
      disposed = true;
      for (const entry of [...entries.values()]) drop(entry);
      for (const { bitmap } of cache.values()) evict(bitmap);
      cache.clear();
      cachedBytes = 0;
    },
  };
}
