import { bytesOf, CloudFileError, viewOf, type ByteFile } from '../file';
import { Numbers, RangeDecoder } from './range';

// Where the chunks of a LAZ file are (docs/mercator_point_clouds_PRD.md D4, F6). Each can be read without the others, so several workers can.
// The table itself is packed with the same coder as the points. Ported from laz-perf (Apache License 2.0, licenses/laz-perf.txt).

/** What the "laszip encoded" record of the header says. */
export interface LaszipRecord {
  /** 2: values of a point one after the other (formats 0 to 5). 3: each kind of value in a layer of its own (6 to 10). */
  readonly compressor: number;
  /** Points in a chunk; `OWN_SIZES` when each chunk says so itself, as in COPC. */
  readonly chunkSize: number;
  /** The highest version of a kind of value: 4 has a repaired way to change between scanner channels. */
  readonly version: number;
}

const OWN_SIZES = 0xffffffff;

export interface Chunk {
  readonly at: number;
  readonly length: number;
  readonly count: number;
}

export function laszipRecord(bytes: Uint8Array): LaszipRecord {
  const view = viewOf(bytes);
  const items = view.getUint16(32, true);
  let version = 0;
  for (let i = 0; i < items; i++) version = Math.max(version, view.getUint16(34 + 6 * i + 4, true));
  return { compressor: view.getUint16(0, true), chunkSize: view.getUint32(12, true), version };
}

export async function chunksOf(file: ByteFile, pointsAt: number, points: number, chunkSize: number): Promise<Chunk[]> {
  const tableAt = Number(viewOf(await bytesOf(file, pointsAt, 8)).getBigInt64(0, true));
  // -1 is what a writer leaves that couldn't go back to the start of its file. It has the table's place at the very end then.
  const at = tableAt > 0 ? tableAt : Number(viewOf(await bytesOf(file, file.size - 8, 8)).getBigInt64(0, true));
  const count = viewOf(await bytesOf(file, at, 8)).getUint32(4, true);
  if (count > points) throw new CloudFileError('damaged', 'The table of chunks has more chunks than points.');
  // A number takes 5 bytes at most, and there are two for a chunk.
  const table = new RangeDecoder(await bytesOf(file, at + 8, Math.min(file.size - at - 8, 16 + 10 * count)), 0);
  const numbers = new Numbers(32);
  const chunks: Chunk[] = [];
  let next = pointsAt + 8;
  let left = points;
  for (let i = 0, amount = 0, length = 0; i < count; i++) {
    amount = chunkSize === OWN_SIZES ? numbers.read(table, amount, 0) : Math.min(chunkSize, left);
    length = numbers.read(table, length, 1);
    if (amount < 0 || length <= 0 || amount > left || next + length > file.size) throw new CloudFileError('damaged', `Chunk ${i} is not in the file.`);
    if (amount > 0) chunks.push({ at: next, length, count: amount });
    next += length;
    left -= amount;
  }
  if (left > 0) throw new CloudFileError('damaged', `${left} points are in no chunk.`);
  return chunks;
}
