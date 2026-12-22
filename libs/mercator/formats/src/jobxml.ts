import { qualityOf, type FilePoint, type MeasuredQuality } from './file-points';
import { JOB_RECORD, noteLines, type FieldAttribute, type FieldGps, type FieldSetOut, type FieldTime, type JobField, type PointField } from './job-field';

// Trimble's JobXML (docs/mercator_surveying_PRD.md D29, F6): https://ww2.trimble.com/schema/JobXML/6_2/JobXMLSchema-6.27.xsd.
// The points come from its reductions, which hold every point that counts once; the records of the measurements only say how
// each was measured. The file also has a record with the login of a correction service. Nothing here reads it.

/** The projection a job names, for whoever knows which system that is. */
export interface JobProjection {
  readonly falseEasting: number;
  readonly falseNorthing: number;
}

export interface JobXml {
  readonly points: readonly FilePoint[];
  /**
   * The id of each point's record, in the order of `points` (docs/mercator_field_notes_PRD.md D42, D53): the ids `readJobXmlField` reads
   * its points by. -1 for a point without one, which none of the archive's 106 has.
   */
  readonly records: readonly number[];
  /** The positions of the correction network's stations: typed in, kilometres away, and no points of the survey. */
  readonly references: readonly FilePoint[];
  /** The numbers of the points the job has no position for. */
  readonly without: readonly string[];
  /** Null for a job in a system of its own. */
  readonly projection: JobProjection | null;
  /** Whether the job logged in to a correction service. Only that it did: what the login says is never read. */
  readonly hasLogin: boolean;
  /** The code file (`.fxl`) the job was made with, as it is called on the controller; null for a job that names none. */
  readonly codeFile: string | null;
}

/** The names of the base stations that correction networks send. */
const NETWORK_BASE = /^PRS/u;

/**
 * Whether a base station is the correction network's: named `PRS…` in a job with a login. Another base is a station the surveyor set
 * up (docs/mercator_leftovers_PRD.md D14).
 */
export const isNetworkBase = (job: Pick<JobXml, 'hasLogin'>, point: Pick<FilePoint, 'number'>): boolean => job.hasLogin && NETWORK_BASE.test(point.number);

export const isJobXml = (text: string): boolean => /<JOBFile[\s>]/u.test(text.slice(0, 4096));

/** The points of a JobXML, in the order they were measured. Null when the text is not well formed. */
export function readJobXml(text: string): JobXml | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) return null;
  const records = new Map([...document.getElementsByTagName('PointRecord')].map((record) => [record.getAttribute('ID') ?? '', record]));
  const points: FilePoint[] = [];
  const pointRecords: number[] = [];
  const references: FilePoint[] = [];
  const without: string[] = [];

  const reductions = document.getElementsByTagName('Reductions')[0];
  const reduced = reductions === undefined ? [] : childrenOf(reductions, 'Point').map((point) => ({ point, id: textOf(point, 'ID') }));
  // The ids are hexadecimal, and rise as the points were measured.
  reduced.sort((a, b) => parseInt(a.id, 16) - parseInt(b.id, 16));
  reduced.forEach(({ point, id }, i) => {
    const grid = childOf(point, 'Grid');
    const x = numberOf(grid, 'East');
    const y = numberOf(grid, 'North');
    const number = textOf(point, 'Name');
    if (x === null || y === null) {
      without.push(number);
      return;
    }
    const record = records.get(id);
    const read: FilePoint = { line: i + 1, number, x, y, z: numberOf(grid, 'Elevation'), code: textOf(point, 'Code'), quality: measured(record) };
    if (textOf(record, 'Method') === 'FromBase' && textOf(record, 'SurveyMethod') === 'KeyedIn') references.push(read);
    else {
      points.push(read);
      pointRecords.push(hexId(id) ?? -1);
    }
  });
  // Presence only: the element's content is never looked at.
  return { points, records: pointRecords, references, without, projection: projectionOf(document), hasLogin: document.getElementsByTagName('MountPoint').length > 0, codeFile: codeFileOf(document) };
}

// A total station's point is `Fix` too, which says nothing of a solution: only a receiver's point has one.
function measured(record: Element | undefined): MeasuredQuality | null {
  if (record === undefined || !textOf(record, 'Method').startsWith('Gps')) return null;
  const precision = childOf(record, 'Precision');
  return qualityOf(/fix$/iu.test(textOf(record, 'SurveyMethod')), numberOf(precision, 'Horizontal'), numberOf(precision, 'Vertical'));
}

// A job that was given another system has a record for each: the last one counts.
function projectionOf(document: Document): JobProjection | null {
  const record = [...document.getElementsByTagName('ProjectionRecord')].at(-1);
  const falseEasting = numberOf(record, 'FalseEasting');
  const falseNorthing = numberOf(record, 'FalseNorthing');
  return falseEasting === null || falseNorthing === null ? null : { falseEasting, falseNorthing };
}

