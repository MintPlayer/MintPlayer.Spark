import { FARTHEST, viewOf, type CloudPart, type PointColumns, type Triple } from '../file';

// A point while the tiles are made: five words of 32 bits, so that it is moved as numbers and not byte by byte. x, y and z are whole numbers of
// the whole cloud; then brightness, class and red; then green, blue and which part it is of.

export const WORDS = 5;
export const RECORD = 4 * WORDS;

/**
 * A fixed pseudo-random number of the point at `p`, made from its place and its part (docs/mercator_field_scans_PRD.md D39). A cell of a tile keeps
 * the point with the lowest, instead of the first that comes: so each scan has its share of the coarse tiles, and the same files still give the same
 * tiles. A record has no word for the point's place in its file, and one more would make every record a quarter larger.
 */
export function rankOf(records: Uint32Array, p: number): number {
  let h = Math.imul(records[p] ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ records[p + 1], 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ records[p + 2], 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15) ^ (records[p + 4] >>> 16), 0x165667b1);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The cloud's whole numbers: `value × step + origin` is the place in the files' unit. They are 0 to 2^32, with the cloud round the middle. */
export interface CloudFrame {
  readonly step: number;
  readonly origin: Triple;
}

/** A cube with a side of 2^bits steps: the outermost tile. */
export interface CloudCube {
  readonly corner: Triple;
  readonly bits: number;
}

/** A tile's place: the cube's side is divided by two at each level. */
export interface TileNode {
  readonly level: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface StepBox {
  readonly min: Triple;
  readonly max: Triple;
}

const triple = (of: (axis: number) => number): Triple => [of(0), of(1), of(2)];

/** One frame for all parts, with the finest of their steps, unless the cloud is too large for that. */
export function frameOf(parts: readonly CloudPart[]): CloudFrame {
  const sides = parts.map(({ box, scale, offset }) => {
    const corner = (at: Triple | undefined): Triple => triple((a) => (at?.[a] ?? 0) * scale[a] + offset[a]);
    return { min: corner(box?.min), max: corner(box?.max) };
  });
  const min = triple((a) => Math.min(...sides.map((side) => side.min[a])));
  const max = triple((a) => Math.max(...sides.map((side) => side.max[a])));
  let step = Math.min(...parts.flatMap(({ scale }) => scale));
  // A quarter of the range is for what is outside a box that isn't right.
  while (Math.max(...max.map((high, a) => high - min[a])) / step > FARTHEST) step *= 10;
  // On a whole step of the first part, so that its numbers stay what they are.
  const { offset } = parts[0];
  return { step, origin: triple((a) => offset[a] + (Math.round(((min[a] + max[a]) / 2 - offset[a]) / step) - FARTHEST) * step) };
}

/** The box that the parts say they have, in the cloud's steps; null when one of them says nothing. */
export function boxSaid(parts: readonly CloudPart[], { step, origin }: CloudFrame): StepBox | null {
  const boxes = parts.map(({ box, scale, offset }) => {
    if (box === null) return null;
    const corner = (at: Triple): Triple => triple((a) => Math.round((at[a] * scale[a] + offset[a] - origin[a]) / step));
    return { min: corner(box.min), max: corner(box.max) };
  });
  return boxes.every((box) => box !== null) ? boxes.reduce(joined) : null;
}

export const joined = (a: StepBox, b: StepBox): StepBox => ({ min: triple((i) => Math.min(a.min[i], b.min[i])), max: triple((i) => Math.max(a.max[i], b.max[i])) });

export const contains = (outer: StepBox, inner: StepBox): boolean => inner.min.every((low, a) => low >= outer.min[a]) && inner.max.every((high, a) => high <= outer.max[a]);

export const cubeRound = ({ min, max }: StepBox): CloudCube => ({ corner: min, bits: Math.ceil(Math.log2(Math.max(...max.map((high, a) => high - min[a])) + 1)) });

/** How far to shift a place to the right for the cell that it is in, with 2^cells cells on a side of a tile at that level. */
export const shiftOf = ({ bits }: CloudCube, level: number, cells: number): number => Math.max(0, bits - level - cells);

/** Writes points behind the first `at` records, and gives how many there are then. Points outside the frame are counted as lost. */
export function putRecords(records: Uint32Array, at: number, columns: PointColumns, from: number, to: number, part: number, source: CloudPart, frame: CloudFrame): { at: number; lost: number } {
  const { x, y, z, brightness, kind, colors } = columns;
  const [ax, ay, az] = source.scale.map((scale) => scale / frame.step);
  const [bx, by, bz] = source.offset.map((offset, a) => (offset - frame.origin[a]) / frame.step);
  let p = at * WORDS;
  let lost = 0;
  for (let i = from; i < to; i++) {
    const [px, py, pz] = [Math.round(x[i] * ax + bx), Math.round(y[i] * ay + by), Math.round(z[i] * az + bz)];
    if (!(px >= 0 && py >= 0 && pz >= 0 && px < 0x100000000 && py < 0x100000000 && pz < 0x100000000)) {
      lost++;
      continue;
    }
    records[p] = px;
    records[p + 1] = py;
    records[p + 2] = pz;
    let [red, green, blue] = [0, 0, 0];
    if (colors !== null) {
      red = colors[3 * i];
      green = colors[3 * i + 1];
      blue = colors[3 * i + 2];
    }
    records[p + 3] = (brightness === null ? 0 : brightness[i]) | ((kind === null ? 0 : kind[i]) << 16) | (red << 24);
    records[p + 4] = green | (blue << 8) | (part << 16);
    p += WORDS;
  }
  return { at: p / WORDS, lost };
}

export function boxOfRecords(records: Uint32Array): StepBox | null {
  if (records.length === 0) return null;
  const [min, max] = [
    [Infinity, Infinity, Infinity],
    [0, 0, 0],
  ];
  for (let p = 0; p < records.length; p += WORDS)
    for (let a = 0; a < 3; a++) {
      const value = records[p + a];
      if (value < min[a]) min[a] = value;
      if (value > max[a]) max[a] = value;
    }
  return { min: triple((a) => min[a]), max: triple((a) => max[a]) };
}

/** 64 cells on each side: into how many a tile's points are sorted before it is known which tiles there will be. */
export const CELL_BITS = 6;

/** The records sorted by cell of a tile, with how many are in each cell that has some. A cell's key is x, y and z of 6 bits each. */
export function sortedByCell(records: Uint32Array, cube: CloudCube, level: number): { sorted: Uint32Array; keys: Uint32Array; counts: Uint32Array } {
  const shift = shiftOf(cube, level, CELL_BITS);
  const [cx, cy, cz] = cube.corner;
  const count = records.length / WORDS;
  const cells = new Uint32Array(count);
  const starts = new Uint32Array(1 << (3 * CELL_BITS));
  for (let i = 0, p = 0; i < count; i++, p += WORDS)
    starts[(cells[i] = (((records[p] - cx) >>> shift) & 63) | ((((records[p + 1] - cy) >>> shift) & 63) << 6) | ((((records[p + 2] - cz) >>> shift) & 63) << 12))]++;
  const keys: number[] = [];
  for (let key = 0, at = 0; key < starts.length; key++) {
    const size = starts[key];
    if (size > 0) keys.push(key);
    starts[key] = at;
    at += size;
  }
  const first = Uint32Array.from(keys, (key) => starts[key]);
  const sorted = new Uint32Array(records.length);
  for (let i = 0, p = 0; i < count; i++) {
    let to = starts[cells[i]]++ * WORDS;
    for (let w = 0; w < WORDS; w++) sorted[to++] = records[p++];
  }
  return { sorted, keys: Uint32Array.from(keys), counts: first.map((at, i) => (i + 1 < first.length ? first[i + 1] : count) - at) };
}

/** The points of a tile, each kind of value in a list of its own. Places are from the tile's `min`. */
export interface TilePoints {
  readonly count: number;
  readonly min: Triple;
  readonly x: Uint32Array;
  readonly y: Uint32Array;
  readonly z: Uint32Array;
  readonly brightness: Uint16Array;
  readonly kind: Uint8Array;
  readonly colors: Uint8Array;
  readonly part: Uint16Array;
}

/** What stands before a packed tile: which columns of bytes are in it, the value of those that aren't, and the lowest x, y and z. */
const HEAD = 4 + RECORD + 12;

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream)).arrayBuffer());
}

