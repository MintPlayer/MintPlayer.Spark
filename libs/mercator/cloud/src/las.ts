import { bytesOf, CloudFileError, columnsFor, viewOf, type ByteFile, type CloudCrs, type CloudPart, type PointColumns, type PointValues, type Triple } from './file';
import { chunksOf, laszipRecord, type Chunk } from './laz/chunk-table';
import { readChunk10 } from './laz/point10';
import { readChunk14 } from './laz/point14';

// LAS 1.0 to 1.4 (https://www.asprs.org/divisions-committees/lidar-division/laser-las-file-format-exchange-activities), packed as LAZ or not.
// A COPC file is a LAZ file, and is read as one.

/** Of each point format: its length without what a program added, and where its colours are. */
const FORMATS: readonly { readonly length: number; readonly colors: number | null; readonly time: boolean; readonly infrared?: true; readonly waves?: true }[] = [
  { length: 20, colors: null, time: false },
  { length: 28, colors: null, time: true },
  { length: 26, colors: 20, time: false },
  { length: 34, colors: 28, time: true },
  { length: 57, colors: null, time: true, waves: true },
  { length: 63, colors: 28, time: true, waves: true },
  { length: 30, colors: null, time: true },
  { length: 36, colors: 30, time: true },
  { length: 38, colors: 30, time: true, infrared: true },
  { length: 59, colors: null, time: true, waves: true },
  { length: 67, colors: 30, time: true, infrared: true, waves: true },
];

/** Points in a piece of a file that isn't packed. */
const PIECE = 50_000;

export const isLas = (start: Uint8Array): boolean => start.length >= 4 && start[0] === 0x4c && start[1] === 0x41 && start[2] === 0x53 && start[3] === 0x46;

export interface LasHow {
  readonly format: number;
  /** Bytes that a program added to each point. */
  readonly extra: number;
  readonly pointsAt: number;
  readonly count: number;
  /** Null when the points aren't packed. */
  readonly chunks: readonly Chunk[] | null;
  /** Packed with each kind of value in a layer of its own. */
  readonly layered: boolean;
  /** LASzip's version 4 (see `laz/point14.ts`). */
  readonly repaired: boolean;
  /** How many bits a colour has above the 8 that are kept. */
  readonly shift: number;
}

export type LasPart = CloudPart<LasHow>;

export async function openLas(file: ByteFile): Promise<LasPart> {
  const head = await bytesOf(file, 0, 227);
  const view = viewOf(head);
  if (!isLas(head)) throw new CloudFileError('kind', 'Not a LAS file.');
  const minor = head[25];
  const headerSize = view.getUint16(94, true);
  const pointsAt = view.getUint32(96, true);
  // The two high bits say that it is packed; no point format needs them.
  const packed = (head[104] & 0xc0) !== 0;
  const format = FORMATS[head[104] & 0x3f];
  const pointLength = view.getUint16(105, true);
  if (format === undefined || head[24] !== 1) throw new CloudFileError('unsupported', `LAS ${head[24]}.${minor} with point format ${head[104] & 0x3f}.`);
  if (pointLength < format.length || pointsAt < headerSize || headerSize < 227) throw new CloudFileError('damaged', 'The header contradicts itself.');

  const newer = minor >= 4 && headerSize >= 375 ? viewOf(await bytesOf(file, 0, 375)) : null;
  const points = newer === null ? view.getUint32(107, true) : Number(newer.getBigUint64(247, true));
  if (points === 0) throw new CloudFileError('empty', 'The file has no points.');
  const triple = (at: number, step = 8): Triple => [view.getFloat64(at, true), view.getFloat64(at + step, true), view.getFloat64(at + 2 * step, true)];
  const scale = triple(131);
  const offset = triple(155);
  if (![...scale, ...offset].every(Number.isFinite) || scale.some((value) => value <= 0)) throw new CloudFileError('damaged', 'The header has no scale.');
  const whole = (at: number): Triple => triple(at, 16).map((value, i) => Math.round((value - offset[i]) / scale[i])) as unknown as Triple;
  const [min, max] = [whole(187), whole(179)];
  const box = min.every((low, i) => Number.isFinite(low) && Number.isFinite(max[i]) && low <= max[i]) ? { min, max } : null;

  const records = await recordsOf(file, headerSize, pointsAt, view.getUint32(100, true));
  if (newer !== null) records.push(...(await laterRecordsOf(file, Number(newer.getBigUint64(235, true)), newer.getUint32(243, true))));
  const zip = records.find(({ user, id }) => user === 'laszip encoded' && id === 22204);
  const has: PointValues = { brightness: true, kind: true, colors: format.colors !== null };
  const facts = { name: null, points, scale, offset, box, has, crs: crsOf(records) };
  const how = { format: head[104] & 0x3f, extra: pointLength - format.length, pointsAt, count: points, shift: 0 };

  if (!packed) return withShift(file, { ...facts, kind: 'las', pieces: Math.ceil(points / PIECE), how: { ...how, chunks: null, layered: false, repaired: false } });

  if (zip === undefined) throw new CloudFileError('damaged', 'The points are packed, and nothing says how.');
  if (format.waves) throw new CloudFileError('unsupported', 'Packed points with waveforms.');
  const { compressor, chunkSize, version } = laszipRecord(zip.bytes);
  if (compressor !== 2 && compressor !== 3) throw new CloudFileError('unsupported', `LASzip compressor ${compressor}.`);
  const chunks = await chunksOf(file, pointsAt, points, chunkSize);
  const copc = records.some(({ user, id }) => user === 'copc' && id === 1);
  return withShift(file, { ...facts, kind: copc ? 'copc' : 'laz', pieces: chunks.length, how: { ...how, chunks, layered: compressor === 3, repaired: version >= 4 } });
}

