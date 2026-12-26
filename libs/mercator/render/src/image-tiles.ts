import type { Matrix } from './draw';

/**
 * The pure half of drawing images and underlay pages on the GPU (annotation PRD D17, D25, D27, D26): which tiles of a
 * picture a view needs, at which level, and a small cache of their textures within a memory budget. The GPU half is
 * `ImagePass` in `image-pass.ts`.
 *
 * A picture is cut in tiles of 512 pixels, in levels that halve it: level 0 is the picture, level 1 is half its width and
 * height, and so on until one tile holds it. Tile (x, y) of level L covers 512 * 2^L pixels of the picture each way, counted
 * from its upper left corner, as an image's rows are. The source of the bitmaps is injected ({@link ImageTileSource}).
 */
export const TILE_PX = 512;

/** Where the bitmaps of a picture's tiles come from: null when there is none (yet, or it failed). */
export type ImageTileSource = (imageId: string, level: number, x: number, y: number) => Promise<ImageBitmap | null>;

/**
 * Routes the tiles of many pictures through one source: `resolve` gives the source of an image id, or null for one that is
 * not known. A page of an underlay has the same shape without the id (`(level, x, y) => Promise<ImageBitmap | null>`, level 0
 * the finest, 512 pixels, the upper left corner the origin of x and y), so its tile service is routed here by its id.
 */
export function routeTiles(resolve: (imageId: string) => ((level: number, x: number, y: number) => Promise<ImageBitmap | null>) | null): ImageTileSource {
  return async (imageId, level, x, y) => resolve(imageId)?.(level, x, y) ?? null;
}

/** A picture to draw: an IMAGE entity, or a page of an underlay, as the collector of `DrawSink.image` made it. */
export interface ImagePlacement {
  /** Unique among the placements; the entity's handle. */
  id: string;
  /** What the tile source is asked for: the image's file, or an underlay's file and page. */
  imageId: string;
  /** The picture in pixels (level 0). */
  width: number;
  height: number;
  /** The unit square onto the world: (0, 0) is the picture's lower left, (1, 1) its upper right (`DrawSink.image`). */
  matrix: Matrix;
  /** The visible area as flat world x, y pairs, null for the whole picture. */
  clip: readonly number[] | null;
  /** The picture shows OUTSIDE its clip (AutoCAD's inverted clip); absent or false: inside. The collector sets it from the entity's clip mode. */
  clipInverted?: boolean;
  /** AutoCAD's 0 to 100: 50 and 50 leave the picture as it is, fade 0 too. */
  brightness: number;
  contrast: number;
  fade: number;
  /** A black-and-white scan whose paper colour is see-through (an image's TransparencyIsOn): near-white pixels are not drawn. */
  seeThrough?: boolean;
  /** A page in one grey scale (an underlay's Monochrome). */
  monochrome?: boolean;
  /** A page that turns its light and dark about on a dark background (an underlay's AdjustForBackground), so black lines show. */
  adaptToBackground?: boolean;
  /** The place among the drawing's entities: pictures draw in this order, under the lines. */
  order: number;
}

/** The levels of a picture: how many halvings until one tile holds it. */
export function levelCount(width: number, height: number): number {
  let levels = 1;
  while (Math.max(width, height) / 2 ** (levels - 1) > TILE_PX) levels++;
  return levels;
}

/**
 * The level whose pixel is about a screen pixel: `picturePerScreen` is how many pixels of the picture one device pixel
 * spans. A picture shown larger than it is takes level 0. The 1e-6 keeps an exact ratio of 2 (4, 8) on its own level when a
 * turned matrix gives 1.9999999.
 */
export function levelFor(picturePerScreen: number, levels: number): number {
  if (!(picturePerScreen > 1)) return 0;
  return Math.min(levels - 1, Math.floor(Math.log2(picturePerScreen) + 1e-6));
}

