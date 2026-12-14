import { qualityOf, type MeasuredQuality } from './file-points';
import { readJobFrames, type JobFrame, type JobRefusal } from './job-frames';
import { JobRecords } from './job-records';
import { BELGIAN_LAMBERT_72_ORIGIN, BELGIAN_LAMBERT_72_RECORDS, withOlderHeights } from './job-system';

// The GPS points of a Trimble `.job` (docs/mercator_surveying_PRD.md F9, D34). A job holds measurements, not coordinates: for each
// point the vector from a base station, the base's position, and the height of the antenna. This repeats the instrument's computation
// as far as the receiver goes: the position of the point on the ellipsoid, and its height above it. The grid coordinates and the
// Ostend height are the caller's, from NGI's grids (core). A point that can't be computed is named, and the others are read
// (docs/mercator_survey_upload_PRD.md D10).

/** A point measured with GPS, in ETRS89 (GRS80), as the receiver sees it. */
export interface JobGpsPoint {
  /** The id of its record in the job, which is its id in a JobXML (the file's hexadecimal id, as a number). */
  readonly record: number;
  /** The number the surveyor gave it. */
  readonly number: string;
  readonly code: string;
  /**
   * False when the job says the code was changed or given attributes afterwards (a point with more than two feature records). Those
   * are the code as it was first typed, and in 4 % of the real ones that is not the code the JobXML has.
   */
  readonly codeCertain: boolean;
  /** Whether its record is of a kind no job with a JobXML has: three points of one real job. */
  readonly isUnknownKind: boolean;
  /** Degrees, north. */
  readonly latitude: number;
  /** Degrees, east. */
  readonly longitude: number;
  /** Metres above the ellipsoid, at the ground mark: the antenna's height is taken off. */
  readonly height: number;
  /** The precision in plan and in height, in metres, as the receiver gave it; the solution's kind is not read (null). */
  readonly quality: MeasuredQuality | null;
}

export interface JobGps {
  /** The points that count, in the order they were measured. */
  readonly points: readonly JobGpsPoint[];
  /** The positions of the base stations, typed in: no points of the survey. */
  readonly references: readonly JobGpsPoint[];
  /** The points that can't be computed: no known base, a vector that is no vector, or an antenna measured in a way that isn't known. */
  readonly withoutPosition: readonly { readonly record: number; readonly number: string }[];
  /** How many points were deleted in the field, and are left out. */
  readonly deleted: number;
  /** The system the job names, which is always Belgian Lambert 72: any other is refused. */
  readonly projection: { readonly falseEasting: number; readonly falseNorthing: number };
}

export type JobGpsResult = { readonly job: JobGps; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly job?: undefined };

const refuse = (reason: JobRefusal['reason'], found: string): { readonly refusal: JobRefusal } => ({ refusal: { reason, found } });

// GRS80, the ellipsoid of ETRS89, which the receiver's WGS 84 follows within a tenth of a millimetre.
const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);

/** The GPS points of a `.job`, or why it is not read. */
export function readJobGps(bytes: Uint8Array): JobGpsResult {
  const read = readJobFrames(bytes);
  if (read.refusal !== undefined) return { refusal: read.refusal };
  const system = checkSystem(read.frames);
  if (system !== null) return refuse('system', system);
  return gpsOfRecords(new JobRecords(read.frames));
}