export async function readLas(file: ByteFile, part: LasPart, piece: number): Promise<PointColumns> {
  const { columns, colors } = await rawPiece(file, part, piece);
  if (colors !== null) for (let i = 0; i < colors.length; i++) columns.colors![i] = Math.min(colors[i] >> part.how.shift, 255);
  return columns;
}

interface RawPiece {
  readonly columns: PointColumns;
  /** As the file has them, in 16 bits. */
  readonly colors: Uint16Array | null;
}

const rawPiece = (file: ByteFile, part: LasPart, piece: number): Promise<RawPiece> =>
  part.how.chunks === null ? unpacked(file, part, piece) : unzipped(file, part, part.how.chunks[piece]);

async function unpacked(file: ByteFile, { how, has }: LasPart, piece: number): Promise<RawPiece> {
  const { length: least, colors: colorsAt } = FORMATS[how.format];
  const length = least + how.extra;
  const newer = how.format >= 6;
  const count = Math.min(PIECE, how.count - piece * PIECE);
  const bytes = await bytesOf(file, how.pointsAt + piece * PIECE * length, count * length);
  const view = viewOf(bytes);
  const columns = columnsFor(count, has);
  const colors = colorsAt === null ? null : new Uint16Array(3 * count);
  for (let i = 0, at = 0; i < count; i++, at += length) {
    columns.x[i] = view.getInt32(at, true);
    columns.y[i] = view.getInt32(at + 4, true);
    columns.z[i] = view.getInt32(at + 8, true);
    columns.brightness![i] = view.getUint16(at + 12, true);
    columns.kind![i] = newer ? bytes[at + 16] : bytes[at + 15] & 31;
    if (colors !== null) for (let c = 0; c < 3; c++) colors[3 * i + c] = view.getUint16(at + colorsAt! + 2 * c, true);
  }
  return { columns, colors };
}

async function unzipped(file: ByteFile, { how, has }: LasPart, chunk: Chunk): Promise<RawPiece> {
  const bytes = await bytesOf(file, chunk.at, chunk.length);
  const columns = columnsFor(chunk.count, has);
  const colors = has.colors ? new Uint16Array(3 * chunk.count) : null;
  const { time, infrared } = FORMATS[how.format];
  const layout = { time, colors: has.colors, infrared: infrared === true, extra: how.extra, repaired: how.repaired };
  let good: boolean;
  try {
    good = how.layered ? readChunk14(bytes, chunk.count, layout, columns, colors) : readChunk10(bytes, chunk.count, layout, columns, colors);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    good = false;
  }
  if (!good) throw new CloudFileError('damaged', `The chunk at byte ${chunk.at} is damaged.`);
  return { columns, colors };
}

