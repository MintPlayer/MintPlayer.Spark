import { nameAndCode } from './job-gps';
import { JobRecords, viewOf } from './job-records';
import type { JobFrame } from './job-frames';

// What the surveyor noted in the field, by the record of each point (docs/mercator_field_notes_PRD.md F22 to F28, D45 to D49): the values
// of its code's attributes, its notes, when it was measured, how well GPS measured it, how far off it was when it was set out, and its
// photographs. None of it moves a point, so it is read apart from the places and the corrections.

/** When a record was stored, on the controller's clock: seconds since 1980-01-01 there, and its zone in minutes (UTC is the time plus the zone). */
export interface FieldTime {
  readonly local: number;
  readonly zone: number;
}

/** The moment of a field time, in milliseconds since 1970 (UTC). */
export const fieldTimeUtc = ({ local, zone }: FieldTime): number => Date.UTC(1980, 0, 1) + (local + zone * 60) * 1000;

/** The kinds of an attribute's value (F22): a number, a text, an item of the code's list, or a photograph. */
export type FieldAttributeKind = 'number' | 'text' | 'list' | 'photo';

export interface FieldAttribute {
  /** The code the attribute belongs to: a point can have more than one. */
  readonly code: string;
  readonly name: string;
  readonly kind: FieldAttributeKind;
  /** Null when it wasn't filled in, and for a photograph, whose file is among the point's `photographs`. */
  readonly value: number | string | null;
  /** For a list: the item's place in the code file's list, from 0; -1 for none. */
  readonly item?: number;
}

/** How well GPS measured a point, beside its precision (F26). Each figure is null when the receiver didn't give it. */
export interface FieldGps {
  readonly pdop: number | null;
  readonly gdop: number | null;
  readonly hdop: number | null;
  readonly vdop: number | null;
  /** The root mean square of the solution, in metres. */
  readonly rms: number | null;
  readonly satellites: number | null;
  /** How long the receiver observed the point, in seconds. */
  readonly observed: number | null;
}

/** How far a point was off when it was set out, in metres (F27): the design less what was measured, so how far there was still to go. */
export interface FieldSetOut {
  readonly north: number | null;
  readonly east: number | null;
  readonly height: number | null;
  /** When it was set out on a line. */
  readonly line: FieldSetOutLine | null;
}

export interface FieldSetOutLine {
  readonly name: string;
  /** Where along the line, from its start. */
  readonly station: number | null;
  readonly length: number | null;
  /** How far off sideways, and in height, along the line. */
  readonly sideways: number | null;
  readonly height: number | null;
}

/** What was noted on one point. */
export interface PointField {
  /** The id of the point's record in the job: `JobPoints.records` names it for each point. */
  readonly record: number;
  readonly attributes: readonly FieldAttribute[];
  /** Whether the attributes are those of another point with this one's name, as the JobXML gives them (D45). */
  readonly attributesByName: boolean;
  readonly notes: readonly string[];
  /** When it was measured: when its record was first stored (F25). */
  readonly measured: FieldTime | null;
  readonly gps: FieldGps | null;
  readonly setOut: FieldSetOut | null;
  /** The file names of its photographs, in the folder `<job name> Files`. */
  readonly photographs: readonly string[];
}

/** The id a note of the job itself hangs on (S24). */
export const JOB_RECORD = 0;

export interface JobField {
  /** By the id of each point's record. */
  readonly points: ReadonlyMap<number, PointField>;
  /** Every note by the record it hangs on, a line each: the job's own (`JOB_RECORD`), a station's, a target's or a scan's as well as a point's (D47). */
  readonly notes: ReadonlyMap<number, readonly string[]>;
  /** Records of attributes whose shape isn't read (S23): their values are left out. */
  readonly unreadAttributes: number;
}

/** The value of a number that wasn't filled in. */
const NOT_FILLED = 0x7fe1ccf385ebc8a0n;

/** A set-out value of 1e308 or more is not given. */
const given = (value: number): number | null => (Number.isFinite(value) && Math.abs(value) < 1e308 ? value : null);

