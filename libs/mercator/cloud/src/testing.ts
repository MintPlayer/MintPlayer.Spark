import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ByteFile, CloudFileError, CloudProblem } from './file';
import { openCloudFile, readCloudPiece } from './open';
import { checksumOf } from './e57/pages';
import type { Vec3 } from './match';
import type { CloudDisk } from './tiles/disk';

// Only for tests: files of the fixtures, made-up ones, and all points of a file at once.

export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

/** Where the made-up room lies: Lambert-sized coordinates. */
export const BASE: Vec3 = [150_000, 170_000, 20];

/** Numbers from 0 to 1 that are the same every run (mulberry32). Not with the sum of `noise`: that one outgrows the whole numbers that are exact, and soon repeats itself. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** A little noise that is the same every run: ±1 mm. */
export function noise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (state / 2_147_483_648 - 0.5) * 0.002;
  };
}

/** A made-up room: a floor, four walls and a pillar, a point every `step` metres, starting `from` into the grid. */
export function room(step: number, from: number, seed: number, floorOnly = false): Float64Array {
  const jitter = noise(seed);
  const out: number[] = [];
  const put = (x: number, y: number, z: number) => out.push(BASE[0] + x + jitter(), BASE[1] + y + jitter(), BASE[2] + z + jitter());
  for (let x = from; x < 10; x += step) for (let y = from; y < 8; y += step) put(x, y, 0);
  if (floorOnly) return Float64Array.from(out);
  for (let s = from; s < 10; s += step) for (let z = from; z < 3; z += step) { put(s, 0, z); put(s, 8, z); }
  for (let s = from; s < 8; s += step) for (let z = from; z < 3; z += step) { put(0, s, z); put(10, s, z); }
  // A pillar, whose faces turn a different way.
  const [cx, cy, half, c, si] = [6, 3, 0.6, Math.cos(0.5), Math.sin(0.5)];
  for (let s = -half + from; s < half; s += step) {
    for (let z = from; z < 3; z += step) {
      for (const [u, v] of [[s, -half], [s, half], [-half, s], [half, s]]) put(cx + c * u - si * v, cy + si * u + c * v, z);
    }
  }
  return Float64Array.from(out);
}

/** The points turned counter-clockwise about the pivot, then shifted. */
export function moved(points: Float64Array, pivot: Vec3, turn: number, shift: Vec3): Float64Array {
  const out = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const rx = points[i] - pivot[0];
    const ry = points[i + 1] - pivot[1];
    out[i] = pivot[0] + Math.cos(turn) * rx - Math.sin(turn) * ry + shift[0];
    out[i + 1] = pivot[1] + Math.sin(turn) * rx + Math.cos(turn) * ry + shift[1];
    out[i + 2] = points[i + 2] + shift[2];
  }
  return out;
}

export const memoryFile = (bytes: Uint8Array): ByteFile => ({ size: bytes.length, read: async (at, length) => bytes.slice(at, at + length) });

/** A disk in memory, which is as strict as the browser's: what is still being written can't be read. */
export function memoryDisk(): CloudDisk & { readonly names: () => string[] } {
  const files = new Map<string, { bytes: number[]; open: boolean }>();
  return {
    names: () => [...files.keys()].sort(),
    create: async (name) => {
      if (files.get(name)?.open === true) throw new Error(`${name} is being written.`);
      const file = { bytes: [] as number[], open: true };
      files.set(name, file);
      return {
        append: (bytes) => {
          const at = file.bytes.length;
          for (const byte of bytes) file.bytes.push(byte);
          return at;
        },
        close: () => void (file.open = false),
      };
    },
    open: async (name) => {
      const file = files.get(name);
      if (file === undefined || file.open) throw new Error(`${name} can't be read.`);
      return memoryFile(Uint8Array.from(file.bytes));
    },
    remove: async (name) => {
      if (files.get(name)?.open !== false) throw new Error(`${name} can't be removed.`);
      files.delete(name);
    },
  };
}

export const textFile = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Every point as text, in the file's own unit: place, brightness, class, colour. */
export async function pointsOf(bytes: Uint8Array): Promise<string[]> {
  const file = memoryFile(bytes);
  const points: string[] = [];
  for (const part of await openCloudFile(file))
    for (let piece = 0; piece < part.pieces; piece++) {
      const { count, x, y, z, brightness, kind, colors } = await readCloudPiece(file, part, piece);
      for (let i = 0; i < count; i++) {
        const place = [x, y, z].map((axis, a) => (axis[i] * part.scale[a] + part.offset[a]).toFixed(3));
        points.push([...place, brightness?.[i], kind?.[i], colors?.slice(3 * i, 3 * i + 3)].join(' '));
      }
    }
  return points;
}

