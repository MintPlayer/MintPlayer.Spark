// Trimble's binary `.job` (docs/mercator_surveying_PRD.md F9, D34): the container, and the rule that a file Mercator doesn't fully
// understand is refused. The format is undocumented and its records carry no length, so a misread file gives numbers that look
// right. Everything here is therefore as strict as the real files allow: the two known versions, a list of the record types seen in
// real files, a frame only where the bytes around it look like the ones of every real frame, and the checksum at the end of each.
// What concerns one point or one station refuses no job (docs/mercator_survey_upload_PRD.md D10): the readers of the points say so.

/** Why a `.job` is not read (D34). The text for each is the app's; `found` says what was found, to fill in. */
export type JobRefusalReason =
  /** Not a Trimble job at all, or cut off. */
  | 'notJob'
  /** Another version of the file format than the ones that were checked. */
  | 'version'
  /** The records don't form the rows of a real file. */
  | 'broken'
  /** A kind of record that no real file we checked has. */
  | 'unknownRecord'
  /** A coordinate system or height model other than Belgian Lambert 72 with NGI's grid and hBG18, or the job's own plain one (scale 1). */
  | 'system'
  /** Readings made with an instrument whose corrections are not known: every point would be a little wrong, and nothing would show it. */
  | 'instrument';

export interface JobRefusal {
  readonly reason: JobRefusalReason;
  /** What was found, in the file's own words or numbers: a version, a record type, a name. */
  readonly found: string;
}

export interface JobFrame {
  /** Its place in the file: what "before" means for two records. */
  readonly index: number;
  readonly type: number;
  /** The id of the record in the job, which is the id in a JobXML. */
  readonly seq: number;
  /** The id of the record that owns this one, for the records that hang off another. */
  readonly owner: number;
  /** Empty for the records of a correction service's login (0x97) and the job's properties (0x80): they are never kept. */
  readonly body: Uint8Array;
  /** When the record was stored: seconds since 1980-01-01 on the controller's clock (docs/mercator_field_notes_PRD.md F25). */
  readonly time: number;
  /** The controller's time zone, in minutes: UTC is `time` plus this. */
  readonly zone: number;
}

/**
 * The versions of the file format that were checked against real files: format, software and database version. The one of 2019 is the
 * same format, but the numbers of its records are 2 lower from 0xcb on (docs/mercator_survey_upload_PRD.md F8): its deletion is 0xcb,
 * for instance, and not 0xcd. Their owners, lengths and first bytes are the same in all 35 real files.
 */
const KNOWN_VERSIONS: readonly { readonly version: readonly [number, number, number]; readonly typeOf: (type: number) => number }[] = [
  { version: [4, 19, 7], typeOf: (type) => type },
  { version: [4, 5138, 10], typeOf: (type) => (type >= 0xcb ? type + 2 : type) },
];
const MAGIC = 'Trimble General Survey Journal';
/** The header is 50 bytes, and the first frame follows two bytes of zeros. */
const HEADER = 50;

/**
 * The records whose bodies are never read, and never kept: the login of a correction service (0x97) and the job's own properties
 * (0x80), which hold names and notes. A frame of these types is found and counted, and its bytes are not looked at.
 */
const NEVER_READ: ReadonlySet<number> = new Set([0x97, 0x80]);

/**
 * Every record type the real jobs hold: the GPS jobs (53 files, 17 of them checked point by point against their JobXML), the 104
 * jobs with a JobXML, 88 of them with total station work (S11), and the 59 of a whole controller (docs/mercator_trimble_files.md §3). A
 * job with another one is refused, because what that record says is not known.
 */
const KNOWN_RECORDS: ReadonlySet<number> = new Set([
  0x00, 0x01, 0x02, 0x08, 0x0f, 0x1f, 0x20, 0x21, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2d, 0x2e, 0x2f, 0x31, 0x32, 0x33, 0x36, 0x37, 0x39, 0x3b,
  0x42, 0x44, 0x46, 0x48, 0x49, 0x4b, 0x4d, 0x4e, 0x4f, 0x50, 0x52, 0x55, 0x57, 0x58, 0x5e, 0x60, 0x75, 0x7d, 0x7e, 0x7f, 0x80, 0x92, 0x97, 0x9c, 0xa4,
  // 0xc8 belongs to the job or to another of its kind, never to a point, a reading or a station (5 real files).
  0xbb, 0xc4, 0xc8, 0xcd, 0xce, 0xd0, 0xd1, 0xd3,
  // A point that was set out on a line: how far off it was along it, and the line (0x5e is how far off any point was). 0x34 belongs to a
  // new name or a note. A job with either has the same points as its JobXML, or as Trimble Business Center made of it.
  0x34, 0x5f, 0x62,
  // The total station's: points with keyed coordinates (0x11) and angles only (0x16), readings (0x15), the weather (0x1a), the back
  // bearing (0x1b), the instrument (0x1c), the station (0x1d), the target (0x87), the residuals of a back sight (0x5c) and of a free
  // station (0x76, 0x78), a remote object (0x89), and the records of a scan and of the photographs.
  0x11, 0x15, 0x16, 0x1a, 0x1b, 0x1c, 0x1d, 0x3a, 0x5c, 0x76, 0x77, 0x78, 0x87, 0x89, 0x8b, 0x8c, 0x8e, 0xab, 0xb0, 0xb1,
]);