/** The field data of a job's records. */
export function readField(records: JobRecords): JobField {
  // A record's note is one text, written whole again in a new record when it is changed: the newest holds it, a line a note, as the JobXML
  // gives them (1,225 of the archive's 1,226 points with notes). The job's own notes are records of their own, each one kept (44 of 46).
  const notes = new Map<number, string[]>();
  for (const frame of lastVersions(records, 0x01)) {
    const lines = noteLines(textOf(frame.body, 0, true));
    notes.set(frame.owner, frame.owner === JOB_RECORD ? [...(notes.get(frame.owner) ?? []), ...lines] : lines);
  }

  // The attributes: the last record of each point counts, as for every record.
  let unread = 0;
  const attributes = new Map<number, FieldAttribute[]>();
  for (const frame of records.frames) {
    if (frame.type !== 0xd1) continue;
    const read = readAttributes(frame.body);
    if (read === null) unread++;
    else attributes.set(frame.owner, read);
  }

  const photographs = new Map<number, string[]>();
  // A point's photograph (S25): the point's record id at byte 1, the file's name from byte 5. Its owner is the job, and the point's
  // attribute of the kind photograph doesn't name it.
  for (const frame of lastVersions(records, 0xab)) {
    const name = frame.body.length > 5 ? textOf(frame.body, 5, false) : '';
    if (name === '') continue;
    const point = viewOf(frame).getUint16(1, true);
    photographs.set(point, [...(photographs.get(point) ?? []), name]);
  }

  const setOuts = readSetOuts(records);
  const points = new Map<number, PointField>();
  const ordered = [...records.points()].sort((a, b) => records.orderOf(a) - records.orderOf(b));
  const nameOf = (point: JobFrame): string => records.renames.get(point.seq)?.at(-1) ?? nameAndCode(point.body)?.name ?? '';
  // A point without attributes of its own has those of the nearest point before it with its name that has some, else of the nearest after
  // it, as the JobXML gives them: a shot back to a point, or a point measured again (D45, S23). 5,930 of the archive's 5,944 values, none
  // wrong; taking the name's record also when the point has one of its own gives wrong ones.
  const withAttributes = new Map<string, number[]>();
  ordered.forEach((point, i) => {
    const name = nameOf(point);
    if (name !== '' && attributes.has(point.seq)) withAttributes.set(name, [...(withAttributes.get(name) ?? []), i]);
  });
  const byNameOf = (name: string, i: number): FieldAttribute[] | undefined => {
    const places = withAttributes.get(name) ?? [];
    const before = places.filter((at) => at < i).at(-1);
    const after = places.find((at) => at > i);
    const at = before ?? after;
    return at === undefined ? undefined : attributes.get(ordered[at].seq);
  };
  for (const [i, point] of ordered.entries()) {
    const own = attributes.get(point.seq);
    const byName = own === undefined ? byNameOf(nameOf(point), i) : undefined;
    const first = records.frames[records.orderOf(point)] ?? point;
    points.set(point.seq, {
      record: point.seq,
      attributes: own ?? byName ?? [],
      attributesByName: byName !== undefined,
      notes: notes.get(point.seq) ?? [],
      measured: first.time > 0 ? { local: first.time, zone: first.zone } : null,
      gps: readGps(records, point.seq),
      setOut: setOuts.get(point.seq) ?? null,
      photographs: photographs.get(point.seq) ?? [],
    });
  }
  return { points, notes, unreadAttributes: unread };
}

/** The last version of every record of a type, in the order of the file. */
function lastVersions(records: JobRecords, type: number): JobFrame[] {
  return records.frames.filter((frame) => frame.type === type && records.at(frame.seq, type) === frame);
}

/**
 * The attributes of a record 0xd1 (F22): a byte 0, the number of codes, then per code a byte 0, the code, the number of attributes, and per
 * attribute its kind, its name and its value. Null for a record of another shape (S23).
 */