/** The GPS points among the records of a job whose system was checked. The total station's points are passed. */
export function gpsOfRecords(frames: JobRecords): JobGpsResult {
  if (frames.brokenDeletion) return refuse('broken', 'deleted');
  const deletedOwners = frames.deleted;
  const antennaChanges = frames.retargets;
  const featureRecords = new Map<number, number>();
  for (const frame of frames.frames) if (frame.type === 0xd1) featureRecords.set(frame.owner, (featureRecords.get(frame.owner) ?? 0) + 1);
  const frameOf = (seq: number, type: number): JobFrame | undefined => frames.at(seq, type);

  const records = frames.points().slice().sort((a, b) => a.seq - b.seq);
  const bases: { readonly seq: number; readonly name: string }[] = [];
  const points: JobGpsPoint[] = [];
  const references: JobGpsPoint[] = [];
  const withoutPosition: { record: number; number: string }[] = [];
  let deleted = 0;

  for (const record of records) {
    const vector = frameOf(record.seq + 1, 0x08);
    const position = frameOf(record.seq + 1, 0x0f);
    // The total station's, and a point without any measurement, are job-total-station.ts's.
    if (vector === undefined && position === undefined) continue;
    const named = nameAndCode(record.body);
    const name = frames.renames.get(record.seq)?.at(-1) ?? named?.name ?? '';
    const code = named?.code ?? '';
    const gone = deletedOwners.has(record.seq);
    const isUnplaced = (): void => {
      if (!gone) withoutPosition.push({ record: record.seq, number: name });
    };

    if (position !== undefined) {
      // A base station's position, typed in: latitude and longitude in radians, then the height.
      const place = placeOf(position.body, 1);
      if (place === null) {
        isUnplaced();
        continue;
      }
      // A vector names its base as it was called then.
      if (named !== null) bases.push({ seq: record.seq, name: named.name });
      if (!gone) references.push({ record: record.seq, number: name, code, codeCertain: true, isUnknownKind: false, latitude: place[0], longitude: place[1], height: place[2], quality: null });
      continue;
    }
    if (gone) {
      deleted++;
      continue;
    }
    if (vector === undefined || vector.body.length < 33) {
      isUnplaced();
      continue;
    }

    const view = new DataView(vector.body.buffer, vector.body.byteOffset, vector.body.byteLength);
    const reference = frameOf(view.getUint32(25, true), 0x46);
    const baseName = reference === undefined ? null : stringAt(reference.body, 1);
    // The base in force is the last one of that name keyed in before the vector.
    const base = baseName === null ? undefined : bases.filter((b) => b.name === baseName && b.seq < record.seq).at(-1);
    const basePosition = base === undefined ? undefined : frameOf(base.seq + 1, 0x0f);
    const origin = basePosition === undefined ? null : placeOf(basePosition.body, 1);
    const antenna = antennaHeight(frameOf, antennaChanges.get(record.seq) ?? view.getUint32(29, true));
    const delta: Vec3 = [view.getFloat64(1, true), view.getFloat64(9, true), view.getFloat64(17, true)];
    // A vector goes a few tens of kilometres at the most: the job's "not given" is a huge number.
    if (origin === null || antenna === null || !delta.every((value) => Math.abs(value) < 1e6)) {
      isUnplaced();
      continue;
    }
    const [latitude, longitude, height] = geodetic(add(ecef(origin[0], origin[1], origin[2]), delta));
    const precision = frameOf(record.seq + 2, 0x23);
    points.push({
      record: record.seq,
      number: name,
      code,
      codeCertain: named !== null && named.certain && (featureRecords.get(record.seq) ?? 0) <= 2,
      isUnknownKind: named === null || !named.isKnownKind,
      latitude: (latitude * 180) / Math.PI,
      longitude: (longitude * 180) / Math.PI,
      height: height - antenna,
      quality: precision === undefined ? null : precisionOf(precision.body),
    });
  }
  const toDegrees = (point: JobGpsPoint): JobGpsPoint => ({ ...point, latitude: (point.latitude * 180) / Math.PI, longitude: (point.longitude * 180) / Math.PI });
  return { job: { points, references: references.map(toDegrees), withoutPosition, deleted, projection: BELGIAN_LAMBERT_72_ORIGIN } };
}

type Vec3 = readonly [number, number, number];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

function ecef(latitude: number, longitude: number, height: number): Vec3 {
  const s = Math.sin(latitude);
  const c = Math.cos(latitude);
  const n = A / Math.sqrt(1 - E2 * s * s);
  return [(n + height) * c * Math.cos(longitude), (n + height) * c * Math.sin(longitude), (n * (1 - E2) + height) * s];
}

/** Latitude and longitude in radians and the height above GRS80, by iteration: converged far below a micrometre in twelve steps. */
function geodetic([x, y, z]: Vec3): Vec3 {
  const p = Math.hypot(x, y);
  let latitude = Math.atan2(z, p * (1 - E2));
  let height = 0;
  for (let i = 0; i < 12; i++) {
    const n = A / Math.sqrt(1 - E2 * Math.sin(latitude) ** 2);
    height = p / Math.cos(latitude) - n;
    latitude = Math.atan2(z, p * (1 - (E2 * n) / (n + height)));
  }
  return [latitude, Math.atan2(y, x), height];
}

