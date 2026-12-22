import { bytesOf, CloudFileError, columnsFor, FARTHEST, toByte, usualLimits, viewOf, type ByteFile, type CloudCrs, type CloudPart, type PointColumns, type Triple } from '../file';
import { fieldOf, limitsOf, readValues, type Field } from './fields';
import { pagedFile, type PagedFile } from './pages';
import { childOf, numberIn, readXml, type XmlElement } from './xml';

// E57 (ASTM E2807), as scanners of any make export it: a text (XML) says which scans there are, and the points of each are in packets, with a
// stream for each kind of value. Its unit is the metre.

const SIGNATURE = 'ASTM-E57';
/** Points in a piece. */
const PIECE = 65_536;
/** Points that are looked at in three places when a file doesn't say how bright its brightest is. */
const SAMPLE = 10_000;
/** 0.1 mm, unless the scan is too large for that. */
const FINEST = 1e-4;

export const isE57 = (start: Uint8Array): boolean => start.length >= 8 && new TextDecoder().decode(start.subarray(0, 8)) === SIGNATURE;

const PLACES = ['cartesianX', 'cartesianY', 'cartesianZ'] as const;
const DIRECTIONS = ['sphericalRange', 'sphericalAzimuth', 'sphericalElevation'] as const;
const COLORS = ['colorRed', 'colorGreen', 'colorBlue'] as const;

/** The values of one kind: what they are, and where in the file. */
interface Stream {
  readonly field: Field;
  /** For each packet: how many bytes of the stream come before it, and where in the file its own begin. The first list has one more. */
  readonly before: Float64Array;
  readonly at: Float64Array;
  /** The darkest and the brightest of a brightness or a colour. */
  readonly limits: readonly [number, number];
}

export interface E57How {
  readonly pageSize: number;
  readonly count: number;
  /** x, y and z, or how far, in which direction and how high. */
  readonly place: readonly Stream[];
  readonly spherical: boolean;
  /** 0 when the point has a place. */
  readonly invalid: Stream | null;
  readonly brightness: Stream | null;
  readonly colors: readonly Stream[] | null;
  /** From the scanner's own system to the file's: three rows of a rotation and a shift. Null when it is the same. */
  readonly pose: readonly number[] | null;
}

export type E57Part = CloudPart<E57How>;

/** The scans in the file that have points. */
export async function openE57(file: ByteFile): Promise<E57Part[]> {
  const head = await bytesOf(file, 0, 48);
  if (!isE57(head)) throw new CloudFileError('kind', 'Not an E57 file.');
  const view = viewOf(head);
  const long = (at: number): number => Number(view.getBigUint64(at, true));
  const pageSize = long(40);
  if (view.getUint32(8, true) !== 1) throw new CloudFileError('unsupported', `E57 version ${view.getUint32(8, true)}.`);
  if (pageSize < 64 || pageSize > 1 << 24) throw new CloudFileError('damaged', 'The pages have no sensible size.');
  const paged = pagedFile(file, pageSize);
  const root = readXml(new TextDecoder().decode(await bytesOf(paged, paged.logical(long(24)), long(32))));
  if (root === null) throw new CloudFileError('damaged', 'The description of the scans cannot be read.');
  const metadata = childOf(root, 'coordinateMetadata')?.text.trim() ?? '';
  const crs: CloudCrs | null = metadata === '' ? null : { epsg: null, verticalEpsg: null, wkt: metadata, unit: null };

  const parts: E57Part[] = [];
  for (const scan of childOf(root, 'data3D')?.children ?? []) {
    const part = await openScan(paged, pageSize, scan, crs);
    if (part !== null) parts.push(part);
  }
  if (parts.length === 0) throw new CloudFileError('empty', 'The file has no points.');
  return parts;
}

