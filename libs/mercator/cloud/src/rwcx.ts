import { scanPlacer, type ScanStation } from '@mintplayer/mercator-formats';
import { bytesOf, CloudFileError, columnsFor, FARTHEST, viewOf, type ByteFile, type CloudCrs, type CloudPart, type PointColumns, type Triple } from './file';

// A scan of a Trimble SX10, `.rwcx` (docs/mercator_trimble_files.md §5, docs/mercator_field_scans_PRD.md F10, F11): a head of 64 kB with four
// blocks, then the points in slabs. A point is three f32 in millimetres from the instrument's axis, x east, y north and z up, and how bright
// the reflection was, 0 to 255. Nothing is packed, so nothing is decoded. The reader gives the scan where the instrument saw it, in metres
// from its axis, as a lone file opens: where the station stood is in the job, and placing the points from it is the survey's (D21, M3).

const START = [0x52, 0x57, 0x5a, 0xf4, 0x51, 0xfb, 0xa7, 0x27];
/** Where the head ends and the first slab begins. */
const HEAD = 65_536;
/** The ids of the four blocks, byte for byte: the scan's program and time, the number of points and the box, the slabs, the cells. */
const BLOCKS = ['79740b8dbfca73ba', 'bdbe9e6216e3d79d', '3f6b8c00fd02c297', '5fd3499cd616508e'];
const POINT = 20;
/** Points in a piece, at most: a slab of a large scan holds millions. */
const PIECE = 65_536;
/** A tenth of a millimetre, as the fingerprint has it (D23): finer than an f32 in millimetres is, a few hundred metres away. */
const FINEST = 1e-4;

export const isRwcx = (start: Uint8Array): boolean => start.length >= START.length && START.every((byte, i) => start[i] === byte);

export interface RwcxHow {
  /** Where each piece begins in the file, and how many points it has. */
  readonly runs: readonly (readonly [at: number, count: number])[];
  /** The station that places its points (`placeScan`); null for the scan as the instrument saw it. */
  readonly station: ScanStation | null;
  /**
   * The file on the cloud's disk with the colours from its photographs (`coloredScan`, docs/mercator_field_scans_PRD.md D31): red, green and blue for
   * each point, in the order of the scan's file. Null for a scan without them.
   */
  readonly colors: string | null;
}

