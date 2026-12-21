import { describe, expect, it } from 'vitest';
import type { ByteFile } from './file';
import { openLas, readLas } from './las';
import { chunksOf } from './laz/chunk-table';
import { fixture, memoryFile, pointsOf, problemOf } from './testing';

const open = (name: string) => openLas(memoryFile(fixture(name)));

/** The sample with these records between its header and its points, in place of its own. */
function withRecords(records: readonly { readonly user: string; readonly id: number; readonly bytes: Uint8Array }[]): Uint8Array {
  const file = fixture('simple.las');
  const from = new DataView(file.buffer, file.byteOffset);
  const [header, points] = [from.getUint16(94, true), from.getUint32(96, true)];
  const made = records.map(({ user, id, bytes }) => {
    const record = new Uint8Array(54 + bytes.length);
    record.set(new TextEncoder().encode(user), 2);
    new DataView(record.buffer).setUint16(18, id, true);
    new DataView(record.buffer).setUint16(20, bytes.length, true);
    record.set(bytes, 54);
    return record;
  });
  const between = made.reduce((sum, { length }) => sum + length, 0);
  const all = new Uint8Array(header + between + file.length - points);
  all.set(file.subarray(0, header));
  let at = header;
  for (const record of made) {
    all.set(record, at);
    at += record.length;
  }
  all.set(file.subarray(points), at);
  new DataView(all.buffer).setUint32(96, header + between, true);
  new DataView(all.buffer).setUint32(100, records.length, true);
  return all;
}
/** GeoTIFF's keys, each with a number of 16 bits as its value. */
const keys = (...values: readonly (readonly [key: number, value: number])[]) => ({
  user: 'LASF_Projection',
  id: 34735,
  bytes: new Uint8Array(Uint16Array.from([1, 1, 0, values.length, ...values.flatMap(([key, value]) => [key, 0, 1, value])]).buffer),
});
const crsIn = async (...records: Parameters<typeof withRecords>[0]) => (await openLas(memoryFile(withRecords(records)))).crs;

describe('openLas', () => {
  it('reads what the header says', async () => {
    const { kind, points, scale, has, box, offset, pieces } = await open('simple.las');
    expect({ kind, points, scale, has, pieces }).toEqual({ kind: 'las', points: 1065, scale: [0.01, 0.01, 0.01], has: { brightness: true, kind: true, colors: true }, pieces: 1 });
    const metres = [box!.min, box!.max].map((corner) => corner.map((value, i) => +(value * scale[i] + offset[i]).toFixed(2)));
    expect(metres).toEqual([
      [635619.85, 848899.7, 406.59],
      [638982.55, 853535.43, 586.38],
    ]);
  });

  it('reads the same points packed, in format 3', async () => {
    const packed = await open('simple.laz');
    expect(packed.kind).toBe('laz');
    const points = await pointsOf(fixture('simple.laz'));
    expect(points).toHaveLength(1065);
    expect(points).toEqual(await pointsOf(fixture('simple.las')));
  });

  it('reads the same points packed, in format 7 and as COPC, which has them in another order', async () => {
    expect((await open('with-color.copc.laz')).kind).toBe('copc');
    expect((await pointsOf(fixture('with-color.copc.laz'))).sort()).toEqual((await pointsOf(fixture('with-color.las'))).sort());
  });

  it('takes colours of 8 bits and of 16 bits', async () => {
    const wide = fixture('simple.las');
    const view = new DataView(wide.buffer);
    const [start, length] = [view.getUint32(96, true), view.getUint16(105, true)];
    const first = async (bytes: Uint8Array): Promise<number[]> => {
      const { colors } = await readLas(memoryFile(bytes), await openLas(memoryFile(bytes)), 0);
      return [...colors!.slice(0, 3)];
    };
    const [r, g, b] = await first(wide);
    for (let i = 0; i < 1065; i++) for (let c = 0; c < 3; c++) view.setUint16(start + i * length + 28 + 2 * c, view.getUint16(start + i * length + 28 + 2 * c, true) * 256, true);
    expect(await first(wide)).toEqual([r, g, b]);
    expect(r + g + b).toBeGreaterThan(0);
  });

  it('says which coordinate system and unit the file names', async () => {
    const nothing = { epsg: null, verticalEpsg: null, wkt: null, unit: null };
    expect(await crsIn()).toBeNull();
    expect(await crsIn(keys([1024, 1], [3072, 31370], [3076, 9001], [4096, 5710]))).toEqual({ ...nothing, epsg: 31370, verticalEpsg: 5710, unit: 1 });
    // One that the user made up has no number, but its unit is said.
    expect(await crsIn(keys([3072, 32767], [2048, 32767], [3076, 9002]))).toEqual({ ...nothing, unit: 0.3048 });
    expect((await crsIn(keys([3076, 9003])))!.unit).toBeCloseTo(0.3048006, 7);
    expect(await crsIn(keys([3072, 32767], [3076, 9999]))).toBeNull();
    const text = (user: string) => ({ user, id: 2112, bytes: new TextEncoder().encode('PROJCS["Site"]\0') });
    expect(await crsIn(text('LASF_Projection'))).toEqual({ ...nothing, wkt: 'PROJCS["Site"]' });
    expect(await crsIn({ ...text('somebody'), id: 7 }, text('liblas'))).toEqual({ ...nothing, wkt: 'PROJCS["Site"]' });
    expect(await crsIn(text('somebody'))).toBeNull();
    // The points are found behind the records.
    expect(await pointsOf(withRecords([keys([3072, 31370])]))).toEqual(await pointsOf(fixture('simple.las')));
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