/** Latitude, longitude (radians) and height at an offset of a base position's frame; null when they are not a place. */
function placeOf(body: Uint8Array, offset: number): Vec3 | null {
  if (body.length < offset + 24) return null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const place: Vec3 = [view.getFloat64(offset, true), view.getFloat64(offset + 8, true), view.getFloat64(offset + 16, true)];
  return place.every(Number.isFinite) && Math.abs(place[0]) < Math.PI / 2 && Math.abs(place[1]) <= Math.PI ? place : null;
}

/**
 * The height of the antenna above the ground mark: the one that was measured plus the vertical offset to the point it was measured
 * to. Two ways of measuring occur in real jobs, and each is told by two bytes of the antenna's record and the equipment's: a height
 * to the bottom of the antenna's mount (raw, with an offset), and a height to the phase centre (corrected, with no offset). Another
 * way is not known, so it is refused.
 */
function antennaHeight(frameOf: (seq: number, type: number) => JobFrame | undefined, antennaId: number): number | null {
  const antenna = frameOf(antennaId, 0x2e);
  if (antenna === undefined || antenna.body.length < 15) return null;
  const view = new DataView(antenna.body.buffer, antenna.body.byteOffset, antenna.body.byteLength);
  const equipment = frameOf(view.getUint32(11, true), 0x2d);
  if (equipment === undefined) return null;
  // The equipment's record starts with the names of the antenna and the way it is measured; after the last name, a few bytes tell
  // the way, and the vertical offset follows 21 bytes later.
  const end = equipment.body.indexOf(0, 56);
  if (end < 0 || equipment.body.length < end + 30) return null;
  const way = (a: number, b: number, c: number): boolean => equipment.body[end + 1] === a && equipment.body[end + 2] === b && equipment.body[end + 3] === c;
  const raw = antenna.body[9] === 2 && way(0x00, 0x04, 0x02);
  const corrected = antenna.body[9] === 0 && way(0x00, 0xff, 0x00);
  if (!raw && !corrected) return null;
  const measured = view.getFloat64(1, true);
  const offset = new DataView(equipment.body.buffer, equipment.body.byteOffset, equipment.body.byteLength).getFloat64(end + 22, true);
  return Number.isFinite(measured) && Number.isFinite(offset) ? measured + offset : null;
}

function precisionOf(body: Uint8Array): MeasuredQuality | null {
  if (body.length < 17) return null;
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const horizontal = view.getFloat64(1, true);
  const vertical = view.getFloat64(9, true);
  return qualityOf(null, Number.isFinite(horizontal) ? horizontal : null, Number.isFinite(vertical) ? vertical : null);
}

/** A string of Latin-1 characters ending in a zero byte; null when there is no end. */
function stringAt(body: Uint8Array, from: number): string | null {
  const end = body.indexOf(0, from);
  return end < 0 ? null : latin1(body, from, end);
}

const latin1 = (body: Uint8Array, from: number, to: number): string => {
  let text = '';
  for (let i = from; i < to; i++) text += String.fromCharCode(body[i]);
  return text;
};

// A point's record: a zero, the number of words of its feature code and four more bytes; then each word as a string with its zero and
// five bytes; three bytes; the name as a string with its zero; and a tag of two letters or digits, a byte and a zero, which differs
// with the way the point was measured, then a byte of 0, 3, 4 or 9, a zero and its class. The JobXML joins the words with a space.
// Where the layout is not met, the record is not read.
const isTagLetter = (byte: number): boolean => (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x5a);
const TAG_THIRD: ReadonlySet<number> = new Set([0x00, 0x03, 0x04, 0x09]);
const isTagAt = (body: Uint8Array, i: number): boolean =>
  i + 7 <= body.length && isTagLetter(body[i]) && isTagLetter(body[i + 1]) && body[i + 3] === 0 && TAG_THIRD.has(body[i + 4]) && body[i + 5] === 0 && CLASSES.has(body[i + 6]);