async function openScan(paged: PagedFile, pageSize: number, scan: XmlElement, crs: CloudCrs | null): Promise<E57Part | null> {
  const points = childOf(scan, 'points');
  const count = Number(points?.attributes.get('recordCount') ?? 0);
  if (points === undefined || !(count > 0)) return null;
  if (!Number.isSafeInteger(count)) throw new CloudFileError('damaged', 'The number of points of a scan is no number.');
  const elements = leavesOf(childOf(points, 'prototype'));
  const place = (names: readonly string[]): boolean => names.every((name) => elements.some((element) => element.name === name));
  const spherical = !place(PLACES);
  if (spherical && !place(DIRECTIONS)) throw new CloudFileError('unsupported', 'The points of a scan have no place.');

  const packets = await packetsOf(paged, paged.logical(Number(points.attributes.get('fileOffset') ?? NaN)), elements.length);
  const stream = (name: string): Stream | null => {
    const which = elements.findIndex((element) => element.name === name);
    const field = which < 0 ? null : fieldOf(elements[which]);
    if (field === null) return null;
    const { before, at } = packets[which];
    if (before[before.length - 1] * 8 < count * field.bits) throw new CloudFileError('damaged', `${name} has fewer values than the scan has points.`);
    return { field, before, at, limits: [0, 1] };
  };
  /** With the limits that the scan has for it, or else those of its first, middle and last piece. */
  const shade = async (name: string, limits: string): Promise<Stream | null> => {
    const found = stream(name);
    if (found === null) return null;
    const element = childOf(scan, limits);
    const said = limitsOf(found.field, childOf(element, `${name}Minimum`), childOf(element, `${name}Maximum`));
    if (said !== null) return { ...found, limits: said };
    const seen: number[] = [];
    for (const first of new Set([0, Math.max((count - SAMPLE) >> 1, 0), Math.max(count - SAMPLE, 0)])) seen.push(...(await valuesOf(paged, [found], first, Math.min(SAMPLE, count - first)))[0]!);
    // All the same says nothing about how bright anything is.
    return seen.every((value) => value === seen[0]) ? null : { ...found, limits: usualLimits(seen) };
  };
  const needed = (name: string): Stream => {
    const found = stream(name);
    if (found === null) throw new CloudFileError('damaged', `${name} is no number.`);
    return found;
  };

  const [brightness, ...colors] = await Promise.all([shade('intensity', 'intensityLimits'), ...COLORS.map((name) => shade(name, 'colorLimits'))]);
  const how: E57How = {
    pageSize,
    count,
    place: (spherical ? DIRECTIONS : PLACES).map(needed),
    spherical,
    invalid: stream(spherical ? 'sphericalInvalidState' : 'cartesianInvalidState'),
    brightness,
    colors: colors.every((color) => color !== null) ? colors : null,
    pose: poseOf(childOf(scan, 'pose')),
  };
  const box = boxOf(childOf(scan, 'cartesianBounds'), how.pose);
  // Whole numbers of 32 bits: the scan has to fit in them.
  const extent = box === null ? 0 : Math.max(...box.max.map((high, i) => high - box.min[i]));
  const scale = Math.max(FINEST, 10 ** Math.ceil(Math.log10(Math.max(extent, 1) / FARTHEST)));
  const middle = box === null ? [3, 7, 11].map((i) => how.pose?.[i] ?? 0) : box.min.map((low, i) => (low + box.max[i]) / 2);
  const offset = middle.map(Math.round) as unknown as Triple;
  const whole = (corner: Triple, round: (value: number) => number): Triple => corner.map((value, i) => round((value - offset[i]) / scale)) as unknown as Triple;
  return {
    kind: 'e57',
    name: childOf(scan, 'name')?.text.trim() || null,
    points: count,
    scale: [scale, scale, scale],
    offset,
    box: box === null ? null : { min: whole(box.min, Math.floor), max: whole(box.max, Math.ceil) },
    has: { brightness: how.brightness !== null, kind: false, colors: how.colors !== null },
    crs,
    pieces: Math.ceil(count / PIECE),
    how,
  };
}

/** The values stand in the file in the order of the innermost elements. */
const leavesOf = (element: XmlElement | undefined): XmlElement[] =>
  (element?.children ?? []).flatMap((child) => (child.attributes.get('type') === 'Structure' ? leavesOf(child) : [child]));