export type RwcxPart = CloudPart<RwcxHow>;

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export async function openRwcx(file: ByteFile): Promise<RwcxPart> {
  const head = await bytesOf(file, 0, Math.min(HEAD, file.size));
  if (head.length < HEAD) throw new CloudFileError('damaged', 'The scan ends in its head.');
  const view = viewOf(head);
  if (view.getUint32(8, true) !== 300 || view.getUint32(12, true) !== 40) throw new CloudFileError('unsupported', 'The scan is of a version that is not known.');
  // Each block: its id, 100, and the length of what follows, which has to end within the head.
  const blocks = BLOCKS.map((id, i) => {
    const at = Number(view.getBigUint64(16 + 8 * i, true));
    const fits = at >= 56 && at + 16 <= HEAD && hex(head.subarray(at, at + 8)) === id && view.getUint32(at + 8, true) === 100;
    const length = fits ? view.getUint32(at + 12, true) : -1;
    if (!fits || at + 16 + length > HEAD) throw new CloudFileError('damaged', `The block ${i} of the scan's head is not where it should be.`);
    return { at: at + 16, length };
  });

  const count = view.getUint32(blocks[1].at, true);
  const box = [0, 1, 2, 3, 4, 5].map((i) => view.getFloat64(blocks[1].at + 8 + 8 * i, true) / 1000);
  const slabs = view.getUint32(blocks[2].at, true);
  const cells = view.getUint32(blocks[3].at, true);
  const listed = (block: { at: number; length: number }, each: number, number: number) => view.getUint32(block.at + 4, true) === number && block.length === 8 + each * number + 8;
  if (!listed(blocks[2], 24, slabs) || !listed(blocks[3], 64, cells) || slabs === 0) throw new CloudFileError('damaged', 'The scan\'s slabs or cells are not as its head says.');
  if (count === 0) throw new CloudFileError('empty', 'The scan has no points.');
  if (!box.every(Number.isFinite) || [0, 1, 2].some((axis) => box[axis] > box[axis + 3])) throw new CloudFileError('damaged', 'The scan\'s box is no box.');

  // How many points each slab has: every cell has `cap` there until its last slab, which has its own number (the files document's rule).
  const slab = (k: number, field: number): number => Number(view.getBigUint64(blocks[2].at + 8 + 24 * k + 8 * field, true));
  const inSlab = new Array<number>(slabs).fill(0);
  for (let c = 0; c < cells; c++) {
    const at = blocks[3].at + 8 + 64 * c;
    const [last, inLast] = [view.getUint32(at + 4, true), view.getUint32(at + 8, true)];
    if (last >= slabs || inLast > slab(last, 2)) throw new CloudFileError('damaged', 'A cell of the scan has points in a slab that is not there.');
    for (let k = 0; k < last; k++) inSlab[k] += slab(k, 2);
    inSlab[last] += inLast;
  }
  if (inSlab.reduce((sum, n) => sum + n, 0) !== count) throw new CloudFileError('damaged', 'The scan\'s slabs do not have as many points as its head says.');

  const runs: (readonly [number, number])[] = [];
  for (let k = 0; k < slabs; k++) {
    const [at, length] = [slab(k, 0), slab(k, 1)];
    if (at < HEAD || length < inSlab[k] * POINT || at + inSlab[k] * POINT > file.size) throw new CloudFileError('damaged', `The slab ${k} of the scan is not in the file.`);
    for (let first = 0; first < inSlab[k]; first += PIECE) runs.push([at + first * POINT, Math.min(PIECE, inSlab[k] - first)]);
  }

  // Whole numbers of 32 bits from the instrument's axis: the scan has to fit in them.
  const extent = Math.max(...box.map(Math.abs));
  const scale = Math.max(FINEST, 10 ** Math.ceil(Math.log10(Math.max(extent, 1) / (FARTHEST - 1))));
  const whole = (from: number, round: (value: number) => number): Triple => [0, 1, 2].map((axis) => round(box[from + axis] / scale)) as unknown as Triple;
  return {
    kind: 'rwcx',
    name: null,
    points: count,
    scale: [scale, scale, scale],
    offset: [0, 0, 0],
    box: { min: whole(0, Math.floor), max: whole(3, Math.ceil) },
    has: { brightness: true, kind: false, colors: false },
    crs: null,
    pieces: runs.length,
    how: { runs, station: null, colors: null },
  };
}

/** Belgian Lambert 72, and heights above Ostend: the system of a job on Lambert 72 (D22). */
const LAMBERT_72: CloudCrs = { epsg: 31370, verticalEpsg: 5710, wkt: null, unit: null };
/**
 * What the box of a placed scan is widened by, besides a millimetre: the projection's scale and sea level change a distance by less than a
 * ten-thousandth in Belgium.
 */
const WIDER = 2e-4;

/**
 * The scan placed from its station (docs/mercator_field_scans_PRD.md D21, D22): each point where a reading to it would put it, in the job's
 * coordinates. The part is opened as the instrument saw it (`openCloudFile`); this one reads the same file.
 */
