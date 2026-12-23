import { BELGIAN_LAMBERT_72_RECORDS, CORRECTIONS_RECORD, PLAIN_RECORDS } from './job-system';

// Builds a `.job` out of invented values for the tests (docs/mercator_surveying_PRD.md D34): the header, frames with their CRC, and
// the records of a small Belgian GPS survey. Nothing of a real survey is in it.

const MAGIC = 'Trimble General Survey Journal';

export interface BuiltFrame {
  readonly type: number;
  readonly seq: number;
  readonly owner?: number;
  readonly body: readonly number[];
  /** When it was stored: seconds since 1980 on the controller's clock; 1.5e9 by default. */
  readonly time?: number;
  /** The time zone in minutes (UTC is the time plus it); -60 by default. */
  readonly zone?: number;
}

function crc16(bytes: readonly number[]): number {
  let c = 0;
  for (const byte of bytes) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
  }
  return c;
}

const u16 = (value: number): number[] => [value & 0xff, value >>> 8];
const u32 = (value: number): number[] => [...u16(value & 0xffff), ...u16(value >>> 16)];
export const f64 = (value: number): number[] => [...new Uint8Array(new Float64Array([value]).buffer)];
export const text = (value: string): number[] => [...value].map((c) => c.charCodeAt(0));
const hex = (value: string): number[] => (value.match(/../gu) ?? []).map((pair) => parseInt(pair, 16));

/** The version of the jobs of 2019, whose records have numbers 2 lower from 0xcb on. */
export const VERSION_2019 = [4, 5138, 10] as const;

/** The bytes of a job from its frames, which have the numbers of the usual version. `damage` is for the tests of the refusals. */
export function buildJob(frames: readonly BuiltFrame[], version: readonly [number, number, number] = [4, 19, 7], damage?: { readonly frame: number; readonly byte: number }): Uint8Array {
  const out: number[] = [...text(MAGIC)];
  while (out.length < 43) out.push(0);
  out.push(...u16(version[0]), ...u16(version[1]), version[2], 0, 0, 0, 0);
  frames.forEach((frame, index) => {
    // pre, mid, 0x2a, owner, type, record id, flags, time (seconds since 1980), time zone, body, then the CRC of all that.
    const head = [0, 0x31, 0x2a, ...u32(frame.owner ?? 0), ...u16(version[1] === VERSION_2019[1] && frame.type >= 0xcd ? frame.type - 2 : frame.type), ...u16(frame.seq), 0, 0, ...f64(frame.time ?? 1.5e9), ...u16((frame.zone ?? -60) & 0xffff)];
    const body = [...frame.body];
    const whole = [...head, ...body];
    const checksum = u16(crc16(whole));
    // A damaged frame keeps the checksum it was written with.
    if (damage?.frame === index) whole[head.length + damage.byte] ^= 0xff;
    out.push(...whole, ...checksum);
    if (index + 1 < frames.length) out.push(0x11, 0x22, 0, 0);
  });
  return Uint8Array.from(out);
}

/** The body of a system record: three bytes of its own tag, then the bytes every real Belgian job holds. */
const systemBody = (type: number): number[] => [0, 0x4b, 0x49, ...hex(BELGIAN_LAMBERT_72_RECORDS[type])];

/** The records of the job's own plain system, as every real total station job in coordinates of its own begins, with the corrections. */
export const plainFrames = (): BuiltFrame[] =>
  [...[0x24, 0x25, 0x26, 0x27, 0x28, 0x55].map((type, i) => ({ type, seq: 10 + i, body: [0, 0x4b, 0x49, ...hex(PLAIN_RECORDS[type])] })), correctionsFrame()];

/** The corrections record every real total station job has. */
export const correctionsFrame = (): BuiltFrame => ({ type: 0x29, seq: 20, body: [0, 0x4b, 0x49, ...hex(CORRECTIONS_RECORD)] });

/** Belgian Lambert 72 as a total station job holds it: the GPS job's records and the corrections. */
export const lambertTotalStationFrames = (): BuiltFrame[] => [...systemFrames(), correctionsFrame()];