/** The inverse of an affine matrix; null when it has no area. */
export function invert(m: Matrix): Matrix | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!(Math.abs(det) > 1e-300)) return null;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** One tile to draw: where it is, and the part of the unit square it covers (v from the bottom). */
export interface ImageTile {
  level: number;
  x: number;
  y: number;
  /** [u0, v0, u1, v1] of the unit square. */
  unit: [number, number, number, number];
}

/** A tile's rectangle of the unit square. */
export function tileUnit(width: number, height: number, level: number, x: number, y: number): [number, number, number, number] {
  const span = TILE_PX * 2 ** level;
  return [(x * span) / width, 1 - Math.min(height, (y + 1) * span) / height, Math.min(width, (x + 1) * span) / width, 1 - (y * span) / height];
}

/**
 * The tiles of one level that a world box shows: the box's corners taken to the picture's unit square through the inverse of
 * its matrix, the tiles that rectangle touches. A turned picture gets the box of its turned view, which holds a few tiles
 * more than it shows. `limit` stops a view of a huge picture at a level that would need more tiles than it can draw.
 */
export function visibleTiles(
  placement: Pick<ImagePlacement, 'width' | 'height' | 'matrix'>,
  level: number,
  world: readonly [number, number, number, number],
  limit = 4096,
): ImageTile[] {
  const inverse = invert(placement.matrix);
  if (inverse === null) return [];
  let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of [[world[0], world[1]], [world[2], world[1]], [world[2], world[3]], [world[0], world[3]]] as const) {
    const u = inverse[0] * x + inverse[2] * y + inverse[4];
    const v = inverse[1] * x + inverse[3] * y + inverse[5];
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  if (u1 < 0 || v1 < 0 || u0 > 1 || v0 > 1) return [];
  const span = TILE_PX * 2 ** level;
  const columns = Math.ceil(placement.width / span);
  const rows = Math.ceil(placement.height / span);
  const x0 = Math.max(0, Math.floor((Math.max(0, u0) * placement.width) / span));
  const x1 = Math.min(columns - 1, Math.floor((Math.min(1, u1) * placement.width) / span));
  // Rows count from the top: v = 1 is row 0.
  const y0 = Math.max(0, Math.floor(((1 - Math.min(1, v1)) * placement.height) / span));
  const y1 = Math.min(rows - 1, Math.floor(((1 - Math.max(0, v0)) * placement.height) / span));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > limit) return [];
  const tiles: ImageTile[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) tiles.push({ level, x, y, unit: tileUnit(placement.width, placement.height, level, x, y) });
  }
  return tiles;
}

/** The key a tile is cached and requested by. */
export const tileKey = (imageId: string, level: number, x: number, y: number): string => `${imageId}@${level}/${x}/${y}`;

/**
 * The tile of the next coarser level that holds this one, and the part of it this one is, as a crop of that tile's own unit
 * square (v up): what stands in for a tile whose bitmap has not arrived. Null at the coarsest level.
 */
export function parentOf(level: number, x: number, y: number, levels: number): { level: number; x: number; y: number; crop: [number, number, number, number] } | null {
  if (level + 1 >= levels) return null;
  const px = x >> 1;
  const py = y >> 1;
  const right = x & 1;
  const down = y & 1;
  // The parent's tile is cut into two columns and two rows of children, the first child of a row at the top.
  return { level: level + 1, x: px, y: py, crop: [right * 0.5, down === 0 ? 0.5 : 0, right * 0.5 + 0.5, down === 0 ? 1 : 0.5] };
}

/**
 * Textures within a memory budget, least recently used out first. What a frame has used is never evicted in that frame, so
 * a budget smaller than one view overruns rather than flickers. `T` is a GL texture, or anything in a test.
 */
export class TextureCache<T> {
  private readonly entries = new Map<string, { value: T; bytes: number; frame: number }>();
  private total = 0;
  private current = 0;

  constructor(
    readonly budget: number,
    private readonly dispose: (value: T) => void,
  ) {}

