import { describe, expect, it } from 'vitest';
import type { ByteFile, CloudProblem } from './file';
import { openLas } from './las';
import { chunksOf } from './laz/chunk-table';
import { fixture, memoryFile, pointsOf } from './testing';

const open = (name: string) => openLas(memoryFile(fixture(name)));
const problemOf = async (bytes: Uint8Array): Promise<CloudProblem | null> => {
  try {
    const file = await openLas(memoryFile(bytes));
    for (let i = 0; i < file.pieces.length; i++) await file.read(i);
    return null;
  } catch (error) {
    return (error as { problem: CloudProblem }).problem;
  }
};

describe('openLas', () => {
  it('reads what the header says', async () => {
    const { kind, points, scale, has, box, offset, pieces } = await open('simple.las');
    expect({ kind, points, scale, has, pieces }).toEqual({ kind: 'las', points: 1065, scale: [0.01, 0.01, 0.01], has: { brightness: true, kind: true, colors: true }, pieces: [1065] });
    const metres = [box!.min, box!.max].map((corner) => corner.map((value, i) => +(value * scale[i] + offset[i]).toFixed(2)));
    expect(metres).toEqual([
      [635619.85, 848899.7, 406.59],
      [638982.55, 853535.43, 586.38],
    ]);
  });

  it('reads the same points packed, in format 3', async () => {
    const packed = await open('simple.laz');
    expect(packed.kind).toBe('laz');
    const points = await pointsOf(packed);
    expect(points).toHaveLength(1065);
    expect(points).toEqual(await pointsOf(await open('simple.las')));
  });

  it('reads the same points packed, in format 7 and as COPC, which has them in another order', async () => {
    const packed = await open('with-color.copc.laz');
    expect(packed.kind).toBe('copc');
    expect((await pointsOf(packed)).sort()).toEqual((await pointsOf(await open('with-color.las'))).sort());
  });

  it('takes colours of 8 bits and of 16 bits', async () => {
    const wide = fixture('simple.las');
    const view = new DataView(wide.buffer);
    const [start, length] = [view.getUint32(96, true), view.getUint16(105, true)];
    const first = async (bytes: Uint8Array): Promise<number[]> => {
      const { colors } = await (await openLas(memoryFile(bytes))).read(0);
      return [...colors!.slice(0, 3)];
    };
    const [r, g, b] = await first(wide);
    for (let i = 0; i < 1065; i++) for (let c = 0; c < 3; c++) view.setUint16(start + i * length + 28 + 2 * c, view.getUint16(start + i * length + 28 + 2 * c, true) * 256, true);
    expect(await first(wide)).toEqual([r, g, b]);
    expect(r + g + b).toBeGreaterThan(0);
  });

  it('says what is wrong with a file', async () => {
    const [plain, packed] = [fixture('simple.las'), fixture('simple.laz')];
    const changed = (bytes: Uint8Array, change: (view: DataView, copy: Uint8Array) => void): Uint8Array => {
      const copy = bytes.slice();
      change(new DataView(copy.buffer), copy);
      return copy;
    };
    expect(await problemOf(new Uint8Array(500))).toBe('kind');
    expect(await problemOf(plain.slice(0, 5000))).toBe('damaged');
    expect(await problemOf(packed.slice(0, 5000))).toBe('damaged');
    expect(await problemOf(changed(plain, (view) => view.setUint32(107, 0, true)))).toBe('empty');
    expect(await problemOf(changed(plain, (_, bytes) => (bytes[104] = 40)))).toBe('unsupported');
    expect(await problemOf(changed(plain, (view) => view.setFloat64(131, 0, true)))).toBe('damaged');
  });
});

describe('chunksOf', () => {
  it('finds the chunks of a file that says for each how many points it has', async () => {
    // Of a file of 81 MB, only the table: 278 chunks between bytes 1,736 and 81,112,786.
    const table = fixture('chunk-table.bin');
    const view = new DataView(table.buffer, table.byteOffset);
    const [pointsAt, tableAt] = [Number(view.getBigUint64(0, true)), Number(view.getBigUint64(8, true))];
    const file: ByteFile = {
      size: tableAt + table.length - 16,
      read: async (at, length) => (at === pointsAt ? table.slice(8, 16) : table.slice(16 + at - tableAt, 16 + at - tableAt + length)),
    };
    const chunks = await chunksOf(file, pointsAt, 10_653_336, 0xffffffff);
    expect([chunks.length, chunks.reduce((sum, { count }) => sum + count, 0)]).toEqual([278, 10_653_336]);
    expect(chunks.at(-1)!.at + chunks.at(-1)!.length).toBe(tableAt);
    expect(chunks.every(({ at, length }, i) => i === 0 || at === chunks[i - 1].at + chunks[i - 1].length || length === 0)).toBe(true);
  });
});