/** The records of Belgian Lambert 72 with hBG18, as every real GPS job begins. */
export const systemFrames = (): BuiltFrame[] => [0x24, 0x25, 0x26, 0x27, 0x28, 0x57].map((type, i) => ({ type, seq: 10 + i, body: systemBody(type) }));

/** The record of a point: its feature code as words, its name, and the tag after them. */
export function pointRecord(seq: number, name: string, words: readonly string[], tag: readonly number[]): BuiltFrame {
  const body = [0, words.length, 0, 0, 0, 0];
  for (const word of words) body.push(...text(word), 0, 0, 0, 0, 0, 0);
  body.push(0, 0, 0, ...text(name), 0, ...tag, 0, 0, 0, 0);
  return { type: 2, seq, body };
}

/** A base station typed in: its record, its position in radians and metres, and the record that names it. */
export function baseFrames(seq: number, name: string, latitude: number, longitude: number, height: number): BuiltFrame[] {
  return [
    pointRecord(seq, name, [], [0x53, 0x49, 0x3c, 0, 0, 0, 4]),
    { type: 0x0f, seq: seq + 1, body: [0, ...f64(latitude), ...f64(longitude), ...f64(height)] },
    { type: 0x46, seq: seq + 5, body: [0, ...text(name), 0] },
  ];
}

/** The equipment and the antenna a rover measured with: a height to the bottom of the mount, and the offset from there. */
export function antennaFrames(equipment: number, antenna: number, measured: number, offset: number, way: readonly number[] = [0x00, 0x04, 0x02]): BuiltFrame[] {
  const body = new Array<number>(100).fill(0);
  body[56] = 0x58;
  way.forEach((byte, i) => (body[58 + i] = byte));
  body.splice(79, 8, ...f64(offset));
  return [
    { type: 0x2d, seq: equipment, body },
    { type: 0x2e, seq: antenna, body: [0, ...f64(measured), way[2] === 0x02 ? 2 : 0, 0, ...u32(equipment), 0, 0] },
  ];
}

/** A point measured with GPS: its record, its vector from a base (in metres, ECEF), and its precision in plan and in height. */
export function gpsFrames(seq: number, name: string, words: readonly string[], delta: readonly [number, number, number], reference: number, antenna: number, precision: readonly [number, number], klass = 4): BuiltFrame[] {
  return [
    pointRecord(seq, name, words, [0x54, 0x50, 0x0b, 0, 0x09, 0, klass]),
    { type: 0x08, seq: seq + 1, body: [0, ...f64(delta[0]), ...f64(delta[1]), ...f64(delta[2]), ...u32(reference), ...u32(antenna), 0, 0] },
    { type: 0x23, seq: seq + 2, body: [0, ...f64(precision[0]), ...f64(precision[1])] },
  ];
}

/** The class a point has in the field: the last byte of its tag. */
export const POINT_CLASS = { normal: 4, backSight: 1, check: 0 } as const;

/** A point whose coordinates were keyed in: its record, and the north, east and height. */
export function keyedFrames(seq: number, name: string, north: number, east: number, height: number, klass: number = POINT_CLASS.normal): BuiltFrame[] {
  return [
    pointRecord(seq, name, ['cp'], [0x46, 0x31, 0x27, 0, 0x03, 0, klass]),
    { type: 0x11, seq: seq + 1, body: [0, ...f64(north), ...f64(east), ...f64(height)] },
    // A point's record of attributes, with no code that has any (docs/mercator_field_notes_PRD.md F22).
    { type: 0xd1, seq: seq + 2, owner: seq, body: [0, 0, 0, 0, 0] },
  ];
}

/** The weather record: parts per million, and the coefficient of refraction. */
export const weatherFrame = (seq: number, ppm: number, refraction: number): BuiltFrame => {
  const body = new Array<number>(37).fill(0);
  body.splice(17, 8, ...f64(ppm));
  body.splice(27, 8, ...f64(refraction));
  return { type: 0x1a, seq, body };
};

