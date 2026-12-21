import { type CutPlane, boxAfterCut, planesIn } from './cut';
import { lookMatrix, pixelSize } from './look';
import { type Bounds3, mat4Translate } from './math';
import { type PointBlock, boxInFrustum, frustumPlanes } from './points';
import { type SceneAnswer, type SceneAsk, type ScenePart, type SceneSource, distanceToBox } from './source';

// A point cloud in tiles (docs/mercator_3d_views_PRD.md D5, S10), as COPC and Potree keep one: a tile holds a thin selection of the
// points in its box, its children the points in between. So a tile and its parents are drawn together, and never twice the same point.

export interface CloudTile {
  readonly id: string;
  /** Round its points and its children's, in the scene. */
  readonly bounds: Bounds3;
  /** How far apart its points stand, in the scene's unit. */
  readonly spacing: number;
  readonly count: number;
  readonly children: readonly CloudTile[];
}

export interface CloudStore {
  readonly root: CloudTile;
  read(tile: CloudTile, signal?: AbortSignal): Promise<PointBlock>;
}

/** How many tiles are read at the same time. */
const READS = 6;

export class TiledCloud implements SceneSource {
  private readonly blocks = new Map<string, PointBlock>();
  private readonly reading = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly store: CloudStore,
    /** The most points kept in memory; what a picture needs at once is kept whatever it is. */
    private readonly kept = 20_000_000,
  ) {}

  bounds(): Bounds3 | null {
    return this.store.root.count === 0 && this.store.root.children.length === 0 ? null : this.store.root.bounds;
  }

  ask(ask: SceneAsk): SceneAnswer {
    const { tiles, trimmed } = this.wanted(ask);
    const parts: ScenePart[] = [];
    const missing: CloudTile[] = [];
    for (const tile of tiles) {
      const block = this.blocks.get(tile.id);
      if (block === undefined) missing.push(tile);
      else parts.push({ place: mat4Translate(...block.origin), bounds: tile.bounds, color: [1, 1, 1, 1], points: block });
    }
    // A tile that can't be read leaves a gap on the screen; whoever needs the picture whole asks `load`, which tells.
    if (missing.length > 0) void this.readAll(missing, tiles).catch(() => undefined);
    return { parts, complete: missing.length === 0, trimmed };
  }

  async load(ask: SceneAsk, signal?: AbortSignal): Promise<void> {
    const { tiles } = this.wanted(ask);
    await this.readAll(tiles, tiles, signal);
  }

  arrived(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Exactly the points that stay after a cut, at full detail, tile by tile; for a section, a profile or an export. */
  async *pointsAfter(planes: readonly CutPlane[], signal?: AbortSignal): AsyncGenerator<PointBlock> {
    const open: CloudTile[] = [this.store.root];
    for (let tile = open.pop(); tile !== undefined; tile = open.pop()) {
      signal?.throwIfAborted();
      const after = boxAfterCut(planes, tile.bounds);
      if (after === 'goes') continue;
      open.push(...tile.children);
      if (tile.count === 0) continue;
      const block = this.blocks.get(tile.id) ?? (await this.store.read(tile, signal));
      const left = after === 'stays' ? block : filtered(block, planes);
      if (left.positions.length > 0) yield left;
    }
  }

  /** The tiles for a picture, coarse ones first, so that a budget takes away detail and never a place. */
  private wanted(ask: SceneAsk): { tiles: CloudTile[]; trimmed: boolean } {
    const { look, width, height, part, cut, points, spacing } = ask;
    const frustum = frustumPlanes(lookMatrix(look, width / height, this.bounds(), part));
    /** How far apart the tile's points stand in the picture, at its nearest place. */
    const apart = (tile: CloudTile): number => tile.spacing / Math.max(pixelSize(look, height, distanceToBox(look.eye, tile.bounds)), 1e-12);
    const seen = (tile: CloudTile): boolean => boxInFrustum(frustum, tile.bounds) && boxAfterCut(cut, tile.bounds) !== 'goes';

    const tiles: CloudTile[] = [];
    let level = [this.store.root].filter(seen);
    let used = 0;
    while (level.length > 0) {
      const next: CloudTile[] = [];
      for (const { tile, pixels } of level.map((tile) => ({ tile, pixels: apart(tile) })).sort((a, b) => b.pixels - a.pixels)) {
        if (used + tile.count > points) return { tiles, trimmed: true };
        used += tile.count;
        if (tile.count > 0) tiles.push(tile);
        if (pixels > spacing) next.push(...tile.children.filter(seen));
      }
      level = next;
    }
    return { tiles, trimmed: false };
  }

  private async readAll(tiles: readonly CloudTile[], needed: readonly CloudTile[], signal?: AbortSignal): Promise<void> {
    const queue = [...tiles];
    const worker = async (): Promise<void> => {
      for (let tile = queue.shift(); tile !== undefined; tile = queue.shift()) {
        signal?.throwIfAborted();
        await this.read(tile);
      }
    };
    await Promise.all(Array.from({ length: READS }, worker));
    this.forgetOldest(needed);
  }

  /** One tile, read once however many ask for it. Nobody's signal stops it: another picture may be waiting for the same tile. */
  private read(tile: CloudTile): Promise<void> {
    const have = this.blocks.get(tile.id);
    if (have !== undefined) {
      // To the back of the queue for being forgotten.
      this.blocks.delete(tile.id);
      this.blocks.set(tile.id, have);
      return Promise.resolve();
    }
    let reading = this.reading.get(tile.id);
    if (reading === undefined) {
      reading = this.store
        .read(tile)
        .then((block) => {
          this.blocks.set(tile.id, block);
          for (const listener of this.listeners) listener();
        })
        .finally(() => this.reading.delete(tile.id));
      this.reading.set(tile.id, reading);
    }
    return reading;
  }

  private forgetOldest(needed: readonly CloudTile[]): void {
    let points = 0;
    for (const block of this.blocks.values()) points += block.positions.length / 3;
    const keep = new Set(needed.map((tile) => tile.id));
    for (const [id, block] of this.blocks) {
      if (points <= this.kept) return;
      if (keep.has(id)) continue;
      this.blocks.delete(id);
      points -= block.positions.length / 3;
    }
  }
}

/** The points of a block that stay. In 64-bit, so exact; the graphics card's own sum is about 0.01 mm off in a tile of 200 m. */
function filtered(block: PointBlock, planes: readonly CutPlane[]): PointBlock {
  const local = planesIn(planes, mat4Translate(...block.origin));
  const { positions, colors } = block;
  const keep: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    let stays = true;
    for (let p = 0; stays && p < local.length; p += 4) {
      stays = local[p] * positions[i] + local[p + 1] * positions[i + 1] + local[p + 2] * positions[i + 2] + local[p + 3] <= 0;
    }
    if (stays) keep.push(i);
  }
  const left = new Float32Array(keep.length * 3);
  const leftColors = colors && new Uint8Array(keep.length * 3);
  keep.forEach((from, to) => {
    for (let a = 0; a < 3; a++) {
      left[to * 3 + a] = positions[from + a];
      if (leftColors && colors) leftColors[to * 3 + a] = colors[from + a];
    }
  });
  return { origin: block.origin, positions: left, ...(leftColors ? { colors: leftColors } : {}) };
}