// A job starts without one, and has a record for each it was given afterwards: the last one counts.
function codeFileOf(document: Document): string | null {
  const names = [...document.getElementsByTagName('FeatureCodingRecord')].map((record) => textOf(record, 'SourceFilename').split(/[\\/]/u).at(-1)!);
  return names.filter((name) => name !== '').at(-1) ?? null;
}

/**
 * What the surveyor noted in the field, from a JobXML's own records (docs/mercator_field_notes_PRD.md D53): the same shape as a `.job`'s
 * (`readField`), by the id of each `PointRecord` (hexadecimal in the file). Null when the text is not well formed or is no JobXML.
 *
 * - **Attributes** are those of the point's own record; a point without gets those the file gives it among the reductions.
 * - **Notes** hang on the record that holds them: a point's, a station's, a target's, an antenna's or a scan's; a `NoteRecord` has no
 *   owner, so its notes are the job's own (`JOB_RECORD`). The note the export writes itself is left out (D47): it stands among the job's
 *   settings, right after its units or its coordinate system, in 106 of the archive's 106 files, and none of their 103 other notes does.
 * - **The time** is the record's `TimeStamp` (local), with the zone of the last `TimeZoneRecord` up to the point, else the job's own.
 */
export function readJobXmlField(text: string): JobField | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (document.getElementsByTagName('parsererror').length > 0 || root.localName !== 'JOBFile') return null;
  const fieldBook = childOf(root, 'FieldBook');
  const records = childrenOf(fieldBook, undefined);

  // The notes, by the id of the record they hang on.
  const notes = new Map<number, string[]>();
  for (const [i, record] of records.entries()) {
    if (record.localName === 'NoteRecord' && EXPORT_NOTE_AFTER.has(records[i - 1]?.localName ?? '')) continue;
    const own = childOf(record, 'Notes');
    if (own === undefined) continue;
    const owner = record.localName === 'NoteRecord' ? JOB_RECORD : hexId(record.getAttribute('ID'));
    if (owner === null) continue;
    const texts = childrenOf(own, 'Note').flatMap((note) => noteLines(note.textContent ?? ''));
    if (texts.length > 0) notes.set(owner, [...(notes.get(owner) ?? []), ...texts]);
  }

  const photographs = new Map<number, string[]>();
  for (const record of records.filter((r) => r.localName === 'MediaFileRecord')) {
    const point = hexId(textOf(record, 'RecordID'));
    const name = textOf(record, 'FileName').split(/[\\/]/u).at(-1) ?? '';
    if (point !== null && name !== '') photographs.set(point, [...(photographs.get(point) ?? []), name]);
  }

  const reduced = new Map<number, Element>();
  for (const point of childrenOf(childOf(root, 'Reductions'), 'Point')) {
    const id = hexId(textOf(point, 'ID'));
    if (id !== null) reduced.set(id, point);
  }

  // The zones as the job was given them, in the order of their records.
  const zones = records
    .filter((r) => r.localName === 'TimeZoneRecord')
    .flatMap((r) => {
      const id = hexId(r.getAttribute('ID'));
      const hours = numberOf(r, 'HoursToUTC');
      return id === null || hours === null ? [] : [{ id, minutes: Math.round(hours * 60) }];
    });
  const environment = numberOf(childOf(childOf(root, 'Environment'), 'TimeZone'), 'HoursToUTC');

  const points = new Map<number, PointField>();
  for (const record of records.filter((r) => r.localName === 'PointRecord')) {
    const id = hexId(record.getAttribute('ID'));
    if (id === null) continue;
    const own = attributesOf(record);
    const byReduction = own.length === 0 ? attributesOf(reduced.get(id)) : [];
    const zone = zones.filter((z) => z.id <= id).at(-1)?.minutes ?? (environment === null ? 0 : Math.round(environment * 60));
    points.set(id, {
      record: id,
      attributes: own.length > 0 ? own : byReduction,
      attributesByName: byReduction.length > 0,
      notes: notes.get(id) ?? [],
      measured: measuredOf(record.getAttribute('TimeStamp'), zone),
      gps: gpsOf(childOf(record, 'QualityControl1')),
      setOut: setOutOf(childOf(record, 'Stakeout')),
      photographs: photographs.get(id) ?? [],
    });
  }
  return { points, notes, unreadAttributes: 0 };
}

/**
 * Whether `later` holds every record of `earlier`, each by its kind, its id and its time: the same job, or the same measured further
 * (docs/mercator_field_notes_PRD.md D53, as S31 for a `.job`). The server keeps a JobXML written anew, so its bytes and its size say
 * nothing. False for a JobXML without records, and for text that isn't one.
 */
export function isJobXmlVersionOf(earlier: string, later: string): boolean {
  const before = fieldBookRecords(earlier);
  if (before === null || before.size === 0) return false;
  const after = fieldBookRecords(later);
  return after !== null && [...before].every((key) => after.has(key));
}