/** Goes from packet to packet, and notes for each stream where its bytes are. */
async function packetsOf(file: PagedFile, section: number, streams: number): Promise<{ before: Float64Array; at: Float64Array }[]> {
  const head = viewOf(await bytesOf(file, section, 32));
  if (head.getUint8(0) !== 1) throw new CloudFileError('damaged', 'The points of a scan are not where the file says.');
  const end = section + Number(head.getBigUint64(8, true));
  const found = Array.from({ length: streams }, () => ({ before: [0], at: [] as number[] }));
  for (let at = file.logical(Number(head.getBigUint64(16, true))); at + 4 <= end; ) {
    const packet = viewOf(await bytesOf(file, at, Math.min(6 + 2 * streams, end - at)));
    const kind = packet.getUint8(0);
    if (kind > 2) throw new CloudFileError('damaged', `The packet at ${at} is of no known kind.`);
    if (kind === 1) {
      if (packet.byteLength < 6 + 2 * streams || packet.getUint16(4, true) !== streams) throw new CloudFileError('damaged', `The packet at ${at} has another number of values.`);
      let next = at + 6 + 2 * streams;
      for (let i = 0; i < streams; i++) {
        const length = packet.getUint16(6 + 2 * i, true);
        found[i].at.push(next);
        found[i].before.push(found[i].before[found[i].before.length - 1] + length);
        next += length;
      }
    }
    at += packet.getUint16(2, true) + 1;
  }
  return found.map(({ before, at }) => ({ before: Float64Array.from(before), at: Float64Array.from(at) }));
}

function poseOf(pose: XmlElement | undefined): number[] | null {
  if (pose === undefined) return null;
  const [rotation, translation] = [childOf(pose, 'rotation'), childOf(pose, 'translation')];
  const [w, x, y, z] = ['w', 'x', 'y', 'z'].map((name) => (rotation === undefined ? Number(name === 'w') : (numberIn(childOf(rotation, name)) ?? 0)));
  const shift = ['x', 'y', 'z'].map((name) => numberIn(childOf(translation, name)) ?? 0);
  const length = w * w + x * x + y * y + z * z;
  if (length === 0) throw new CloudFileError('damaged', 'A scan is turned by nothing.');
  const s = 2 / length;
  // prettier-ignore
  return [
    1 - s * (y * y + z * z), s * (x * y - w * z), s * (x * z + w * y), shift[0],
    s * (x * y + w * z), 1 - s * (x * x + z * z), s * (y * z - w * x), shift[1],
    s * (x * z - w * y), s * (y * z + w * x), 1 - s * (x * x + y * y), shift[2],
  ];
}

/** The box round the scan's box, after its pose. */
function boxOf(bounds: XmlElement | undefined, pose: readonly number[] | null): { min: Triple; max: Triple } | null {
  const sides = ['x', 'y', 'z'].map((axis) => [numberIn(childOf(bounds, `${axis}Minimum`)), numberIn(childOf(bounds, `${axis}Maximum`))]);
  if (!sides.every(([low, high]) => low !== null && high !== null && low <= high && high - low < 1e9)) return null;
  const corners = Array.from({ length: 8 }, (_, i) => placed(pose, sides[0][i & 1]!, sides[1][(i >> 1) & 1]!, sides[2][i >> 2]!));
  const edge = (pick: (...values: number[]) => number): Triple => [0, 1, 2].map((a) => pick(...corners.map((corner) => corner[a]))) as unknown as Triple;
  return { min: edge(Math.min), max: edge(Math.max) };
}

const placed = (pose: readonly number[] | null, x: number, y: number, z: number): Triple =>
  pose === null ? [x, y, z] : [pose[0] * x + pose[1] * y + pose[2] * z + pose[3], pose[4] * x + pose[5] * y + pose[6] * z + pose[7], pose[8] * x + pose[9] * y + pose[10] * z + pose[11]];