export function readAttributes(body: Uint8Array): FieldAttribute[] | null {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let at = 0;
  const text = (): string => {
    const end = body.indexOf(0, at);
    if (end < 0) throw new RangeError('text');
    const read = decodeText(body.subarray(at, end));
    at = end + 1;
    return read;
  };
  try {
    if (body[at++] !== 0) return null;
    const codes = view.getUint32(at, true);
    at += 4;
    const out: FieldAttribute[] = [];
    for (let c = 0; c < codes; c++) {
      // 9 of the archive's 37,292 records give a code without the 0 before it, and a second text after it (S23); none of them has a value.
      const bare = body[at] !== 0;
      if (!bare) at++;
      const code = text();
      if (bare) text();
      const count = view.getUint32(at, true);
      at += 4;
      for (let a = 0; a < count; a++) {
        const kind = view.getUint16(at, true);
        at += 2;
        const name = text();
        if (kind === 0) {
          const value = view.getBigUint64(at, true) === NOT_FILLED ? null : view.getFloat64(at, true);
          at += 8;
          out.push({ code, name, kind: 'number', value });
        } else if (kind === 1) {
          const value = text();
          out.push({ code, name, kind: 'text', value: value === '' ? null : value });
        } else if (kind === 2) {
          const item = view.getInt16(at, true);
          at += 2;
          const value = text();
          out.push({ code, name, kind: 'list', value: value === '' ? null : value, item });
        } else if (kind === 8) {
          if (body[at++] !== 0) return null;
          out.push({ code, name, kind: 'photo', value: null });
        } else return null;
      }
    }
    return at === body.length ? out : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** GPS's figures of a point: the records that follow its own (F26). */
function readGps(records: JobRecords, point: number): FieldGps | null {
  const dops = records.at(point + 3, 0x20);
  const satellites = records.at(point + 4, 0x21);
  if (dops === undefined && satellites === undefined) return null;
  const figures = dops !== undefined && dops.body.length >= 142 ? viewOf(dops) : null;
  const f64 = (offset: number): number | null => (figures === null ? null : given(figures.getFloat64(offset, true)));
  const observed = (): number | null => {
    if (figures === null) return null;
    const begin = figures.getUint16(122, true) * 604800 + figures.getFloat64(124, true);
    const end = figures.getUint16(132, true) * 604800 + figures.getFloat64(134, true);
    return Number.isFinite(end - begin) && end >= begin ? end - begin : null;
  };
  return {
    pdop: f64(30),
    gdop: f64(38),
    hdop: f64(46),
    vdop: f64(54),
    rms: f64(94),
    satellites: satellites !== undefined && satellites.body.length >= 2 ? satellites.body[1] : null,
    observed: observed(),
  };
}

/** The points that were set out, by the id of the point's record: the records hang on the measurement (0x1f), five ids after the point (F27). */
function readSetOuts(records: JobRecords): Map<number, FieldSetOut> {
  const out = new Map<number, FieldSetOut>();
  for (const grid of lastVersions(records, 0x5e)) {
    const point = grid.owner - 5;
    if (records.at(point, 0x02) === undefined || grid.body.length < 25) continue;
    const view = viewOf(grid);
    const along = lastVersions(records, 0x5f).find((frame) => frame.owner === grid.owner);
    const design = lastVersions(records, 0x62).find((frame) => frame.owner === grid.owner);
    out.set(point, {
      north: given(view.getFloat64(1, true)),
      east: given(view.getFloat64(9, true)),
      height: given(view.getFloat64(17, true)),
      line: design === undefined ? null : lineOf(design, along),
    });
  }
  return out;
}

/** The line a point was set out on (`0x62`: its name from byte 6, where along it after that, and its length 58 bytes further), and how far off along it (`0x5f`). */
function lineOf(design: JobFrame, along: JobFrame | undefined): FieldSetOutLine {
  const end = design.body.indexOf(0, 6);
  const name = decodeText(design.body.subarray(6, end < 0 ? design.body.length : end));
  const view = viewOf(design);
  const f64 = (offset: number): number | null => (end >= 0 && offset + 8 <= design.body.length ? given(view.getFloat64(offset, true)) : null);
  const deltas = along !== undefined && along.body.length >= 25 ? viewOf(along) : null;
  return {
    name,
    station: f64(end + 1),
    length: f64(end + 1 + 58),
    sideways: deltas === null ? null : given(deltas.getFloat64(9, true)),
    height: deltas === null ? null : given(deltas.getFloat64(17, true)),
  };
}

/** A text that ends with 0, from `from`; a note runs to the end of its record and has CRLF between its lines, which become LF. */
/** A note's lines, as the JobXML gives them: without the spaces at their end, and without empty ones. A JobXML's notes are read so too. */
export const noteLines = (text: string): string[] =>
  text
    .split(/\r\n|\n|\r/u)
    .map((line) => line.trimEnd())
    .filter((line) => line !== '');

function textOf(body: Uint8Array, from: number, note: boolean): string {
  const end = body.indexOf(0, from);
  const read = decodeText(body.subarray(from, end < 0 ? body.length : end));
  return note ? read.replace(/\r\n/gu, '\n') : read;
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });
const WINDOWS_1252 = new TextDecoder('windows-1252');

/** A text of the job: UTF-8, as all 18 of the archive's notes beyond ASCII are (S24), and Windows-1252 for bytes that aren't UTF-8. */
function decodeText(bytes: Uint8Array): string {
  try {
    return UTF8.decode(bytes);
  } catch {
    return WINDOWS_1252.decode(bytes);
  }
}
