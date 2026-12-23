import type { KeptCloud } from '../kept';
import type { ByteFile } from '../file';
import type { CloudDisk } from './disk';
import type { TileEntry } from './worker';

// A cloud's tiles as the server keeps them (docs/mercator_field_notes_PRD.md D55, S30): the tiler writes one pack for each worker, in the order that it
// built the tiles; the server stores slabs of at most 4 MB, ordered by level and then by place, so that the overview is in a few slabs and a view's tiles
// in few more. A tile is never across two slabs. The index says where each tile is: `file` is the slab's name, `at` the offset in it.

/** A slab is at most this many bytes, as the upload's parts are; a tile larger than that is a slab of its own. */
export const SLAB_BYTES = 4 * 1024 * 1024;

/** The name of slab `number` (from 1), which is also the `file` of its tiles, and the object the server stores. */
export const slabName = (number: number): string => `slab-${String(number).padStart(6, '0')}`;

/** The number of the slab that a name is the name of, or 0. */
export const slabNumber = (name: string): number => (/^slab-(\d{6})$/.exec(name)?.[1] === undefined ? 0 : Number(name.slice(5)));

/** A tile where the tiler put it, and where the slabs have it. */
export interface PlacedTile {
  readonly from: TileEntry;
  readonly to: TileEntry;
}

export interface SlabPlan {
  /** In the order of the slabs. */
  readonly tiles: readonly PlacedTile[];
  /** How many bytes each slab has, from the first. */
  readonly sizes: readonly number[];
}

/** Which of two tiles of one level is first: the one in the lower of the eight children, at each division from the outermost down (Morton order). */
function byPlace(a: TileEntry, b: TileEntry): number {
  if (a.level !== b.level) return a.level - b.level;
  for (let bit = a.level - 1; bit >= 0; bit--) {
    for (const axis of ['z', 'y', 'x'] as const) {
      const [one, other] = [Math.floor(a[axis] / 2 ** bit) % 2, Math.floor(b[axis] / 2 ** bit) % 2];
      if (one !== other) return one - other;
    }
  }
  return 0;
}

/** Cuts the tiles in slabs of at most `most` bytes. */
export function planSlabs(tiles: readonly TileEntry[], most = SLAB_BYTES): SlabPlan {
  const placed: PlacedTile[] = [];
  const sizes: number[] = [];
  let used = 0;
  for (const from of [...tiles].sort(byPlace)) {
    // A tile that doesn't fit in what is left of a slab starts the next one.
    if (sizes.length === 0 || (used > 0 && used + from.bytes > most)) {
      sizes.push(0);
      used = 0;
    }
    placed.push({ from, to: { ...from, file: slabName(sizes.length), at: used } });
    used += from.bytes;
    sizes[sizes.length - 1] = used;
  }
  return { tiles: placed, sizes };
}

/** The cloud as the server keeps it: its tiles in the slabs of the plan, in their order. */
export function slabbed(kept: KeptCloud, plan: SlabPlan): KeptCloud {
  return { ...kept, index: { ...kept.index, tiles: plan.tiles.map(({ to }) => to) } };
}

/** The slabs' bytes, one slab at a time, so that no more than one is in memory. */
export async function* readSlabs(plan: SlabPlan, disk: Pick<CloudDisk, 'open'>, from = 1): AsyncGenerator<{ readonly number: number; readonly bytes: Uint8Array }> {
  const files = new Map<string, Promise<ByteFile>>();
  const open = (name: string): Promise<ByteFile> => {
    let file = files.get(name);
    if (file === undefined) files.set(name, (file = disk.open(name)));
    return file;
  };
  let at = 0;
  for (let number = 1; number <= plan.sizes.length; number++) {
    const first = at;
    while (at < plan.tiles.length && plan.tiles[at].to.file === slabName(number)) at++;
    if (number < from) continue;
    const bytes = new Uint8Array(plan.sizes[number - 1]);
    for (const { from: source, to } of plan.tiles.slice(first, at)) {
      const read = await (await open(source.file)).read(source.at, source.bytes);
      if (read.length !== source.bytes) throw new Error(`The tile ${source.level}/${source.x}/${source.y}/${source.z} is cut off.`);
      bytes.set(read, to.at);
    }
    yield { number, bytes };
  }
}

/** The slabs' sizes of an index: where its last tile in each ends. */
export function slabSizes(tiles: readonly TileEntry[]): number[] {
  const sizes: number[] = [];
  for (const { file, at, bytes } of tiles) {
    const number = slabNumber(file);
    if (number === 0) continue;
    while (sizes.length < number) sizes.push(0);
    sizes[number - 1] = Math.max(sizes[number - 1], at + bytes);
  }
  return sizes;
}

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as unknown as BufferSource).then(() => writer.close());
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

/** The index as it is sent: JSON, gzipped. */
export const gzipJson = (value: unknown): Promise<Uint8Array> => through(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('gzip'));

export async function gunzipJson<T>(bytes: Uint8Array): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream('gzip')))) as T;
}
