import type { ByteFile, CloudPart } from '../file';
import { readCloudPiece } from '../open';
import type { CloudDisk, CloudWriter } from './disk';
import { boxOfRecords, joined, packTile, putRecords, rankOf, RECORD, shiftOf, sortedByCell, WORDS, type CloudCube, type CloudFrame, type StepBox, type TileNode } from './records';

// What each worker does while a cloud becomes tiles (docs/mercator_point_clouds_PRD.md D3). It holds a fixed number of points, whatever the
// cloud's size, and writes only files of its own.

export interface TileSizes {
  /** Points that a worker sorts at once. */
  readonly batch: number;
  /** Points that a worker makes tiles of at once. */
  readonly unit: number;
  /** A tile with fewer points isn't divided. */
  readonly leaf: number;
  /** Fewer points than this stay with their parent. */
  readonly crumb: number;
}

export const TILE_SIZES: TileSizes = { batch: 1_000_000, unit: 2_000_000, leaf: 30_000, crumb: 2_000 };

/** Where some records are: file, the first one, and how many. */
export type Stretch = readonly [file: string, first: number, count: number];

/** Records in a file, cell after cell. */
export interface CellTable {
  readonly file: string;
  readonly first: number;
  readonly keys: Uint32Array;
  readonly counts: Uint32Array;
}

/** A tile as it is kept. */
export interface TileEntry extends TileNode {
  readonly count: number;
  readonly file: string;
  readonly at: number;
  readonly bytes: number;
  /** Round its own points. */
  readonly box: StepBox;
}

/** The points of a tile that its parent can still take from. */
export interface TileTop extends TileNode {
  readonly count: number;
  readonly from: Stretch;
}

export interface TileTasks {
  /** Reads pieces of the files, and sorts their points by cell of the outermost tile. */
  read: {
    ask: { readonly pieces: readonly (readonly [part: number, piece: number])[]; readonly cube: CloudCube };
    answer: { readonly tables: readonly CellTable[]; readonly box: StepBox | null; readonly counts: readonly (readonly [part: number, points: number, lost: number])[] };
  };
  /** Sorts points again, by cell of a tile further down. */
  sort: { ask: { readonly from: readonly Stretch[]; readonly cube: CloudCube; readonly level: number }; answer: { readonly table: CellTable } };
  /** Makes the tiles from this one down, all but its own points. */
  build: { ask: { readonly node: TileNode; readonly from: readonly Stretch[]; readonly cube: CloudCube }; answer: { readonly tiles: readonly TileEntry[]; readonly top: TileTop } };
  /** Makes a tile of what its children give up, and keeps the children. */
  join: { ask: { readonly node: TileNode; readonly children: readonly TileTop[]; readonly cube: CloudCube }; answer: { readonly tiles: readonly TileEntry[]; readonly top: TileTop } };
  /** Keeps the outermost tile. */
  keep: { ask: { readonly top: TileTop }; answer: { readonly tiles: readonly TileEntry[] } };
  /** Closes what it wrote, so that the others can read it. */
  close: { ask: { readonly all: boolean }; answer: null };
}

export type TileTask = { [Kind in keyof TileTasks]: { readonly kind: Kind; readonly ask: TileTasks[Kind]['ask'] } }[keyof TileTasks];

/** What every worker is given first. */
export interface TileJob {
  readonly parts: readonly CloudPart[];
  /** Which file each part is in. */
  readonly fileOf: readonly number[];
  readonly frame: CloudFrame;
  readonly sizes: TileSizes;
}

/** 128 cells on each side: a tile holds one point of each cell, and its children the others. */
export const GRID_BITS = 7;

export class TileWorker {
  private readonly readers = new Map<string, Promise<ByteFile>>();
  private readonly grid = new Uint8Array(1 << (3 * GRID_BITS - 3));
  /** The lowest rank in each cell of the grid whose bit is set (D39): 8 MB. */
  private readonly lowest = new Uint32Array(1 << (3 * GRID_BITS));
  private rough: { readonly name: string; readonly writer: CloudWriter } | null = null;
  private tiles: { readonly name: string; readonly writer: CloudWriter } | null = null;
  private round = 0;

  constructor(
    private readonly id: number,
    private readonly disk: CloudDisk,
    private readonly files: readonly ByteFile[],
    private readonly job: TileJob,
  ) {}

  async run<Kind extends keyof TileTasks>(task: { readonly kind: Kind; readonly ask: TileTasks[Kind]['ask'] }): Promise<TileTasks[Kind]['answer']> {
    const { kind, ask } = task as TileTask;
    switch (kind) {
      case 'read':
        return this.read(ask);
      case 'sort':
        return this.sort(ask);
      case 'build':
        return this.build(ask);
      case 'join':
        return this.join(ask);
      case 'keep':
        return { tiles: await this.kept(ask.top, await this.load([ask.top.from])) };
      case 'close':
        return this.close(ask);
    }
  }

