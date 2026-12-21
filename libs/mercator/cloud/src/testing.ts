import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ByteFile, CloudFile } from './file';

// Only for tests: files of the fixtures, and all points of a file at once.

export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

export const memoryFile = (bytes: Uint8Array): ByteFile => ({ size: bytes.length, read: async (at, length) => bytes.slice(at, at + length) });

/** Every point as text, in the file's own unit: place, brightness, class, colour. */
export async function pointsOf(file: CloudFile): Promise<string[]> {
  const points: string[] = [];
  for (let piece = 0; piece < file.pieces.length; piece++) {
    const { count, x, y, z, brightness, kind, colors } = await file.read(piece);
    for (let i = 0; i < count; i++) {
      const place = [x, y, z].map((axis, a) => (axis[i] * file.scale[a] + file.offset[a]).toFixed(3));
      points.push([...place, brightness?.[i], kind?.[i], colors?.slice(3 * i, 3 * i + 3)].join(' '));
    }
  }
  return points;
}
