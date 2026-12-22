import { CloudFileError, type CloudPart, type PointValues } from '../file';
import { boxSaid, CELL_BITS, contains, cubeRound, frameOf, joined, RECORD, type CloudCube, type CloudFrame, type StepBox, type TileNode } from './records';
import { TILE_SIZES, type CellTable, type Stretch, type TileEntry, type TileJob, type TileSizes, type TileTask, type TileTasks, type TileTop } from './worker';

// Makes tiles of a cloud of any size (docs/mercator_point_clouds_PRD.md D3): says which worker does what, and keeps only lists of where the
// points are.
//   1. Every worker reads pieces of the files, and writes their points sorted by cell of the outermost tile.
//   2. Cells are put together to units that a worker can hold. A cell with too many points is sorted again, into cells of its own.
//   3. Every unit becomes tiles: a tile holds one point of each cell of its grid, and its children the others.
//   4. The tiles above the units take their points from the units' outermost tiles.

/** Does tasks one at a time. */
export interface TileHand {
  run<Kind extends keyof TileTasks>(task: { readonly kind: Kind; readonly ask: TileTasks[Kind]['ask'] }): Promise<TileTasks[Kind]['answer']>;
}

/** One of the files that a cloud is made of, or one of the scans in it. */
export interface IndexedPart {
  readonly count: number;
  readonly has: PointValues;
}

/** Everything that is needed to show the tiles, besides the files that they are in. */
export interface CloudIndex {
  readonly version: 1;
  readonly frame: CloudFrame;
  readonly cube: CloudCube;
  /** Round all points. */
  readonly box: StepBox;
  readonly count: number;
  /** Points of the files that are too far away to be in it. */
  readonly lost: number;
  /** In the order that they were given. */
  readonly parts: readonly IndexedPart[];
  readonly tiles: readonly TileEntry[];
}

export interface MakeTiles {
  /** The files are there for the parts; which part is in which. */
  readonly job: TileJob;
  readonly hands: readonly TileHand[];
  readonly remove: (name: string) => Promise<void>;
  /** From 0 to 1. */
  readonly progress?: (part: number) => void;
  readonly signal?: AbortSignal;
}

export const tileJob = (parts: readonly CloudPart[], fileOf: readonly number[], sizes: TileSizes = TILE_SIZES): TileJob => ({ parts, fileOf, frame: frameOf(parts), sizes });

/** Bytes a point on the disk at most while the tiles are made, when the files say their box: 35.5 measured (S13), and some to spare. */
const ROOM_A_POINT = 40;

/**
 * The most room the tiles take on the disk while they are made (docs/mercator_field_scans_PRD.md D30). After step 1 every point is a record
 * of `RECORD` bytes, and those files stay until the tiles are built, because each holds cells of many units; a cell with too many points is
 * written again into records of its own; then come the tiles, 5 to 8 bytes a point. The largest survey (185 million points, 31 scans) took
 * 35.5 bytes a point at most, half its points written twice, and kept 5.1. When a file doesn't say its box (`said` false), every point is
 * written again before anything else (step 2's first sort): a record more.
 */
export const roomToMake = (points: number, said: boolean): number => points * (said ? ROOM_A_POINT : ROOM_A_POINT + RECORD);

/** Of the time that it all takes, how much the reading is, and how much of the rest are the tiles. */
const [READING, BUILDING] = [0.7, 0.25];

interface Unit {
  readonly node: TileNode;
  count: number;
  readonly from: Stretch[];
}