/** Each record of a JobXML's field book as `kind id time`; null for text that is no JobXML. */
function fieldBookRecords(text: string): Set<string> | null {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  const root = document.documentElement;
  if (document.getElementsByTagName('parsererror').length > 0 || root.localName !== 'JOBFile') return null;
  return new Set(childrenOf(childOf(root, 'FieldBook')).map((record) => `${record.localName} ${record.getAttribute('ID') ?? ''} ${record.getAttribute('TimeStamp') ?? ''}`));
}

/** The records the export's own note follows: the job's settings, before anything was measured. */
const EXPORT_NOTE_AFTER: ReadonlySet<string> = new Set(['UnitsRecord', 'CoordinateSystemRecord']);

/** The id of a record: hexadecimal in the file. */
function hexId(text: string | null | undefined): number | null {
  const trimmed = text?.trim() ?? '';
  return /^[0-9a-f]+$/iu.test(trimmed) ? parseInt(trimmed, 16) : null;
}

/** The attributes of the features of a point's record, or of its reduction: a number, a text, an item of a list, or a photograph. */
function attributesOf(point: Element | undefined): FieldAttribute[] {
  const out: FieldAttribute[] = [];
  for (const feature of childrenOf(childOf(point, 'Features'), 'Feature')) {
    const code = feature.getAttribute('Name') ?? '';
    for (const attribute of childrenOf(feature, 'Attribute')) {
      const name = textOf(attribute, 'Name');
      const value = textOf(attribute, 'Value');
      switch (textOf(attribute, 'Type')) {
        case 'Numeric':
          out.push({ code, name, kind: 'number', value: numberOf(attribute, 'Value') });
          break;
        case 'Text':
          out.push({ code, name, kind: 'text', value: value === '' ? null : value });
          break;
        case 'Menu':
          // The file writes "none" as the unsigned 65535, where the job has -1.
          out.push({ code, name, kind: 'list', value: value === '' ? null : value, item: itemOf(numberOf(attribute, 'ItemIndex')) });
          break;
        case 'Photo':
          out.push({ code, name, kind: 'photo', value: null });
          break;
      }
    }
  }
  return out;
}

const itemOf = (index: number | null): number => (index === null || index >= 0x8000 ? -1 : index);

/** A local time such as `2026-01-02T10:00:00`, as seconds since 1980-01-01 on the controller's clock (`FieldTime`). */
function measuredOf(stamp: string | null, zone: number): FieldTime | null {
  const [, y, mo, d, h, mi, s] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/u.exec(stamp ?? '') ?? [];
  if (y === undefined) return null;
  const local = (Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) - Date.UTC(1980, 0, 1)) / 1000;
  return Number.isFinite(local) ? { local, zone } : null;
}

const WEEK = 604800;

function gpsOf(quality: Element | undefined): FieldGps | null {
  if (quality === undefined) return null;
  const at = (name: string): number | null => {
    const time = childOf(quality, name);
    const [week, seconds] = [numberOf(time, 'GPSWeek'), numberOf(time, 'Seconds')];
    return week === null || seconds === null ? null : week * WEEK + seconds;
  };
  const [begin, end] = [at('StartTime'), at('EndTime')];
  return {
    pdop: numberOf(quality, 'PDOP'),
    gdop: numberOf(quality, 'GDOP'),
    hdop: numberOf(quality, 'HDOP'),
    vdop: numberOf(quality, 'VDOP'),
    rms: numberOf(quality, 'RMS'),
    satellites: numberOf(quality, 'NumberOfSatellites'),
    observed: begin === null || end === null || end < begin ? null : end - begin,
  };
}

function setOutOf(stakeout: Element | undefined): FieldSetOut | null {
  if (stakeout === undefined) return null;
  const grid = childOf(stakeout, 'GridDeltas');
  const along = childOf(stakeout, 'LinearDeltas');
  const design = childOf(stakeout, 'LineDesign');
  return {
    north: numberOf(grid, 'DeltaNorth'),
    east: numberOf(grid, 'DeltaEast'),
    height: numberOf(grid, 'DeltaElevation'),
    line:
      design === undefined
        ? null
        : {
            name: textOf(design, 'Name'),
            station: numberOf(design, 'Station'),
            length: numberOf(design, 'ElementLength'),
            sideways: numberOf(along, 'DeltaOffset'),
            height: numberOf(along, 'DeltaElevation'),
          },
  };
}

const childrenOf = (element: Element | undefined, name?: string): Element[] =>
  element === undefined ? [] : [...element.children].filter((child) => name === undefined || child.localName === name);
const childOf = (element: Element | undefined, name: string): Element | undefined => (element === undefined ? undefined : childrenOf(element, name)[0]);
const textOf = (element: Element | undefined, name: string): string => childOf(element, name)?.textContent.trim() ?? '';

function numberOf(element: Element | undefined, name: string): number | null {
  const text = textOf(element, name);
  const value = Number(text);
  return text === '' || !Number.isFinite(value) ? null : value;
}