/** What is wrong with a file, once all of it is read; null when nothing is. */
export async function problemOf(bytes: Uint8Array): Promise<CloudProblem | null> {
  try {
    await pointsOf(bytes);
    return null;
  } catch (error) {
    return (error as CloudFileError).problem;
  }
}

const PAGE = 1024;

/** An E57 file with one scan: its description round the points, and the streams as they are, cut into packets of so many bytes a stream. */
export function e57File(scan: { readonly prototype: string; readonly count: number; readonly around?: string; readonly streams: readonly Uint8Array[] }, bytesInPacket: number): Uint8Array {
  const physical = (logical: number): number => logical + 4 * Math.floor(logical / (PAGE - 4));
  const packets: Uint8Array[] = [];
  const longest = Math.max(...scan.streams.map((stream) => stream.length));
  for (let from = 0; from < longest; from += bytesInPacket) {
    const parts = scan.streams.map((stream) => stream.subarray(from, from + bytesInPacket));
    const length = 6 + 2 * parts.length + parts.reduce((sum, part) => sum + part.length, 0);
    const packet = new Uint8Array(Math.ceil(length / 4) * 4);
    const view = new DataView(packet.buffer);
    packet[0] = 1;
    view.setUint16(2, packet.length - 1, true);
    view.setUint16(4, parts.length, true);
    let at = 6 + 2 * parts.length;
    parts.forEach((part, i) => {
      view.setUint16(6 + 2 * i, part.length, true);
      packet.set(part, at);
      at += part.length;
    });
    // An index and an empty packet between them, as some programs write.
    packets.push(packet, Uint8Array.of(0, 0, 15, 0, ...new Array<number>(12).fill(0)), Uint8Array.of(2, 0, 3, 0));
  }
  const data = packets.reduce((sum, packet) => sum + packet.length, 0);
  const xml = textFile(
    `<?xml version="1.0" encoding="UTF-8"?><e57Root type="Structure"><data3D type="Vector"><vectorChild type="Structure"><name type="String"><![CDATA[Hall & stairs]]></name>${scan.around ?? ''}` +
      `<points type="CompressedVector" fileOffset="48" recordCount="${scan.count}"><prototype type="Structure">${scan.prototype}</prototype></points></vectorChild></data3D></e57Root>`,
  );
  const logical = new Uint8Array(Math.ceil((48 + 32 + data + xml.length) / (PAGE - 4)) * (PAGE - 4));
  const view = new DataView(logical.buffer);
  const long = (at: number, value: number): void => view.setBigUint64(at, BigInt(value), true);
  logical.set(textFile('ASTM-E57'));
  view.setUint32(8, 1, true);
  long(16, (logical.length / (PAGE - 4)) * PAGE);
  long(24, physical(80 + data));
  long(32, xml.length);
  long(40, PAGE);
  logical[48] = 1;
  long(56, 32 + data);
  long(64, physical(80));
  let at = 80;
  for (const packet of packets) {
    logical.set(packet, at);
    at += packet.length;
  }
  logical.set(xml, at);
  const file = new Uint8Array((logical.length / (PAGE - 4)) * PAGE);
  for (let page = 0; page * PAGE < file.length; page++) {
    const content = logical.subarray(page * (PAGE - 4), (page + 1) * (PAGE - 4));
    file.set(content, page * PAGE);
    new DataView(file.buffer).setUint32((page + 1) * PAGE - 4, checksumOf(content));
  }
  return file;
}

/** Whole numbers, each in so many bits, one after the other. */
export function packedBits(values: readonly number[], bits: number): Uint8Array {
  const bytes = new Uint8Array(Math.ceil((values.length * bits) / 8));
  values.forEach((value, i) => {
    for (let b = 0; b < bits; b++) if (Math.floor(value / 2 ** b) % 2 === 1) bytes[(i * bits + b) >> 3] |= 1 << ((i * bits + b) & 7);
  });
  return bytes;
}

/** A point of a made-up scan: millimetres from the instrument's axis, x east, y north, z up, and how bright it was, 0 to 255. */
export interface ScanPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly brightness: number;
}