export async function readE57(file: ByteFile, part: E57Part, piece: number): Promise<PointColumns> {
  const { how, scale, offset, has } = part;
  const paged = pagedFile(file, how.pageSize);
  const first = piece * PIECE;
  const count = Math.min(PIECE, how.count - first);
  const values = await valuesOf(paged, [...how.place, how.invalid, how.brightness, ...(how.colors ?? [])], first, count);
  const [a, b, c] = values as Float64Array[];
  const [, , , invalid, brightness] = values;
  const colors = values.slice(5) as Float64Array[];
  const out = columnsFor(count, has);
  const [ox, oy, oz] = offset;
  const [dark, bright] = how.brightness?.limits ?? [0, 1];
  const shades = (how.colors ?? []).map(({ limits }) => limits);
  let kept = 0;
  for (let i = 0; i < count; i++) {
    if (invalid !== null && invalid[i] !== 0) continue;
    let [x, y, z] = [a[i], b[i], c[i]];
    // The scanner's own place: what is written where nothing came back.
    if (x === 0 && (how.spherical || (y === 0 && z === 0))) continue;
    if (how.spherical) {
      const flat = a[i] * Math.cos(c[i]);
      z = a[i] * Math.sin(c[i]);
      x = flat * Math.cos(b[i]);
      y = flat * Math.sin(b[i]);
    }
    if (how.pose !== null) [x, y, z] = placed(how.pose, x, y, z);
    x = Math.round((x - ox) / scale[0]);
    y = Math.round((y - oy) / scale[1]);
    z = Math.round((z - oz) / scale[2]);
    // Written this way round, it is also true of what is no number.
    if (!(Math.abs(x) < FARTHEST && Math.abs(y) < FARTHEST && Math.abs(z) < FARTHEST)) {
      out.lost++;
      continue;
    }
    out.x[kept] = x;
    out.y[kept] = y;
    out.z[kept] = z;
    if (brightness !== null) out.brightness![kept] = Math.min(Math.max(Math.round(((brightness[i] - dark) / (bright - dark)) * 65535), 0), 65535);
    for (let k = 0; k < colors.length; k++) out.colors![3 * kept + k] = toByte(colors[k][i], shades[k][0], shades[k][1]);
    kept++;
  }
  out.count = kept;
  return out;
}

/** The values of a stretch of points: one read for all of them, because their streams stand beside each other. */
async function valuesOf(file: PagedFile, streams: readonly (Stream | null)[], first: number, count: number): Promise<(Float64Array | null)[]> {
  const wanted = streams.map((stream) => {
    if (stream === null) return null;
    const { before, at, field } = stream;
    const from = Math.floor((first * field.bits) / 8);
    const to = Math.ceil(((first + count) * field.bits) / 8);
    const pieces: { at: number; length: number; to: number }[] = [];
    for (let packet = packetWith(before, from), next = from; next < to; packet++) {
      const length = Math.min(before[packet + 1], to) - next;
      if (length > 0) pieces.push({ at: at[packet] + next - before[packet], length, to: next - from });
      next += length;
    }
    return { field, skip: first * field.bits - 8 * from, length: to - from, pieces };
  });
  const all = wanted.flatMap((one) => one?.pieces ?? []);
  const start = all.reduce((least, piece) => Math.min(least, piece.at), Infinity);
  const end = all.reduce((most, piece) => Math.max(most, piece.at + piece.length), 0);
  const bytes = all.length === 0 ? new Uint8Array(0) : await bytesOf(file, start, end - start);
  return wanted.map((one) => {
    if (one === null) return null;
    const own = new Uint8Array(one.length);
    for (const piece of one.pieces) own.set(bytes.subarray(piece.at - start, piece.at - start + piece.length), piece.to);
    return readValues(one.field, own, one.skip, count);
  });
}

function packetWith(before: Float64Array, byte: number): number {
  let [low, high] = [0, before.length - 1];
  while (high > low + 1) {
    const middle = (low + high) >> 1;
    if (before[middle] > byte) high = middle;
    else low = middle;
  }
  return low;
}