/**
 * A tile's records as they are kept: a column for each byte of a record, deflated. Places are from the lowest, so that their high bytes are
 * mostly 0, and a column with one value is not written at all.
 */
export async function packTile(records: Uint32Array, { min }: StepBox): Promise<Uint8Array> {
  const count = records.length / WORDS;
  const columns = new Uint8Array(RECORD * count);
  const head = new Uint8Array(HEAD);
  const view = viewOf(head);
  let mask = 0;
  let end = 0;
  for (let c = 0; c < RECORD; c++) {
    const [word, shift] = [c >> 2, 8 * (c & 3)];
    const from = word < 3 ? min[word] : 0;
    const first = ((records[word] - from) >>> shift) & 255;
    let changes = 0;
    for (let i = 0, p = word; i < count; i++, p += WORDS) changes |= (columns[end + i] = (records[p] - from) >>> shift) ^ first;
    head[4 + c] = first;
    if ((changes & 255) !== 0) {
      mask |= 1 << c;
      end += count;
    }
  }
  view.setUint32(0, mask, true);
  min.forEach((low, a) => view.setUint32(4 + RECORD + 4 * a, low, true));
  const packed = await through(columns.subarray(0, end), new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(HEAD + packed.length);
  bytes.set(head);
  bytes.set(packed, HEAD);
  return bytes;
}

export async function unpackTile(bytes: Uint8Array, count: number): Promise<TilePoints> {
  const view = viewOf(bytes);
  const mask = view.getUint32(0, true);
  const columns = await through(bytes.subarray(HEAD), new DecompressionStream('deflate-raw'));
  let next = 0;
  /** The bytes of the columns from `first`, put together to numbers. */
  const read = <T extends Uint8Array | Uint16Array | Uint32Array>(first: number, values: T): T => {
    for (let b = 0; b < values.BYTES_PER_ELEMENT; b++) {
      const [c, shift] = [first + b, 8 * b];
      const written = (mask & (1 << c)) !== 0;
      const one = bytes[4 + c];
      if (written) for (let i = 0; i < count; i++) values[i] |= columns[next + i] << shift;
      else if (one !== 0) for (let i = 0; i < count; i++) values[i] |= one << shift;
      if (written) next += count;
    }
    return values;
  };
  const list = (): Uint32Array => new Uint32Array(count);
  const [x, y, z] = [read(0, list()), read(4, list()), read(8, list())];
  const brightness = read(12, new Uint16Array(count));
  const kind = read(14, new Uint8Array(count));
  const colors = new Uint8Array(3 * count);
  for (let c = 0; c < 3; c++) {
    const one = read(15 + c, new Uint8Array(count));
    for (let i = 0; i < count; i++) colors[3 * i + c] = one[i];
  }
  const part = read(18, new Uint16Array(count));
  return { count, min: triple((a) => view.getUint32(4 + RECORD + 4 * a, true)), x, y, z, brightness, kind, colors, part };
}