  private async read({ pieces, cube }: TileTasks['read']['ask']): Promise<TileTasks['read']['answer']> {
    const { parts, fileOf, frame, sizes } = this.job;
    const tables: CellTable[] = [];
    const counts: [number, number, number][] = [];
    const room = new Uint32Array(sizes.batch * WORDS);
    let held = 0;
    let box: StepBox | null = null;
    const flush = async (): Promise<void> => {
      if (held === 0) return;
      const records = room.subarray(0, held * WORDS);
      const own = boxOfRecords(records)!;
      box = box === null ? own : joined(box, own);
      tables.push(await this.write(sortedByCell(records, cube, 0)));
      held = 0;
    };
    for (const [part, piece] of pieces) {
      const columns = await readCloudPiece(this.files[fileOf[part]], parts[part], piece, (name) => this.reader(name));
      let lost = columns.lost;
      for (let from = 0; from < columns.count; ) {
        const to = Math.min(columns.count, from + sizes.batch - held);
        const put = putRecords(room, held, columns, from, to, part, parts[part], frame);
        held = put.at;
        lost += put.lost;
        from = to;
        if (held === sizes.batch) await flush();
      }
      counts.push([part, columns.count + columns.lost - lost, lost]);
    }
    await flush();
    return { tables, box, counts };
  }

  private async sort({ from, cube, level }: TileTasks['sort']['ask']): Promise<TileTasks['sort']['answer']> {
    return { table: await this.write(sortedByCell(await this.load(from), cube, level)) };
  }

  private async build({ node, from, cube }: TileTasks['build']['ask']): Promise<TileTasks['build']['answer']> {
    const { leaf, crumb } = this.job.sizes;
    const { grid, lowest } = this;
    const records = await this.load(from);
    const count = records.length / WORDS;
    const [cx, cy, cz] = cube.corner;
    // Only their numbers are moved about; the records themselves once, at the end.
    const order = Uint32Array.from({ length: count }, (_, i) => i);
    const room = new Uint32Array(count);
    const goes = new Uint8Array(count);
    const tiles: TileEntry[] = [];
    let top: Uint32Array | null = null;

    /** Puts a stretch in the order: this tile's own points, then those of each child. Gives where each begins. */
    const divide = (start: number, end: number, level: number): Uint32Array => {
      const shift = shiftOf(cube, level, GRID_BITS);
      grid.fill(0);
      const sizes = new Uint32Array(9);
      // Each cell keeps the point with the lowest rank (D39). Until the points are put in order below, `room` holds their ranks.
      for (let i = start; i < end; i++) {
        const p = order[i] * WORDS;
        const cell = (((records[p] - cx) >>> shift) & 127) | ((((records[p + 1] - cy) >>> shift) & 127) << 7) | ((((records[p + 2] - cz) >>> shift) & 127) << 14);
        const rank = (room[i] = rankOf(records, p));
        const bit = 1 << (cell & 7);
        if ((grid[cell >> 3] & bit) === 0) {
          grid[cell >> 3] |= bit;
          lowest[cell] = rank;
        } else if (rank < lowest[cell]) lowest[cell] = rank;
      }
      for (let i = start; i < end; i++) {
        const p = order[i] * WORDS;
        const [x, y, z] = [((records[p] - cx) >>> shift) & 127, ((records[p + 1] - cy) >>> shift) & 127, ((records[p + 2] - cz) >>> shift) & 127];
        const cell = x | (y << 7) | (z << 14);
        const bit = 1 << (cell & 7);
        let to = 0;
        // The first of the lowest rank takes the cell; its bit is cleared, so a second point of the same rank doesn't.
        if ((grid[cell >> 3] & bit) !== 0 && room[i] === lowest[cell]) grid[cell >> 3] &= ~bit;
        else to = 1 + ((x >> 6) | ((y >> 6) << 1) | ((z >> 6) << 2));
        goes[i] = to;
        sizes[to]++;
      }
      const target = Array.from(sizes, (size, to) => (size < crumb ? 0 : to));
      const starts = new Uint32Array(10);
      for (let to = 0; to < 9; to++) starts[target[to] + 1] += sizes[to];
      starts[0] = start;
      for (let to = 1; to < 10; to++) starts[to] += starts[to - 1];
      const next = starts.slice();
      for (let i = start; i < end; i++) room[next[target[goes[i]]]++] = order[i];
      order.set(room.subarray(start, end), start);
      return starts;
    };
    const gathered = (start: number, end: number): Uint32Array => {
      const own = new Uint32Array((end - start) * WORDS);
      for (let i = start, to = 0; i < end; i++) for (let w = 0, p = order[i] * WORDS; w < WORDS; w++) own[to++] = records[p++];
      return own;
    };
    const visit = async (start: number, end: number, at: TileNode): Promise<void> => {
      // In cells of one step, points that are left share a place, and no division takes them apart.
      const last = end - start <= leaf || at.level + GRID_BITS >= cube.bits;
      const starts = last ? null : divide(start, end, at.level);
      const own = gathered(start, starts?.[1] ?? end);
      if (at === node) top = own;
      else tiles.push(...(await this.kept(at, own)));
      if (starts !== null)
        for (let child = 0; child < 8; child++)
          if (starts[child + 2] > starts[child + 1])
            await visit(starts[child + 1], starts[child + 2], { level: at.level + 1, x: 2 * at.x + (child & 1), y: 2 * at.y + ((child >> 1) & 1), z: 2 * at.z + (child >> 2) });
    };
    await visit(0, count, node);
    return { tiles, top: await this.asTop(node, top!) };
  }