/** The target: what the instrument says of itself, its name, and after three bytes the height of the prism and its constant. */
export const targetFrame = (seq: number, height: number, prismConstant: number, said = '', number: readonly number[] = [1, 0, 0]): BuiltFrame => {
  const body = [...text(said), 0, ...text('T1'), 0];
  const end = body.length - 1;
  body.push(...number);
  while (body.length < end + 60) body.push(0);
  body.splice(end + 4, 8, ...f64(height));
  body.splice(end + 34, 8, ...f64(prismConstant));
  return { type: 0x87, seq, body };
};

/** The instrument's record: 224 bytes with the model at its place. */
export const instrumentFrame = (seq: number, model = 'SX10'): BuiltFrame => {
  const body = new Array<number>(224).fill(0);
  // The precision of its distances and of the centring, as an SX10's survey style has them (S21).
  body.splice(64, 8, ...f64(0.001));
  body.splice(72, 8, ...f64(1.5));
  body.splice(88, 8, ...f64(0.003));
  body.splice(119, model.length + 1, ...text(model), 0);
  return { type: 0x1c, seq, body };
};

/** The record that gives a point another name. */
export const renamingFrame = (seq: number, point: number, name: string): BuiltFrame => ({ type: 0xd0, seq, owner: point, body: [0, 0, ...text(name), 0] });

/** An attribute's value as `0xd1` holds it (docs/mercator_field_notes_PRD.md F22): a number (null: not filled in), a text, a list's item, or a photograph. */
export type BuiltAttribute =
  | { readonly name: string; readonly number: number | null }
  | { readonly name: string; readonly text: string }
  | { readonly name: string; readonly item: number; readonly text: string }
  | { readonly name: string; readonly photo: true };

/** The values of a point's codes' attributes (`0xd1`), owned by the point's record. */
export function attributesFrame(seq: number, point: number, codes: readonly { readonly code: string; readonly attributes: readonly BuiltAttribute[] }[]): BuiltFrame {
  const body = [0, ...u32(codes.length)];
  for (const { code, attributes } of codes) {
    body.push(0, ...text(code), 0, ...u32(attributes.length));
    for (const attribute of attributes) {
      if ('number' in attribute) body.push(...u16(0), ...text(attribute.name), 0, ...(attribute.number === null ? [0xa0, 0xc8, 0xeb, 0x85, 0xf3, 0xcc, 0xe1, 0x7f] : f64(attribute.number)));
      else if ('item' in attribute) body.push(...u16(2), ...text(attribute.name), 0, ...u16(attribute.item & 0xffff), ...text(attribute.text), 0);
      else if ('photo' in attribute) body.push(...u16(8), ...text(attribute.name), 0, 0);
      else body.push(...u16(1), ...text(attribute.name), 0, ...text(attribute.text), 0);
    }
  }
  return { type: 0xd1, seq, owner: point, body };
}

/** A note (`0x01`) on a record: its text with CRLF between the lines, and a 0. */
export const noteFrame = (seq: number, owner: number, note: string): BuiltFrame => ({ type: 0x01, seq, owner, body: [...text(note.replace(/\n/gu, '\r\n')), 0] });

/** Where the instrument found a free station: coordinates as typed ones, and their errors after them. */
export const freeStationResult = (seq: number, name: string, north: number, east: number, height: number): BuiltFrame[] => [
  ...keyedFrames(seq, name, north, east, height).slice(0, 2),
  { type: 0x78, seq: seq + 2, body: [0, ...new Array<number>(24).fill(0)] },
];

/**
 * A station record: the instrument's measured height and offsets, the ids of its instrument and weather, and its kind (1, 3 or 8).
 * `more` is what three real ones have between the name and the rest.
 */
export function stationFrame(seq: number, name: string, measured: number, kind: number, instrument: number, weather: number, scale = 1, more: readonly number[] = []): BuiltFrame {
  const length = name.length;
  const body = new Array<number>(length + 64).fill(0);
  body.splice(1, length, ...text(name));
  body.splice(2 + length, 8, ...f64(measured));
  body.splice(12 + length, 8, ...f64(0));
  body.splice(20 + length, 8, ...f64(0));
  body.splice(28 + length, 4, ...u32(instrument));
  body.splice(32 + length, 4, ...u32(weather));
  body.splice(46 + length, 8, ...f64(scale));
  body[body.length - 2] = kind;
  body.splice(length + 1, 0, ...more);
  return { type: 0x1d, seq, body };
}