export function placeScan(part: CloudPart, station: ScanStation): CloudPart {
  if (part.kind !== 'rwcx') throw new Error(`Only a scan of an SX10 is placed from a station, not a part of the kind ${part.kind}.`);
  const scan = part as RwcxPart;
  const place = scanPlacer(station);
  const [scale] = scan.scale;
  const { min, max } = scan.box!;
  const offset = [station.place.x, station.place.y, station.place.z].map(Math.round) as unknown as Triple;
  // The corners of the box as the instrument saw it, placed. The bend of the earth only raises a point, so the lowest is the lowest
  // corner straight above the instrument.
  const corners = Array.from({ length: 8 }, (_, i) => place(((i & 1 ? max : min)[0]) * scale, ((i & 2 ? max : min)[1]) * scale, ((i & 4 ? max : min)[2]) * scale));
  const reach = Math.max(...corners.map((_, i) => Math.hypot(((i & 1 ? max : min)[0]) * scale, ((i & 2 ? max : min)[1]) * scale)));
  const widen = 0.001 + WIDER * reach;
  const low = [Math.min(...corners.map(({ x }) => x)), Math.min(...corners.map(({ y }) => y)), station.place.z + station.instrumentHeight + min[2] * scale];
  const high = [Math.max(...corners.map(({ x }) => x)), Math.max(...corners.map(({ y }) => y)), Math.max(...corners.map(({ z }) => z!))];
  const whole = (corner: readonly number[], by: number, round: (value: number) => number): Triple =>
    corner.map((value, axis) => round((value + by - offset[axis]) / scale)) as unknown as Triple;
  return {
    ...scan,
    offset,
    box: { min: whole(low, -widen, Math.floor), max: whole(high, widen, Math.ceil) },
    crs: station.lambert ? LAMBERT_72 : null,
    how: { ...scan.how, station },
  } satisfies RwcxPart;
}

/** The scan with the colours that `colorScan` gave it, kept in the file `name` on the cloud's disk. */
export function coloredScan(part: CloudPart, name: string): RwcxPart {
  if (part.kind !== 'rwcx') throw new Error(`Only a scan of an SX10 is coloured from its photographs, not a part of the kind ${part.kind}.`);
  const scan = part as RwcxPart;
  return { ...scan, has: { ...scan.has, colors: true }, how: { ...scan.how, colors: name } };
}

/** `open` gives a file on the cloud's disk: a coloured scan's colours are there. */
export async function readRwcx(file: ByteFile, part: RwcxPart, piece: number, open?: (name: string) => Promise<ByteFile>): Promise<PointColumns> {
  const { runs, colors: colorsFile } = part.how;
  const [at, count] = runs[piece];
  const view = viewOf(await bytesOf(file, at, count * POINT));
  const out = columnsFor(count, part.has);
  let colors: Uint8Array | null = null;
  if (colorsFile !== null) {
    if (open === undefined) throw new Error('A coloured scan is read with the disk its colours are on.');
    // The colours are in the order of the file: this piece's begin after the points of the pieces before it.
    let first = 0;
    for (let k = 0; k < piece; k++) first += runs[k][1];
    colors = await bytesOf(await open(colorsFile), 3 * first, 3 * count);
  }
  const [scale] = part.scale;
  const [ox, oy, oz] = part.offset;
  const place = part.how.station === null ? null : scanPlacer(part.how.station);
  // Millimetres to whole numbers of the part's scale, for a scan where the instrument saw it.
  const step = 1 / (1000 * scale);
  let kept = 0;
  for (let i = 0, p = 0; i < count; i++, p += POINT) {
    let x: number, y: number, z: number;
    if (place === null) {
      x = Math.round(view.getFloat32(p, true) * step);
      y = Math.round(view.getFloat32(p + 4, true) * step);
      z = Math.round(view.getFloat32(p + 8, true) * step);
    } else {
      const placed = place(view.getFloat32(p, true) / 1000, view.getFloat32(p + 4, true) / 1000, view.getFloat32(p + 8, true) / 1000);
      x = Math.round((placed.x - ox) / scale);
      y = Math.round((placed.y - oy) / scale);
      z = Math.round((placed.z! - oz) / scale);
    }
    // Written this way round, it is also true of what is no number.
    if (!(Math.abs(x) < FARTHEST && Math.abs(y) < FARTHEST && Math.abs(z) < FARTHEST)) {
      out.lost++;
      continue;
    }
    out.x[kept] = x;
    out.y[kept] = y;
    out.z[kept] = z;
    // 0 to 255, as all of 16 bits, as the other readers give it.
    out.brightness![kept] = Math.min(view.getUint32(p + 16, true), 255) * 257;
    if (colors !== null) out.colors!.set(colors.subarray(3 * i, 3 * i + 3), 3 * kept);
    kept++;
  }
  out.count = kept;
  return out;
}
