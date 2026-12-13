import type { FilePoint } from './file-points';
import { readJobFrames, type JobFrame, type JobRefusal } from './job-frames';
import { checkSystem, gpsOfRecords, type JobGps } from './job-gps';
import { JobRecords } from './job-records';
import type { JobXml } from './jobxml';
import type { GridPlace } from './job-station';
import { BELGIAN_LAMBERT_72_ORIGIN, BELGIAN_LAMBERT_72_RECORDS, CORRECTIONS_RECORD, PLAIN_RECORDS } from './job-system';
import { readTotalStation } from './job-total-station';

// A Trimble `.job` as the import of survey points takes it (docs/mercator_surveying_PRD.md D27, D33, D34): the one path from the bytes
// to the points. A job holds measurements, so there are two steps: the places of the GPS points on the grid come first, because a
// total station stands on them, and the total station's points are computed from there. A job that is not fully understood is refused
// whole, with what was found.

/** A place in the drawing's kind of coordinates, from degrees and a height above the ellipsoid; null outside NGI's grid. */
export type PlaceOnGrid = (longitude: number, latitude: number, height: number) => { readonly x: number; readonly y: number; readonly z: number | null } | null;

/** What the import takes of a job: a JobXML's points, and what the surveyor has to look at. */
export interface JobPoints extends JobXml {
  /** The numbers whose code may differ from the JobXML's. */
  readonly uncertainCodes: readonly string[];
  /** The total station's stations whose direction nothing in the job confirms. */
  readonly uncheckedStations: readonly string[];
}

export type JobPointsResult = { readonly job: JobPoints; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly job?: undefined };

export interface OpenedJob {
  /** Whether the job has GPS points, so that NGI's grids are needed to read it. */
  readonly needsGrid: boolean;
  /** The points, with the GPS ones placed by `place`. */
  read(place: PlaceOnGrid): JobPointsResult;
}

const refuse = (reason: JobRefusal['reason'], found: string): { readonly refusal: JobRefusal } => ({ refusal: { reason, found } });

const toHex = (body: Uint8Array): string => [...body.subarray(3)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * A `.job` checked as far as it goes without the grids, or why it is not read. The checks that don't need a place come first, so that
 * a refusal is the same whether the grids are there or not.
 */
export function openJob(bytes: Uint8Array): { readonly job: OpenedJob; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly job?: undefined } {
  const read = readJobFrames(bytes);
  if (read.refusal !== undefined) return { refusal: read.refusal };
  const records = new JobRecords(read.frames);
  const total = read.frames.some((frame) => frame.type === 0x15 || frame.type === 0x1d);
  const system = systemOf(read.frames, total);
  if (system.refusal !== undefined) return { refusal: system.refusal };
  const lambert = system.kind === 'lambert72';

  // A point that was renamed afterwards: the record that renames it doesn't say which point, so every name is in doubt (S11).
  for (const frame of read.frames) {
    if (frame.type !== 0xd0) continue;
    if (frame.body[1] === 0) return refuse('renamed', renamedTo(frame));
    // 2 is a note on a point, and no other kind occurs in a real job.
    if (frame.body[1] !== 2) return refuse('unknownRecord', '0xd0');
  }

  const gps = gpsOfRecords(records);
  if (gps.refusal !== undefined) return { refusal: gps.refusal };
  const hasGps = gps.job.points.length > 0 || gps.job.references.length > 0;
  if (!lambert && (hasGps || gps.job.deleted > 0)) return refuse('system', 'GPS');
  return {
    job: {
      needsGrid: hasGps,
      read: (place) => {
        const placed = placeGps(gps.job, place);
        const station = total ? readTotalStation(records, lambert, placed.places) : null;
        if (station?.refusal !== undefined) return { refusal: station.refusal };
        const items = [...placed.items, ...(station?.station.points ?? []).map((point) => ({ record: point.record, reference: false, point: { number: point.number, x: point.x, y: point.y, z: point.z, code: point.code, quality: null } }))];
        items.sort((a, b) => a.record - b.record);
        const points: FilePoint[] = [];
        const references: FilePoint[] = [];
        items.forEach((item, i) => {
          if (item.point !== null) (item.reference ? references : points).push({ line: i + 1, ...item.point });
        });
        const uncertain = [...gps.job.uncertainCodes, ...(station?.station.points ?? []).filter((point) => !point.codeCertain).map((point) => point.number)];
        return {
          job: {
            points,
            references,
            without: [...placed.without, ...(station?.station.withoutPosition ?? [])],
            projection: lambert ? BELGIAN_LAMBERT_72_ORIGIN : null,
            uncertainCodes: uncertain,
            uncheckedStations: station?.station.unchecked ?? [],
          },
        };
      },
    },
  };
}

/** The new name a rename record gives: what the surveyor will recognise. */
function renamedTo(frame: JobFrame): string {
  const end = frame.body.indexOf(0, 2);
  return String.fromCharCode(...frame.body.subarray(2, end < 0 ? frame.body.length : end));
}

/** The system a job names: Belgian Lambert 72 with NGI's grids, or the job's own plain one (scale 1), and nothing else. */
function systemOf(frames: readonly JobFrame[], total: boolean): { readonly kind: 'lambert72' | 'plain'; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly kind?: undefined } {
  const named = checkSystem(frames);
  const of = (type: number): JobFrame[] => frames.filter((frame) => frame.type === type);
  // With total station work, every record of the system has to be there once, as in every real job, and the corrections' too.
  const exact = (expected: Readonly<Record<number, string>>): boolean => Object.entries(expected).every(([type, hex]) => of(Number(type)).length === 1 && toHex(of(Number(type))[0].body) === hex);
  const corrections = (): boolean => of(0x29).length === 1 && toHex(of(0x29)[0].body) === CORRECTIONS_RECORD;
  if (named === null && (!total || (exact(BELGIAN_LAMBERT_72_RECORDS) && corrections()))) return { kind: 'lambert72' };
  if (total && exact(PLAIN_RECORDS) && corrections() && of(0x57).length === 0) return { kind: 'plain' };
  return refuse('system', named ?? 'corrections');
}

interface Placed {
  readonly record: number;
  readonly reference: boolean;
  /** Null for a point outside the grid. */
  readonly point: { readonly number: string; readonly x: number; readonly y: number; readonly z: number | null; readonly code: string; readonly quality: FilePoint['quality'] } | null;
}

/**
 * The GPS points through NGI's grids, as a JobXML's are: in the job's system, which is Belgian Lambert 72, with Ostend heights. A
 * point outside the grid, where the conversion would be 10 to 30 cm off, has no position and is named, as a JobXML's are. `places`
 * holds where each landed, by record, for the stations on them.
 */
function placeGps(gps: JobGps, place: PlaceOnGrid): { readonly items: readonly Placed[]; readonly without: readonly string[]; readonly places: ReadonlyMap<number, GridPlace | null> } {
  const all = [...gps.points.map((point) => ({ point, reference: false })), ...gps.references.map((point) => ({ point, reference: true }))];
  all.sort((a, b) => a.point.record - b.point.record);
  const places = new Map<number, GridPlace | null>();
  const without: string[] = [];
  const items = all.map(({ point, reference }): Placed => {
    const placed = place(point.longitude, point.latitude, point.height);
    places.set(point.record, placed === null || placed.z === null ? null : { x: placed.x, y: placed.y, z: placed.z });
    if (placed === null) {
      without.push(point.number);
      return { record: point.record, reference, point: null };
    }
    return { record: point.record, reference, point: { number: point.number, ...placed, code: point.code, quality: point.quality } };
  });
  return { items, without, places };
}