export interface ScanFrameValues {
  /** 1 a part, 2 a full circle, 3 the full dome. */
  readonly kind?: number;
  readonly points?: number;
  /** The spacing at 50 m, in metres, horizontally and vertically. */
  readonly spacing?: number;
  readonly ppm?: number;
  readonly deleted?: boolean;
  readonly id?: string;
}

/**
 * A scan's record (docs/mercator_trimble_files.md §5): the station, the kind, the correction for the weather and the file, the scan's
 * id, and then what stands after the id. An empty `file` makes the record of a scan that was planned and not done yet.
 */
export function scanFrame(seq: number, station: number, file: string, values: ScanFrameValues = {}): BuiltFrame {
  const { kind = 2, points = 1000, spacing = 0.025, ppm = 0, deleted = false, id = '{00000000-0000-0000-0000-000000000001}' } = values;
  const head = new Array<number>(29).fill(0);
  head.splice(1, 4, ...u32(station));
  head.splice(5, 4, ...u32(33));
  head.splice(13, 4, ...u32(kind));
  head.splice(21, 8, ...f64(ppm));
  const tail = new Array<number>(62).fill(0);
  tail.splice(0, 4, ...u32(points));
  tail.splice(4, 8, ...f64(120));
  tail.splice(12, 8, ...f64(50));
  tail.splice(20, 8, ...f64(spacing / 50));
  tail.splice(28, 8, ...f64(spacing / 50));
  tail.splice(36, 8, ...f64(spacing));
  tail.splice(44, 8, ...f64(spacing));
  tail[61] = deleted ? 1 : 0;
  return { type: 0x8b, seq, body: [...head, ...text(file), 0, ...text(id), 0, ...tail] };
}

/** A panorama's record (docs/mercator_trimble_files.md §6): the scan it belongs to, 0 in the first version, and how many photographs it has. */
export function panoramaFrame(seq: number, scan: number, photographs: number): BuiltFrame {
  const body = new Array<number>(24).fill(0);
  body.splice(1, 4, ...u32(scan));
  body[5] = 3;
  body.splice(7, 8, ...f64(10));
  body.splice(20, 4, ...u32(photographs));
  return { type: 0x8e, seq, body };
}

/** A camera's design (`0xb1`): its name, then its height and width, the size of a pixel, and the kind of lens 13 bytes after the name (1: f-theta). */
export function cameraDesignFrame(seq: number, name = 'Camera: Overview', lens = 1): BuiltFrame {
  const after = new Array<number>(14).fill(0);
  after.splice(1, 2, ...u16(1944));
  after.splice(3, 2, ...u16(2592));
  after.splice(5, 8, ...f64(1.4e-6));
  after[13] = lens;
  return { type: 0xb1, seq, body: [0, ...text(name), 0, ...after.slice(1)] };
}

export interface CameraFrameValues {
  readonly kind?: number;
  readonly distortion?: readonly [number, number, number];
  readonly main?: { readonly column: number; readonly row: number };
  readonly focal?: number;
  readonly offset?: readonly [number, number, number];
  readonly turn?: readonly [number, number, number];
}

/** A camera at a station (`0xb0`): its design, its kind (4: the overview camera), its distortion, main point and focal length, both stored negative, and its place and turn. */
export function cameraFrame(seq: number, design: number, values: CameraFrameValues = {}): BuiltFrame {
  const { kind = 4, distortion = [0, 0, 0], main = { column: 1296, row: 972 }, focal = 2600, offset = [0, 0, 0], turn = [0, 0, 0] } = values;
  const body = new Array<number>(145).fill(0);
  body.splice(1, 4, ...u32(design));
  body[5] = kind;
  distortion.forEach((k, i) => body.splice(25 + 8 * i, 8, ...f64(k)));
  body.splice(73, 8, ...f64(-main.column));
  body.splice(81, 8, ...f64(-main.row));
  body.splice(89, 8, ...f64(-focal));
  offset.forEach((value, i) => body.splice(97 + 8 * i, 8, ...f64(value)));
  turn.forEach((value, i) => body.splice(121 + 8 * i, 8, ...f64(value)));
  return { type: 0xb0, seq, body };
}