export async function makeTiles({ job, hands, remove, progress, signal }: MakeTiles): Promise<CloudIndex> {
  const { parts, frame, sizes } = job;

  /** Gives each task to the first hand that is free, and their answers in the order of the tasks. */
  const all = async <Kind extends TileTask['kind']>(kind: Kind, asks: readonly TileTasks[Kind]['ask'][], done?: (part: number) => void): Promise<TileTasks[Kind]['answer'][]> => {
    const answers = new Array<TileTasks[Kind]['answer']>(asks.length);
    let [next, ready] = [0, 0];
    let failed = false;
    const work = async (hand: TileHand): Promise<void> => {
      while (next < asks.length && !failed) {
        const index = next++;
        try {
          signal?.throwIfAborted();
          answers[index] = await hand.run({ kind, ask: asks[index] });
        } catch (error) {
          failed = true;
          throw error;
        }
        done?.(++ready / asks.length);
      }
    };
    const results = await Promise.allSettled(hands.map(work));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    return answers;
  };
  const written = new Set<string>();
  /** Between two steps: what was written can be read from now on, and what was read isn't needed any more. */
  const turn = async (last = false): Promise<void> => {
    await Promise.all(hands.map((hand) => hand.run({ kind: 'close', ask: { all: last } })));
  };
  const drop = async (names: Iterable<string>): Promise<void> => {
    for (const name of names) if (written.delete(name)) await remove(name);
  };

  // 1. Read.
  const said = boxSaid(parts, frame);
  let cube = said === null ? { corner: [0, 0, 0] as const, bits: 32 } : cubeRound(said);
  const read = await all('read', batchesOf(parts, sizes.batch).map((pieces) => ({ pieces, cube })), (part) => progress?.(READING * part));
  const box = read.reduce<StepBox | null>((sum, answer) => (sum === null || answer.box === null ? (sum ?? answer.box) : joined(sum, answer.box)), null);
  if (box === null) throw new CloudFileError('empty', 'The files have no points.');
  let tables = read.flatMap((answer) => answer.tables);
  tables.forEach(({ file }) => written.add(file));
  const counts = parts.map(() => 0);
  let lost = 0;
  for (const [part, points, without] of read.flatMap((answer) => answer.counts)) {
    counts[part] += points;
    lost += without;
  }
  await turn();

  // 2. Divide. When the files said nothing of their box, or were wrong, the points were sorted by the wrong cells.
  const units: Unit[] = [];
  let dense: Unit[] = [];
  if (said === null || !contains({ min: cube.corner, max: farCorner(cube) }, box)) {
    cube = cubeRound(box);
    dense = [{ node: { level: 0, x: 0, y: 0, z: 0 }, count: 0, from: tables.map(({ file, first, counts: sizes }) => [file, first, sizes.reduce((sum, size) => sum + size, 0)]) }];
  } else divide({ level: 0, x: 0, y: 0, z: 0 }, tables, sizes.unit, cube, units, dense);
  while (dense.length > 0) {
    const asks = dense.flatMap(({ node, from }) => sharesOf(from, sizes.batch).map((share) => ({ node, ask: { from: share, cube, level: node.level } })));
    const sorted = await all('sort', asks.map(({ ask }) => ask));
    await turn();
    const again: Unit[] = [];
    for (const { node } of dense) {
      tables = sorted.filter((_, i) => asks[i].node === node).map(({ table }) => table);
      tables.forEach(({ file }) => written.add(file));
      divide(node, tables, sizes.unit, cube, units, again);
    }
    dense = again;
    // What was sorted again has no unit that reads the old copy.
    const needed = new Set([...units, ...dense].flatMap(({ from }) => from.map(([file]) => file)));
    await drop([...written].filter((name) => !needed.has(name)));
  }

  // 3. Build, the largest units first, so that no worker is left with one at the end.
  units.sort((a, b) => b.count - a.count);
  const built = await all('build', units.map(({ node, from }) => ({ node, from, cube })), (part) => progress?.(READING + BUILDING * part));
  await turn();
  await drop([...written]);
  const tiles = built.flatMap((answer) => answer.tiles);

  // 4. Join, from the lowest level up.
  let tops: TileTop[] = built.map(({ top }) => top);
  tops.forEach(({ from: [file] }) => written.add(file));
  for (let level = Math.max(...tops.map((top) => top.level)); level > 0; level--) {
    const parents = new Map<string, { node: TileNode; children: TileTop[] }>();
    for (const top of tops.filter((one) => one.level === level)) {
      const node = { level: level - 1, x: top.x >> 1, y: top.y >> 1, z: top.z >> 1 };
      const key = `${node.x} ${node.y} ${node.z}`;
      if (!parents.has(key)) parents.set(key, { node, children: [] });
      parents.get(key)!.children.push(top);
    }
    const joins = await all('join', [...parents.values()].map((parent) => ({ ...parent, cube })));
    await turn();
    tops = [...tops.filter((one) => one.level !== level), ...joins.map(({ top }) => top)];
    tops.forEach(({ from: [file] }) => written.add(file));
    tiles.push(...joins.flatMap((answer) => answer.tiles));
    const needed = new Set(tops.map(({ from: [file] }) => file));
    await drop([...written].filter((name) => !needed.has(name)));
  }
  tiles.push(...(await all('keep', tops.map((top) => ({ top })))).flatMap((answer) => answer.tiles));
  await turn(true);
  await drop([...written]);
  progress?.(1);
  return { version: 1, frame, cube, box, count: counts.reduce((sum, count) => sum + count, 0), lost, parts: parts.map(({ has }, i) => ({ count: counts[i], has })), tiles };
}

