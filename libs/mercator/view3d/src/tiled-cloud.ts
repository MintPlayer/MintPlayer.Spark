import { type Bend, bentBlock, bentBounds, bentMove } from './bend';
import { type CutPlane, boxAfterCut, planesIn } from './cut';
import { lookMatrix, pixelSize } from './look';
import { type Bounds3, type Mat4, type Vec3, distanceToBox, mat4Identity, mat4Multiply, mat4Translate, unionBounds } from './math';
import { MOVE_NUMBERS, type PointBlock, type PointMoves, boxInFrustum, frustumPlanes, movedPoints } from './points';
import { boundsThrough } from './scene';
import { type SceneAnswer, type SceneAsk, type ScenePart, type SceneSource } from './source';

// A point cloud in tiles (docs/mercator_3d_views_PRD.md D5, S10), as COPC and Potree keep one: a tile holds a thin selection of the
// points in its box, its children the points in between. So a tile and its parents are drawn together, and never twice the same point.

export interface CloudTile {
  readonly id: string;
  /** Round its points and its children's, in the cloud's own numbers. */
  readonly bounds: Bounds3;
  /** How far apart its points stand, in the cloud's own unit. */
  readonly spacing: number;
  readonly count: number;
  readonly children: readonly CloudTile[];
}

export interface CloudStore {
  readonly root: CloudTile;
  /** Round nearly all of its points, in the cloud's own numbers: without one that stands far from the rest. */
  readonly main?: Bounds3;
  /** Its origin is in the cloud's own numbers. */
  read(tile: CloudTile, signal?: AbortSignal): Promise<PointBlock>;
}

/** How many tiles are read at the same time. */
const READS = 6;

/** A tile as it is drawn: converted where the cloud is bent, with the affine map that fits the conversion there; null when it isn't bent. */
interface Converted {
  readonly block: PointBlock;
  readonly near: Mat4 | null;
}

/** A tile that was read, and after how many times `renew` or a new bend. */
interface Kept extends Converted {
  readonly round: number;
}