/** How a point was classified in the field (S11): the last byte of the tag. A shot back to a known point is a back sight or a check. */
export type PointClass = 'normal' | 'backSight' | 'check';
/**
 * 2 is the class of three GPS points of one real job, and 9 of seven typed points. No job with a JobXML has them, so what they say is not
 * known: they are read as points of their own, and the import says so of a measured one.
 */
const CLASSES: ReadonlyMap<number, PointClass> = new Map([
  [0x04, 'normal'],
  [0x01, 'backSight'],
  [0x00, 'check'],
  [0x02, 'normal'],
  [0x09, 'normal'],
]);
const KNOWN_CLASSES: ReadonlySet<number> = new Set([0x00, 0x01, 0x04]);
const classAt = (byte: number): Pick<PointNaming, 'klass' | 'isKnownKind'> => ({ klass: CLASSES.get(byte) ?? 'normal', isKnownKind: KNOWN_CLASSES.has(byte) });

export interface PointNaming {
  readonly name: string;
  readonly code: string;
  /** False when the code is only the first word that was typed (a word with attributes, or a tag found by searching). */
  readonly certain: boolean;
  readonly klass: PointClass;
  /** Whether a job with a JobXML has points of its class. */
  readonly isKnownKind: boolean;
}

// A word with attributes has more than five bytes behind it. Then the name is the last string before the tag, wherever that is, and
// only the first word of the code is known: the code is not certain. The tag is searched from the end, where it stands (11 bytes from it
// in 46,747 of 46,790 real records): an attribute's value can look like one, and the word before it was then taken for the name.
export function nameAndCode(body: Uint8Array): PointNaming | null {
  const plain = plainNameAndCode(body);
  if (plain !== null) return { ...plain, certain: true };
  if (body.length < 12 || body[0] !== 0) return null;
  for (let tag = body.length - 7; tag >= 7; tag--) {
    if (body[tag - 1] !== 0 || !isTagAt(body, tag)) continue;
    const strings = latin1(body, 6, tag).split('\0').filter((part) => part.length > 0);
    const name = strings.at(-1);
    return name === undefined ? null : { name, code: strings.length > 1 ? strings[0] : '', certain: false, ...classAt(body[tag + 6]) };
  }
  return null;
}

function plainNameAndCode(body: Uint8Array): Omit<PointNaming, 'certain'> | null {
  if (body.length < 12 || body[0] !== 0) return null;
  let at = 6;
  const words: string[] = [];
  for (let i = 0; i < body[1]; i++) {
    const end = body.indexOf(0, at);
    if (end < 0) return null;
    words.push(latin1(body, at, end));
    at = end + 1 + 5;
  }
  at += 3;
  const end = at < body.length ? body.indexOf(0, at) : -1;
  if (end <= at || !isTagAt(body, end + 1)) return null;
  return { name: latin1(body, at, end), code: words.join(' '), ...classAt(body[end + 1 + 6]) };
}

/** Null when the job's system is the checked one, with either height model; else what it names, to say in the refusal. */
export function checkSystem(frames: readonly JobFrame[]): string | null {
  const last = (type: number): JobFrame | undefined => frames.filter((frame) => frame.type === type).at(-1);
  for (const [key, expected] of Object.entries(BELGIAN_LAMBERT_72_RECORDS)) {
    const frame = last(Number(key));
    const found = frame === undefined ? null : toHex(frame.body, 3);
    if (found !== expected && found !== withOlderHeights(expected)) return namesOf(last(0x57)) || `0x${Number(key).toString(16)}`;
  }
  return null;
}

/** The names of a job's system and height model, from its record 0x57. */
function namesOf(frame: JobFrame | undefined): string {
  if (frame === undefined) return '';
  return latin1(frame.body, 0, frame.body.length)
    .split('\0')
    .filter((part) => part.length > 1 && /^[\x20-\x7e]+$/u.test(part) && /[A-Za-z]/u.test(part))
    .slice(0, 4)
    .join(' / ');
}

function toHex(body: Uint8Array, from: number): string {
  let text = '';
  for (let i = from; i < body.length; i++) text += body[i].toString(16).padStart(2, '0');
  return text;
}