/** How many points of a cell a slab has: 256 in the first, 512, 1,024, 2,048, and 4,096 in every one after that. */
const capOf = (slab: number): number => [256, 512, 1024, 2048][slab] ?? 4096;

/**
 * A `.rwcx` laid out as docs/mercator_trimble_files.md §5 says: the head with its four blocks, and the points of the cells spread over the
 * slabs by the rule, each slab filled up to a multiple of 4,096 bytes. `change` writes a head that isn't so.
 */
export function rwcxFile(cells: readonly (readonly ScanPoint[])[], change: { readonly version?: number; readonly count?: number } = {}): Uint8Array {
  const slabs: ScanPoint[][] = [];
  const lasts = cells.map((cell) => {
    for (let k = 0, from = 0; ; k++) {
      const taken = cell.slice(from, from + capOf(k));
      (slabs[k] ??= []).push(...taken);
      from += taken.length;
      if (from >= cell.length) return { last: k, inLast: taken.length };
    }
  });
  const all = cells.flat();
  const box = (of: readonly ScanPoint[]): number[] => {
    if (of.length === 0) return [0, 0, 0, 0, 0, 0];
    const limits = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const { x, y, z } of of)
      [x, y, z].forEach((value, axis) => {
        if (!Number.isFinite(value)) return;
        limits[axis] = Math.min(limits[axis], value);
        limits[axis + 3] = Math.max(limits[axis + 3], value);
      });
    return limits;
  };
  const padded = (points: number): number => Math.ceil((20 * points) / 4096) * 4096;
  const size = 65_536 + slabs.reduce((sum, slab) => sum + padded(slab.length), 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x57, 0x5a, 0xf4, 0x51, 0xfb, 0xa7, 0x27]);
  view.setUint32(8, change.version ?? 300, true);
  view.setUint32(12, 40, true);
  const said = 'Survey.exe 1/1/2026 - 12:00';
  const blocks: readonly (readonly [id: string, write: (at: number) => number])[] = [
    ['79740b8dbfca73ba', (at) => {
      view.setUint32(at, said.length, true);
      for (let i = 0; i < said.length; i++) view.setUint16(at + 4 + 2 * i, said.charCodeAt(i), true);
      view.setUint32(at + 4 + 2 * said.length, 1_767_268_800, true);
      return 4 + 2 * said.length + 4 + 8;
    }],
    ['bdbe9e6216e3d79d', (at) => {
      view.setUint32(at, change.count ?? all.length, true);
      box(all).forEach((value, i) => view.setFloat64(at + 8 + 8 * i, value, true));
      return 56;
    }],
    ['3f6b8c00fd02c297', (at) => {
      view.setUint32(at, slabs.length, true);
      view.setUint32(at + 4, slabs.length, true);
      let from = 65_536;
      slabs.forEach((slab, k) => {
        [from, padded(slab.length), capOf(k)].forEach((value, i) => view.setBigUint64(at + 8 + 24 * k + 8 * i, BigInt(value), true));
        slab.forEach((point, i) => {
          const p = from + 20 * i;
          view.setFloat32(p, point.x, true);
          view.setFloat32(p + 4, point.y, true);
          view.setFloat32(p + 8, point.z, true);
          view.setUint32(p + 16, point.brightness, true);
        });
        from += padded(slab.length);
      });
      return 8 + 24 * slabs.length + 8;
    }],
    ['5fd3499cd616508e', (at) => {
      view.setUint32(at, cells.length, true);
      view.setUint32(at + 4, cells.length, true);
      cells.forEach((cell, c) => {
        const p = at + 8 + 64 * c;
        [cell.length, lasts[c].last, lasts[c].inLast, 0].forEach((value, i) => view.setUint32(p + 4 * i, value, true));
        box(cell).forEach((value, i) => view.setFloat64(p + 16 + 8 * i, value, true));
      });
      return 8 + 64 * cells.length + 8;
    }],
  ];
  let at = 56;
  blocks.forEach(([id, write], i) => {
    view.setBigUint64(16 + 8 * i, BigInt(at), true);
    for (let b = 0; b < 8; b++) bytes[at + b] = parseInt(id.slice(2 * b, 2 * b + 2), 16);
    view.setUint32(at + 8, 100, true);
    const length = write(at + 16);
    view.setUint32(at + 12, length, true);
    at += 16 + length;
  });
  return bytes;
}