const farCorner = ({ corner, bits }: CloudCube): StepBox['max'] => [corner[0] + 2 ** bits - 1, corner[1] + 2 ** bits - 1, corner[2] + 2 ** bits - 1];

/** Pieces of the files, together about as many points as a worker sorts at once. */
function batchesOf(parts: readonly CloudPart[], batch: number): (readonly [number, number])[][] {
  const batches: (readonly [number, number])[][] = [];
  let [current, held]: [(readonly [number, number])[], number] = [[], 0];
  parts.forEach(({ points, pieces }, part) => {
    // A list doesn't say how many it has. In 4 MB there are about as many as this.
    const each = points === null ? 130_000 : points / pieces;
    for (let piece = 0; piece < pieces; piece++) {
      if (held > 0 && held + each > batch) {
        batches.push(current);
        [current, held] = [[], 0];
      }
      current.push([part, piece]);
      held += each;
    }
  });
  if (current.length > 0) batches.push(current);
  return batches;
}

/** Stretches in shares of at most so many points. */
function sharesOf(from: readonly Stretch[], most: number): Stretch[][] {
  const shares: Stretch[][] = [];
  let [share, held]: [Stretch[], number] = [[], 0];
  for (const [file, first, count] of from)
    for (let done = 0; done < count; ) {
      const take = Math.min(count - done, most - held);
      share.push([file, first + done, take]);
      done += take;
      held += take;
      if (held === most) {
        shares.push(share);
        [share, held] = [[], 0];
      }
    }
  if (held > 0) shares.push(share);
  return shares;
}

/** Puts the cells of a tile together: the largest tiles below it with few enough points are units, and a cell with too many has to be sorted again. */
function divide(base: TileNode, tables: readonly CellTable[], limit: number, cube: CloudCube, units: Unit[], dense: Unit[]): void {
  const side = 1 << CELL_BITS;
  const at = (x: number, y: number, z: number): number => x | (y << CELL_BITS) | (z << (2 * CELL_BITS));
  /** Of each level of the grid, how many points each cell has; the last one is the cells of the tables. */
  const levels = Array.from({ length: CELL_BITS + 1 }, () => new Float64Array(side ** 3));
  for (const { keys, counts } of tables) for (let i = 0; i < keys.length; i++) levels[CELL_BITS][keys[i]] += counts[i];
  for (let level = CELL_BITS; level > 0; level--) {
    const most = 1 << level;
    for (let z = 0; z < most; z++) for (let y = 0; y < most; y++) for (let x = 0; x < most; x++) levels[level - 1][at(x >> 1, y >> 1, z >> 1)] += levels[level][at(x, y, z)];
  }
  const unitOf = new Array<Unit | undefined>(side ** 3);
  const visit = (level: number, x: number, y: number, z: number): void => {
    const count = levels[level][at(x, y, z)];
    if (count === 0) return;
    if (count > limit && level < CELL_BITS) {
      for (let c = 0; c < 8; c++) visit(level + 1, 2 * x + (c & 1), 2 * y + ((c >> 1) & 1), 2 * z + (c >> 2));
      return;
    }
    const down = CELL_BITS - level;
    const unit: Unit = { node: { level: base.level + level, x: base.x * 2 ** level + x, y: base.y * 2 ** level + y, z: base.z * 2 ** level + z }, count, from: [] };
    // Where a cell is one step wide, its points share a place: then there is nothing left to divide.
    (count > limit && unit.node.level < cube.bits ? dense : units).push(unit);
    for (let cz = z << down; cz < (z + 1) << down; cz++) for (let cy = y << down; cy < (y + 1) << down; cy++) for (let cx = x << down; cx < (x + 1) << down; cx++) unitOf[at(cx, cy, cz)] = unit;
  };
  visit(0, 0, 0, 0);
  for (const { file, first, keys, counts } of tables)
    for (let i = 0, next = first; i < keys.length; next += counts[i++]) {
      const { from } = unitOf[keys[i]]!;
      const last = from.at(-1);
      // Cells that stand beside each other in the file are read at once.
      if (last !== undefined && last[0] === file && last[1] + last[2] === next) from[from.length - 1] = [file, last[1], last[2] + counts[i]];
      else from.push([file, next, counts[i]]);
    }
}