/** A photograph's record (`0x8c`): its station, camera and panorama, its file, and after the name its size, whether it is upside down, and the telescope's turn. */
export function photographFrame(seq: number, panorama: number, camera: number, file: string, values: { readonly upsideDown?: boolean; readonly turn?: readonly [number, number, number] } = {}): BuiltFrame {
  const { upsideDown = false, turn = [0, 0, 0] } = values;
  const head = new Array<number>(22).fill(0);
  head.splice(1, 4, ...u32(34));
  head.splice(9, 4, ...u32(camera));
  head.splice(17, 4, ...u32(panorama));
  // From the 0 that ends the name.
  const tail = new Array<number>(94).fill(0);
  tail.splice(19, 4, ...u32(2592));
  tail.splice(23, 4, ...u32(1944));
  tail[45] = upsideDown ? 1 : 0;
  turn.forEach((value, i) => tail.splice(70 + 8 * i, 8, ...f64(value)));
  return { type: 0x8c, seq, body: [...head, ...text(file), ...tail] };
}

/**
 * The made-up survey that Mercator's end-to-end test uploads (docs/mercator_survey_upload_PRD.md M8). A free station F1 that saw the
 * nails B1 and B2 and measured P9, and a station on S1, a name that two nails half a metre apart have, with no shot that says on which
 * it stood: its point P1 gets a mark. F1 is stored twice, the first time without coordinates.
 */
export function sampleSurvey(): Uint8Array {
  const at = { east: 150020, north: 170050 };
  const free = { station: 36, target: 32, backBearing: 33 };
  const shot = (seq: number, name: string, east: number, north: number, klass: number = POINT_CLASS.backSight): BuiltFrame[] =>
    readingFrames(seq, name, Math.atan2(east - at.east, north - at.north), Math.PI / 2, Math.hypot(east - at.east, north - at.north), free, klass);
  return buildJob([
    ...plainFrames(),
    ...keyedFrames(100, 'S1', 170000, 150000, 20),
    ...keyedFrames(105, 'S1', 170000.5, 150000, 20),
    ...keyedFrames(110, 'B1', 170100, 150100, 20),
    ...keyedFrames(115, 'B2', 170100, 150000, 20),
    weatherFrame(30, 0, 0.13),
    instrumentFrame(31),
    targetFrame(32, 1.5, 0),
    { type: 0x1b, seq: 33, body: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
    stationFrame(34, 'S1', 1.6, 1, 31, 30),
    ...readingFrames(120, 'P1', Math.PI / 2, Math.PI / 2, 50, { station: 34, target: 32, backBearing: 33 }),
    stationFrame(36, 'F1', 1.6, 3, 31, 30),
    ...shot(200, 'B1', 150100, 170100),
    ...shot(210, 'B2', 150000, 170100),
    // A free station is stored twice: first without coordinates, then with the ones the instrument found (#840).
    ...keyedFrames(290, 'F1', 1e308, 1e308, 1e308),
    ...freeStationResult(300, 'F1', at.north, at.east, 20),
    ...shot(310, 'P9', 150040, 170060, POINT_CLASS.normal),
  ]);
}

/** A reading's point: its record, the reading (circle, zenith, distance, face) and the ids of its station, target and back bearing. */
export function readingFrames(seq: number, name: string, circle: number, zenith: number, distance: number, ids: { readonly station: number; readonly target: number; readonly backBearing: number }, klass: number = POINT_CLASS.normal, face = 1): BuiltFrame[] {
  const body = new Array<number>(67).fill(0);
  body.splice(1, 8, ...f64(circle));
  body.splice(9, 8, ...f64(zenith));
  body.splice(17, 8, ...f64(distance));
  body[25] = face;
  body.splice(53, 4, ...u32(ids.station));
  body.splice(57, 4, ...u32(ids.target));
  body.splice(61, 4, ...u32(ids.backBearing));
  return [
    pointRecord(seq, name, ['tp'], [0x46, 0x31, 0x27, 0, 0x03, 0, klass]),
    { type: 0x15, seq: seq + 1, body },
    { type: 0xd1, seq: seq + 3, owner: seq, body: [0, 1] },
  ];
}
