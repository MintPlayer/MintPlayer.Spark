import { bytesOf, CloudFileError, columnsFor, FARTHEST, viewOf, type ByteFile, type CloudPart, type PointColumns, type Triple } from './file';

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
    how: { runs },
  };
}

export async function readRwcx(file: ByteFile, part: RwcxPart, piece: number): Promise<PointColumns> {
  const [at, count] = part.how.runs[piece];
  const view = viewOf(await bytesOf(file, at, count * POINT));
  const out = columnsFor(count, part.has);
  // Millimetres to whole numbers of the part's scale.
  const step = 1 / (1000 * part.scale[0]);
  let kept = 0;
  for (let i = 0, p = 0; i < count; i++, p += POINT) {
    const x = Math.round(view.getFloat32(p, true) * step);
    const y = Math.round(view.getFloat32(p + 4, true) * step);
    const z = Math.round(view.getFloat32(p + 8, true) * step);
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
    kept++;
  }
  out.count = kept;
  return out;
}