export class TiledCloud implements SceneSource {
  private place: Mat4 = mat4Identity();
  /** Into the scene's system, where the cloud's own is another one. */
  private bend: Bend | null = null;
  /** How parts are moved, in the cloud's own numbers; a part that isn't here stands as it was read. */
  private moves: ReadonlyMap<number, Mat4> = new Map();
  /** Each block's moves in its own numbers, null when none of its parts moves; for the moves that it has now. */
  private local = new WeakMap<PointBlock, PointMoves | null>();
  /** The tiles' boxes in the scene, for the place and the moves that it has now. */
  private boxes = new Map<string, Bounds3>();
  private round = 0;
  private readonly blocks = new Map<string, Kept>();
  private readonly reading = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly store: CloudStore,
    /** The most points kept in memory; what a picture needs at once is kept whatever it is. */
    private readonly kept = 20_000_000,
  ) {}

  /**
   * Where it stands in the scene, and how large. `bend` converts its plan into the scene's system first, where the two differ
   * (docs/mercator_field_scans_PRD.md D41). Nothing is read again for a place; for another bend the tiles are, and until then they stand as they were.
   */
  put(place: Mat4, bend: Bend | null = null): void {
    this.place = place;
    if (bend !== this.bend) {
      this.bend = bend;
      this.local = new WeakMap();
      this.round++;
    }
    this.boxes = new Map();
    this.tell();
  }

  /**
   * How each part of the cloud is moved from where it was read, in the cloud's own numbers (before `put`'s place and bend): a correction moves a
   * scan rigidly (docs/mercator_field_scans_PRD.md D23). Nothing is read again: the moves go with the points to the graphics card and the picking.
   */
  move(moves: ReadonlyMap<number, Mat4>): void {
    this.moves = moves;
    this.local = new WeakMap();
    this.boxes = new Map();
    this.tell();
  }

  /** The store gives its points otherwise from now on: in other colours, or without some of them. Until they are read again, they stay as they were. */
  renew(): void {
    this.round++;
    this.tell();
  }

  /** Where `put` placed it. */
  get placed(): Mat4 {
    return this.place;
  }

  bounds(): Bounds3 | null {
    return this.store.root.count === 0 && this.store.root.children.length === 0 ? null : this.boxOf(this.store.root);
  }

  main(): Bounds3 | null {
    const { main } = this.store;
    return main === undefined || this.bounds() === null ? this.bounds() : boundsThrough(this.bent(main), this.place);
  }

  ask(ask: SceneAsk): SceneAnswer {
    const { tiles, trimmed } = this.wanted(ask);
    const parts: ScenePart[] = [];
    const missing: CloudTile[] = [];
    for (const tile of tiles) {
      const kept = this.blocks.get(tile.id);
      if (kept?.round !== this.round) missing.push(tile);
      if (kept === undefined) continue;
      const moves = this.movesOf(kept);
      parts.push({ place: this.placeOf(kept.block), bounds: this.boxOf(tile), color: [1, 1, 1, 1], points: kept.block, byHeight: true, ...(moves ? { moves } : {}) });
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

  /**
   * Exactly the points that stay after a cut, at full detail, tile by tile and in the numbers before `put`'s place: the cloud's own, converted
   * where it is bent. For a section, a profile or an export. A moved part's points are where its move puts them.
   */
  async *pointsAfter(planes: readonly CutPlane[], signal?: AbortSignal, progress?: (part: number) => void): AsyncGenerator<PointBlock> {
    const wanted: { readonly tile: CloudTile; readonly whole: boolean }[] = [];
    const open: CloudTile[] = [this.store.root];
    for (let tile = open.pop(); tile !== undefined; tile = open.pop()) {
      const after = boxAfterCut(planes, this.boxOf(tile));
      if (after === 'goes') continue;
      open.push(...tile.children);
      if (tile.count > 0) wanted.push({ tile, whole: after === 'stays' });
    }
    const read = async (tile: CloudTile): Promise<Converted> => {
      const kept = this.blocks.get(tile.id);
      return kept?.round === this.round ? kept : this.converted(await this.store.read(tile, signal));
    };
    // A few are read ahead, so that the reading and the work go on together.
    const ahead: { readonly whole: boolean; readonly read: Promise<Converted> }[] = [];
    for (let next = 0, done = 0; done < wanted.length; ) {
      signal?.throwIfAborted();
      while (next < wanted.length && ahead.length < READS) {
        const { tile, whole } = wanted[next++];
        const reading = read(tile);
        // Whoever stops halfway leaves reads that nobody waits for any more.
        reading.catch(() => undefined);
        ahead.push({ whole, read: reading });
      }
      const { whole, read: reading } = ahead.shift()!;
      const one = await reading;
      const block = movedPoints(one.block, this.movesOf(one));
      const left = whole ? block : filtered(block, planesIn(planes, this.placeOf(block)));
      done++;
      progress?.(done / wanted.length);
      if (left.positions.length > 0) yield left;
    }
  }

  private placeOf(block: PointBlock): Mat4 {
    return mat4Multiply(this.place, mat4Translate(...block.origin));
  }

  private boxOf(tile: CloudTile): Bounds3 {
    let box = this.boxes.get(tile.id);
    if (box === undefined) {
      const bounds = this.bent(tile.bounds);
      box = boundsThrough(bounds, this.place);
      // A moved part can stand outside its tile: the box is round wherever any move takes the tile.
      const { min, max } = tile.bounds;
      const near = this.bend?.near((min[0] + max[0]) / 2, (min[1] + max[1]) / 2) ?? null;
      for (const move of this.moves.values()) box = unionBounds(box, boundsThrough(bounds, mat4Multiply(this.place, near === null ? move : bentMove(move, near)))) ?? box;
      this.boxes.set(tile.id, box);
    }
    return box;
  }

  /** A box of the cloud's own numbers, converted where it is bent. */
  private bent(box: Bounds3): Bounds3 {
    return this.bend === null ? box : bentBounds(box, this.bend);
  }

  /** A block as it was read, converted where the cloud is bent. */
  private converted(read: PointBlock): Converted {
    const { bend } = this;
    return bend === null ? { block: read, near: null } : { block: bentBlock(read, bend), near: bend.near(read.origin[0], read.origin[1]) };
  }

  /** The block's moves in its own numbers; none when none of its parts moves. A move of the cloud's own numbers is carried through the bend. */
  private movesOf({ block, near }: Converted): PointMoves | undefined {
    if (this.moves.size === 0) return undefined;
    let moves = this.local.get(block);
    if (moves === undefined) {
      const parts = block.parts ?? [0];
      const moveOf = (part: number): Mat4 | null => {
        const move = this.moves.get(part);
        return move === undefined ? null : near === null ? move : bentMove(move, near);
      };
      moves = parts.some((part) => this.moves.has(part)) ? localMoves(parts.map(moveOf), block.origin) : null;
      this.local.set(block, moves);
    }
    return moves ?? undefined;
  }

  private tell(): void {
    for (const listener of this.listeners) listener();
  }

  /** The tiles for a picture, coarse ones first, so that a budget takes away detail and never a place. */
  private wanted(ask: SceneAsk): { tiles: CloudTile[]; trimmed: boolean } {
    const { look, width, height, part, cut, points, spacing } = ask;
    const frustum = frustumPlanes(lookMatrix(look, width / height, this.bounds(), part));
    /** How far apart the tile's points stand in the picture, at its nearest place. */
    const scale = Math.hypot(this.place[0], this.place[1], this.place[2]);
    const apart = (tile: CloudTile): number => (tile.spacing * scale) / Math.max(pixelSize(look, height, distanceToBox(look.eye, this.boxOf(tile))), 1e-12);
    const seen = (tile: CloudTile): boolean => boxInFrustum(frustum, this.boxOf(tile)) && boxAfterCut(cut, this.boxOf(tile)) !== 'goes';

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
    const { round } = this;
    const have = this.blocks.get(tile.id);
    if (have?.round === round) {
      // To the back of the queue for being forgotten.
      this.blocks.delete(tile.id);
      this.blocks.set(tile.id, have);
      return Promise.resolve();
    }
    const key = `${round} ${tile.id}`;
    let reading = this.reading.get(key);
    if (reading === undefined) {
      reading = this.store
        .read(tile)
        .then((block) => {
          // One that was asked for before `renew` can come after one that was asked for later.
          if ((this.blocks.get(tile.id)?.round ?? -1) > round) return;
          this.blocks.set(tile.id, { ...this.converted(block), round });
          this.tell();
        })
        .finally(() => this.reading.delete(key));
      this.reading.set(key, reading);
    }
    return reading;
  }

  private forgetOldest(needed: readonly CloudTile[]): void {
    let points = 0;
    for (const { block } of this.blocks.values()) points += block.positions.length / 3;
    const keep = new Set(needed.map((tile) => tile.id));
    for (const [id, { block }] of this.blocks) {
      if (points <= this.kept) return;
      if (keep.has(id)) continue;
      this.blocks.delete(id);
      points -= block.positions.length / 3;
    }
  }
}

/** The points of a block that stay, by planes in its own numbers. In 64-bit, so exact; the graphics card's own sum is about 0.01 mm off in a tile of 200 m. */
/** Each move in a block's own numbers, which count from its origin: three rows of four numbers a slot. In 64-bit until the last step. */
function localMoves(moves: readonly (Mat4 | null)[], [x, y, z]: Vec3): PointMoves {
  const local = new Float32Array(moves.length * MOVE_NUMBERS);
  moves.forEach((move, slot) => {
    const m = move === null ? mat4Identity() : mat4Multiply(mat4Translate(-x, -y, -z), mat4Multiply(move, mat4Translate(x, y, z)));
    for (let row = 0; row < 3; row++) local.set([m[row], m[4 + row], m[8 + row], m[12 + row]], slot * MOVE_NUMBERS + row * 4);
  });
  return local;
}

function filtered(block: PointBlock, local: ArrayLike<number>): PointBlock {
  const { positions, colors } = block;
  const keep = new Uint32Array(positions.length / 3);
  let count = 0;
  for (let i = 0; i < positions.length; i += 3) {
    let stays = true;
    for (let p = 0; stays && p < local.length; p += 4) {
      stays = local[p] * positions[i] + local[p + 1] * positions[i + 1] + local[p + 2] * positions[i + 2] + local[p + 3] <= 0;
    }
    if (stays) keep[count++] = i;
  }
  const left = new Float32Array(count * 3);
  const leftColors = colors && new Uint8Array(count * 3);
  for (let to = 0; to < count; to++) {
    const from = keep[to];
    for (let a = 0; a < 3; a++) {
      left[to * 3 + a] = positions[from + a];
      if (leftColors && colors) leftColors[to * 3 + a] = colors[from + a];
    }
  }
  return { origin: block.origin, positions: left, ...(leftColors ? { colors: leftColors } : {}) };
}