  /** The bytes held. */
  get bytes(): number {
    return this.total;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Starts a frame: what is used from now on is kept until the next one. */
  beginFrame(): void {
    this.current++;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** The texture, marked used in this frame; undefined when it is not held. */
  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    entry.frame = this.current;
    // A Map keeps its insertion order: the oldest use comes first.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, bytes: number): void {
    const old = this.entries.get(key);
    if (old) {
      this.total -= old.bytes;
      this.dispose(old.value);
      this.entries.delete(key);
    }
    this.entries.set(key, { value, bytes, frame: this.current });
    this.total += bytes;
    this.evict();
  }

  private evict(): void {
    if (this.total <= this.budget) return;
    for (const [key, entry] of this.entries) {
      if (this.total <= this.budget) break;
      if (entry.frame === this.current) continue;
      this.entries.delete(key);
      this.total -= entry.bytes;
      this.dispose(entry.value);
    }
  }

  /** Drops what a picture's tiles hold, when the picture goes. */
  deleteWhere(match: (key: string) => boolean): void {
    for (const [key, entry] of this.entries) {
      if (!match(key)) continue;
      this.entries.delete(key);
      this.total -= entry.bytes;
      this.dispose(entry.value);
    }
  }

  clear(): void {
    this.deleteWhere(() => true);
  }
}

/**
 * Asks the tile source for bitmaps, a few at a time, the ones the latest frame wanted first: a pan leaves the tiles it
 * passed unasked. A tile asked for twice is asked once; a failure (null) is remembered so it is not asked again until
 * `forget`.
 */
export class TileRequests {
  private readonly queued = new Map<string, () => Promise<void>>();
  private readonly running = new Set<string>();
  private readonly failed = new Set<string>();
  /** Forgotten while on their way: having no bitmap says nothing then, because the source changed since they were asked. */
  private readonly outdated = new Set<string>();
  private active = 0;

  constructor(
    private readonly concurrency = 6,
  ) {}

  /** A frame is starting: tiles queued by earlier frames and not started are dropped; the frame asks for what it needs. */
  beginFrame(): void {
    this.queued.clear();
  }

  /** Asks for a tile, unless it is on its way or failed. `done` is called with the bitmap when it arrives. */
  request(key: string, load: () => Promise<ImageBitmap | null>, done: (bitmap: ImageBitmap) => void): void {
    if (this.running.has(key) || this.failed.has(key)) return;
    this.queued.delete(key);
    this.queued.set(key, async () => {
      try {
        const bitmap = await load();
        if (bitmap === null) this.fail(key);
        else done(bitmap);
      } catch {
        this.fail(key);
      }
    });
    this.pump();
  }

  forget(match: (key: string) => boolean): void {
    for (const key of [...this.failed]) if (match(key)) this.failed.delete(key);
    for (const key of this.running) if (match(key)) this.outdated.add(key);
  }

  private fail(key: string): void {
    if (!this.outdated.has(key)) this.failed.add(key);
  }

  get pending(): number {
    return this.queued.size + this.active;
  }

  private pump(): void {
    while (this.active < this.concurrency && this.queued.size > 0) {
      // The latest asked first: what the newest frame needs.
      const key = [...this.queued.keys()].pop()!;
      const job = this.queued.get(key)!;
      this.queued.delete(key);
      this.running.add(key);
      this.active++;
      void job().finally(() => {
        this.running.delete(key);
        this.outdated.delete(key);
        this.active--;
        this.pump();
      });
    }
  }
}

/** What AutoCAD's brightness, contrast and fade (0 to 100) mean to the shader: an offset, a slope and a mix. */
export function imageAdjust(brightness: number, contrast: number, fade: number): { shift: number; slope: number; fade: number } {
  const clamp = (v: number): number => Math.min(100, Math.max(0, v));
  return {
    shift: (clamp(brightness) - 50) / 100,
    slope: 2 ** ((clamp(contrast) - 50) / 25),
    fade: clamp(fade) / 100,
  };
}
