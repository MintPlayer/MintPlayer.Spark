import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ByteFile, CloudFileError, CloudProblem } from './file';
import { openCloudFile, readCloudPiece } from './open';
import { checksumOf } from './e57/pages';
import type { CloudDisk } from './tiles/disk';

// Only for tests: files of the fixtures, made-up ones, and all points of a file at once.

export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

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