export type JobFramesResult = { readonly frames: readonly JobFrame[]; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly frames?: undefined };

const refuse = (reason: JobRefusalReason, found: string): { readonly refusal: JobRefusal } => ({ refusal: { reason, found } });

/** The frames of a `.job`, or why it is not read. */
export function readJobFrames(bytes: Uint8Array): JobFramesResult {
  if (bytes.length < HEADER + 2 || !startsWith(bytes, MAGIC)) return refuse('notJob', '');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = [view.getUint16(43, true), view.getUint16(45, true), bytes[47]];
  const known = KNOWN_VERSIONS.find((one) => one.version.every((part, i) => part === version[i]));
  if (known === undefined) return refuse('version', version.join('.'));
  // The two bytes before the first frame are zero, as the two bytes before every frame are.
  if (bytes[HEADER] !== 0 || bytes[HEADER + 1] !== 0) return refuse('broken', 'header');

  // A frame is [pre 0..3][mid 0x30..0x3f] 0x2a, an owner (u32), a type (u16), a record id (u16), flags (u16), the time of the record
  // (f64: seconds since 1980), a time zone (i16), then the body. There is no length, so the body ends where the next frame begins. A
  // 0x2a inside a body is no frame when the bytes around it are not those of a frame: the mid byte, the time and the two zero bytes
  // that end the frame before.
  const starts: number[] = [];
  for (let i = HEADER + 4; i + 21 <= bytes.length; i++) {
    if (bytes[i] !== 0x2a || bytes[i - 1] < 0x30 || bytes[i - 1] > 0x3f || bytes[i - 2] > 3 || bytes[i - 3] !== 0 || bytes[i - 4] !== 0) continue;
    const time = view.getFloat64(i + 11, true);
    if (time > 1.0e9 && time < 2.4e9) starts.push(i);
  }
  if (starts.length === 0 || starts[0] !== HEADER + 4) return refuse('broken', 'frames');

  // Every frame ends with a CRC-16 (the "ARC" one: polynomial 0x8005, reflected, no initial value) of the frame from its first byte
  // to the byte before it, stored little-endian. 279,863 frames of 211 real files hold it, but one: the record of the job's own
  // state, number 16 of type 0x33 or 0x55, which the software rewrites afterwards. A frame that fails it was split in the wrong
  // place or was damaged, and the file is refused. The login and the job's properties are not read, so not summed either.
  const frames: JobFrame[] = [];
  let damaged: string | null = null;
  starts.forEach((at, index) => {
    const type = known.typeOf(view.getUint16(at + 5, true));
    const seq = view.getUint16(at + 7, true);
    const end = index + 1 < starts.length ? starts[index + 1] - 2 - 4 : bytes.length;
    const kept = !NEVER_READ.has(type);
    if (kept && damaged === null && !(seq === 16 && (type === 0x33 || type === 0x55)) && (end < at + 23 || crc16(bytes, at - 2, end - 2) !== view.getUint16(end - 2, true))) {
      damaged = `0x${type.toString(16)}`;
    }
    frames.push({
      index,
      type,
      seq,
      owner: view.getUint32(at + 1, true),
      body: kept ? bytes.subarray(at + 21, Math.max(at + 21, end - 2)) : EMPTY,
      time: view.getFloat64(at + 11, true),
      zone: view.getInt16(at + 19, true),
    });
  });
  if (damaged !== null) return refuse('broken', damaged);

  const unknown = frames.find((frame) => !KNOWN_RECORDS.has(frame.type));
  if (unknown !== undefined) return refuse('unknownRecord', `0x${unknown.type.toString(16)}`);
  return { frames };
}

const EMPTY = new Uint8Array(0);

const CRC_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xa001 : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc16(bytes: Uint8Array, from: number, to: number): number {
  let c = 0;
  for (let i = from; i < to; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ bytes[i]) & 0xff];
  return c;
}

function startsWith(bytes: Uint8Array, text: string): boolean {
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Whether bytes are the start of a job of Trimble Survey Controller, the older software of Trimble Access. Mercator does not read it. */
export const isControllerJob = (bytes: Uint8Array): boolean => startsWith(bytes, 'Trimble Survey Controller') && bytes.length >= 'Trimble Survey Controller'.length;

/** Whether bytes are the start of a Trimble `.job`, whatever its version. */
export const isJobFile = (bytes: Uint8Array): boolean => bytes.length >= HEADER && startsWith(bytes, MAGIC);
