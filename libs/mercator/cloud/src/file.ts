// What a point cloud's file is read through, and what comes out of it (docs/mercator_point_clouds_PRD.md D3, D4). A file is read in pieces,
// so its size doesn't matter, and by several workers, each with pieces of its own.

/** A file that is read piece by piece. */
export interface ByteFile {
  readonly size: number;
  read(at: number, length: number): Promise<Uint8Array>;
}

export const blobFile = (blob: Blob): ByteFile => ({
  size: blob.size,
  read: async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer()),
});

/**
 * Why a cloud can't be opened: a file is none of the kinds, is cut off or damaged, has something that isn't supported, has no points, or can't be read any
 * more because it was moved or changed after it was chosen; or there is no room for the tiles.
 */
export type CloudProblem = 'kind' | 'damaged' | 'unsupported' | 'empty' | 'gone' | 'full';

export class CloudFileError extends Error {
  constructor(
    readonly problem: CloudProblem,
    message: string,
  ) {
    super(message);
    this.name = 'CloudFileError';
  }
}

/** An error as it goes from one worker to another. */
export interface CloudTrouble {
  /** Null for something that wasn't expected. */
  readonly problem: CloudProblem | null;
  readonly message: string;
}

/** What the browser says of a file that it can't read any more, and of a disk that is full. */
const BROWSER_SAYS: Readonly<Record<string, CloudProblem>> = { NotFoundError: 'gone', NotReadableError: 'gone', QuotaExceededError: 'full' };

export function cloudTrouble(error: unknown): CloudTrouble {
  if (error instanceof CloudFileError) return { problem: error.problem, message: error.message };
  return error instanceof Error ? { problem: BROWSER_SAYS[error.name] ?? null, message: error.message } : { problem: null, message: String(error) };
}

/** The bytes, all of them: a file that ends before them is cut off. */
export async function bytesOf(file: ByteFile, at: number, length: number): Promise<Uint8Array> {
  const whole = Number.isSafeInteger(at) && Number.isSafeInteger(length) && at >= 0 && length >= 0 && at + length <= file.size;
  const bytes = whole ? await file.read(at, length) : null;
  if (bytes === null || bytes.length !== length) throw new CloudFileError('damaged', `The file ends before byte ${at + length}.`);
  return bytes;
}

export const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export type Triple = readonly [number, number, number];

/** Points, each kind of value in a list of its own. A place is `whole number × scale + offset` of the file. */
export interface PointColumns {
  count: number;
  /** Points of the file that are not here, because their place is no number or too far from the others for whole numbers of 32 bits. */
  lost: number;
  readonly x: Int32Array;
  readonly y: Int32Array;
  readonly z: Int32Array;
  /** How bright the scanner saw it, as the file has it. */
  readonly brightness: Uint16Array | null;
  /** The class of a LAS file: 2 is ground, 6 a building. */
  readonly kind: Uint8Array | null;
  /** Red, green, blue, 0 to 255. */
  readonly colors: Uint8Array | null;
}

/** Which values a file's points have besides their place. */
export interface PointValues {
  readonly brightness: boolean;
  readonly kind: boolean;
  readonly colors: boolean;
}

/** Whole numbers of 32 bits end here, on both sides of 0. */
export const FARTHEST = 2 ** 31;

/** The usual limits that values fit in, when a file doesn't say them: a part of 1, 8 bits, the -2048 to 2047 of a PTS file, or 16 bits. */
export function usualLimits(values: Iterable<number>): readonly [number, number] {
  let [least, most] = [Infinity, -Infinity];
  for (const value of values) {
    if (value < least) least = value;
    if (value > most) most = value;
  }
  const usual: readonly (readonly [number, number])[] = [
    [0, 1],
    [0, 255],
    [-2048, 2047],
    [0, 65535],
  ];
  return usual.find(([low, high]) => least >= low && most <= high) ?? (most > least ? [least, most] : [0, 1]);
}

/** A value of a colour as one of 256 steps. */
export const toByte = (value: number, least: number, most: number): number => Math.min(Math.max(Math.round(((value - least) / (most - least)) * 255), 0), 255);

export const columnsFor = (count: number, has: PointValues): PointColumns => ({
  count,
  lost: 0,
  x: new Int32Array(count),
  y: new Int32Array(count),
  z: new Int32Array(count),
  brightness: has.brightness ? new Uint16Array(count) : null,
  kind: has.kind ? new Uint8Array(count) : null,
  colors: has.colors ? new Uint8Array(3 * count) : null,
});

/** The coordinate system that a file names: numbers of EPSG, or a text (WKT). */
export interface CloudCrs {
  readonly epsg: number | null;
  readonly verticalEpsg: number | null;
  readonly wkt: string | null;
  /** How many metres its unit is, when the file says so beside the system. */
  readonly unit: number | null;
}

/**
 * What is known of a file before its points are read; an E57 file has one of these for each scan in it. It is plain data, so that a worker is
 * given it and needn't look through the file again.
 */
export interface CloudPart<How = unknown> {
  readonly kind: 'las' | 'laz' | 'copc' | 'e57' | 'rwcx' | 'text';
  /** The scan's own name, in a file that has one. */
  readonly name: string | null;
  /** As the file says, and null when it doesn't. Reading gives fewer when some of them have no place. */
  readonly points: number | null;
  readonly scale: Triple;
  readonly offset: Triple;
  /** The box round the points in whole numbers, as the file says; null when it doesn't. A file can be wrong about it. */
  readonly box: { readonly min: Triple; readonly max: Triple } | null;
  readonly has: PointValues;
  readonly crs: CloudCrs | null;
  /** In how many pieces it is read: in any order, also by several readers at once. */
  readonly pieces: number;
  /** For its own reader: where in the file everything is. */
  readonly how: How;
}