/**
 * Colours have 16 bits in a LAS file, but many programs write 0 to 255 in them. Which it is shows in the first, the middle and the last piece:
 * dark in all three is what a file of 8 bits looks like.
 */
async function withShift(file: ByteFile, part: LasPart): Promise<LasPart> {
  if (part.has.colors)
    for (const piece of new Set([0, part.pieces >> 1, part.pieces - 1])) {
      const { colors } = await rawPiece(file, part, piece);
      if (colors!.some((value) => value > 255)) return { ...part, how: { ...part.how, shift: 8 } };
    }
  return part;
}

interface HeaderRecord {
  readonly user: string;
  readonly id: number;
  readonly bytes: Uint8Array;
}

const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replace(/\0[\s\S]*$/u, '');

async function recordsOf(file: ByteFile, from: number, to: number, count: number): Promise<HeaderRecord[]> {
  const bytes = await bytesOf(file, from, to - from);
  const view = viewOf(bytes);
  const records: HeaderRecord[] = [];
  for (let i = 0, at = 0; i < count && at + 54 <= bytes.length; i++) {
    const length = view.getUint16(at + 20, true);
    records.push({ user: textOf(bytes.subarray(at + 2, at + 18)), id: view.getUint16(at + 18, true), bytes: bytes.subarray(at + 54, at + 54 + length) });
    at += 54 + length;
  }
  return records;
}

/** Only the short ones: a coordinate system can be among them, and so can gigabytes of waveforms. */
const LONGEST = 1 << 20;

async function laterRecordsOf(file: ByteFile, from: number, count: number): Promise<HeaderRecord[]> {
  const records: HeaderRecord[] = [];
  for (let i = 0, at = from; i < count && at > 0 && at + 60 <= file.size; i++) {
    const head = await bytesOf(file, at, 60);
    const length = Number(viewOf(head).getBigUint64(20, true));
    if (length <= LONGEST && at + 60 + length <= file.size)
      records.push({ user: textOf(head.subarray(2, 18)), id: viewOf(head).getUint16(18, true), bytes: await bytesOf(file, at + 60, length) });
    at += 60 + length;
  }
  return records;
}

/** 32767 is "defined by the user": then the numbers say nothing. */
const known = (value: number | undefined): number | null => (value === undefined || value === 0 || value >= 32767 ? null : value);

/** The units of length by their EPSG codes: the metre, the foot and the foot of American surveyors. */
const UNITS: ReadonlyMap<number, number> = new Map([
  [9001, 1],
  [9002, 0.3048],
  [9003, 1200 / 3937],
]);

function crsOf(records: readonly HeaderRecord[]): CloudCrs | null {
  const of = (id: number, ...users: readonly string[]): Uint8Array | undefined => records.find((record) => record.id === id && users.includes(record.user))?.bytes;
  // libLAS wrote the text under its own name, before LAS 1.4 gave it a place.
  const wkt = of(2112, 'LASF_Projection', 'liblas');
  const keys = of(34735, 'LASF_Projection');
  const values = new Map<number, number>();
  if (keys !== undefined && keys.length >= 8) {
    const view = viewOf(keys);
    for (let i = 0, at = 8; i < view.getUint16(6, true) && at + 8 <= keys.length; i++, at += 8) if (view.getUint16(at + 2, true) === 0) values.set(view.getUint16(at, true), view.getUint16(at + 6, true));
  }
  const crs: CloudCrs = { epsg: known(values.get(3072)) ?? known(values.get(2048)), verticalEpsg: known(values.get(4096)), wkt: wkt === undefined ? null : textOf(wkt).trim() || null, unit: UNITS.get(values.get(3076) ?? 0) ?? null };
  return Object.values(crs).every((said) => said === null) ? null : crs;
}