  private async join({ node, children, cube }: TileTasks['join']['ask']): Promise<TileTasks['join']['answer']> {
    const { grid, lowest } = this;
    const [cx, cy, cz] = cube.corner;
    const shift = shiftOf(cube, node.level, GRID_BITS);
    const cellOf = (records: Uint32Array, p: number): number =>
      (((records[p] - cx) >>> shift) & 127) | ((((records[p + 1] - cy) >>> shift) & 127) << 7) | ((((records[p + 2] - cz) >>> shift) & 127) << 14);
    grid.fill(0);
    const tiles: TileEntry[] = [];
    const up = new Uint32Array(children.reduce((sum, { count }) => sum + count, 0) * WORDS);
    let taken = 0;
    // Each cell keeps the point with the lowest rank among all the children's (D39), so they are all read before one is kept.
    const loaded: Uint32Array[] = [];
    for (const child of children) loaded.push(await this.load([child.from]));
    for (const records of loaded)
      for (let p = 0; p < records.length; p += WORDS) {
        const cell = cellOf(records, p);
        const rank = rankOf(records, p);
        const bit = 1 << (cell & 7);
        if ((grid[cell >> 3] & bit) === 0) {
          grid[cell >> 3] |= bit;
          lowest[cell] = rank;
        } else if (rank < lowest[cell]) lowest[cell] = rank;
      }
    for (const [at, child] of children.entries()) {
      const records = loaded[at];
      let left = 0;
      for (let p = 0; p < records.length; p += WORDS) {
        const cell = cellOf(records, p);
        const bit = 1 << (cell & 7);
        const keeps = (grid[cell >> 3] & bit) !== 0 && rankOf(records, p) === lowest[cell];
        if (keeps) grid[cell >> 3] &= ~bit;
        if (keeps) for (let w = 0; w < WORDS; w++) up[taken++] = records[p + w];
        else for (let w = 0; w < WORDS; w++) records[left++] = records[p + w];
      }
      tiles.push(...(await this.kept(child, records.subarray(0, left))));
    }
    return { tiles, top: await this.asTop(node, up.subarray(0, taken)) };
  }

  private async close({ all }: TileTasks['close']['ask']): Promise<null> {
    this.rough?.writer.close();
    this.rough = null;
    this.readers.clear();
    if (all) {
      this.tiles?.writer.close();
      this.tiles = null;
    }
    return null;
  }

  private async kept({ level, x, y, z }: TileNode, records: Uint32Array): Promise<TileEntry[]> {
    const box = boxOfRecords(records);
    if (box === null) return [];
    const bytes = await packTile(records, box);
    const name = `tiles-${this.id}.bin`;
    this.tiles ??= { name, writer: await this.disk.create(name) };
    return [{ level, x, y, z, count: records.length / WORDS, file: name, at: this.tiles.writer.append(bytes), bytes: bytes.length, box }];
  }

  private async asTop({ level, x, y, z }: TileNode, records: Uint32Array): Promise<TileTop> {
    const { file, first } = await this.append(records);
    return { level, x, y, z, count: records.length / WORDS, from: [file, first, records.length / WORDS] };
  }

  private async write({ sorted, keys, counts }: ReturnType<typeof sortedByCell>): Promise<CellTable> {
    return { ...(await this.append(sorted)), keys, counts };
  }

  private async append(records: Uint32Array): Promise<{ file: string; first: number }> {
    if (this.rough === null) {
      const name = `rough-${this.round++}-${this.id}.bin`;
      this.rough = { name, writer: await this.disk.create(name) };
    }
    return { file: this.rough.name, first: this.rough.writer.append(new Uint8Array(records.buffer, records.byteOffset, records.byteLength)) / RECORD };
  }

  /** A file on the disk, opened once until the next close. */
  private reader(name: string): Promise<ByteFile> {
    let reader = this.readers.get(name);
    if (reader === undefined) this.readers.set(name, (reader = this.disk.open(name)));
    return reader;
  }

  private async load(stretches: readonly Stretch[]): Promise<Uint32Array> {
    const records = new Uint32Array(stretches.reduce((sum, [, , count]) => sum + count, 0) * WORDS);
    const bytes = new Uint8Array(records.buffer);
    let at = 0;
    for (const [name, first, count] of stretches) {
      bytes.set(await (await this.reader(name)).read(first * RECORD, count * RECORD), at);
      at += count * RECORD;
    }
    return records;
  }
}
