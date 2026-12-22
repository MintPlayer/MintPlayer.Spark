import type { FilePoint, PointDoubt } from './file-points';
import { JobCorrections, type JobCorrection } from './job-corrections';
import { readField, type JobField } from './job-field';
import { readJobFrames, type JobFrame, type JobRefusal } from './job-frames';
import { checkSystem, gpsOfRecords, type JobGps } from './job-gps';
import { JobRecords, JOB_NAME, RENAMING } from './job-records';
import type { JobXml } from './jobxml';
import type { GridPlace } from './job-station';
import { readScans, type JobScan } from './job-scans';
import { BELGIAN_LAMBERT_72_ORIGIN, BELGIAN_LAMBERT_72_RECORDS, CORRECTIONS_RECORD, PLAIN_RECORDS, withOlderHeights } from './job-system';
import { readTotalStation, type GivenPoint, type JobPrism, type StationAim, type StationDoubt, type StationPlace, type StationTie, type TotalStationPoint } from './job-total-station';

// A Trimble `.job` as the import of survey points takes it (docs/mercator_surveying_PRD.md D27, D33, D34): the one path from the bytes
// to the points. A job holds measurements, so there are two steps: the places of the GPS points on the grid come first, because a
// total station stands on them, and the total station's points are computed from there. A job whose format or system is not understood is
// refused, with what was found. What concerns one point or one station is said of it, and the job is read (the survey upload's D10).

/** A place in the drawing's kind of coordinates, from degrees and a height above the ellipsoid; null outside NGI's grid. */
export type PlaceOnGrid = (longitude: number, latitude: number, height: number) => { readonly x: number; readonly y: number; readonly z: number | null } | null;

/** What the import takes of a job: a JobXML's points, and what the surveyor has to look at. */
export interface JobPoints extends JobXml {
  /** The total station's stations that nothing in the job confirms. */
  readonly stations: readonly StationDoubt[];
  /** Whether the job has the older height model HBG03: its own heights are about 2 cm above ours (the survey upload's F10). */
  readonly hasOlderHeights: boolean;
  /** The SX10's scans, whose points are in the files below `<job> Files` (docs/mercator_field_scans_PRD.md D24). */
  readonly scans: readonly JobScan[];
  /** How many scan records aren't as every real one is, and are left out. */
  readonly unreadableScans: number;
  /** Every station of the total station, with where it stood: what a scan needs to be placed. Empty for a list or a JobXML. */
  readonly stationPlaces: readonly StationPlace[];
  /** The id of each point's record in the job, in the order of `points`: what a correction moves is told by it. Empty for a list or a JobXML. */
  readonly records: readonly number[];
  /** The targets of the total station's readings, whose heights can be corrected (docs/mercator_field_scans_PRD.md D35). */
  readonly prisms: readonly JobPrism[];
  /** The points whose coordinates the job was given, typed in or by GPS: the nails whose coordinates a correction can change. */
  readonly given: readonly GivenPoint[];
  /** What ties the total station's stations to the nails (docs/mercator_field_scans_PRD.md D37). Empty for a list or a JobXML. */
  readonly ties: readonly StationTie[];
}

export type JobPointsResult = { readonly job: JobPoints; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly job?: undefined };

export interface OpenedJob {
  /** Whether the job has GPS points, so that NGI's grids are needed to read it. */
  readonly needsGrid: boolean;
  /**
   * The points, with the GPS ones placed by `place`, computed with `corrections` (docs/mercator_field_scans_PRD.md D33): without any, they
   * are the points of the Upload to the last bit.
   */
  read(place: PlaceOnGrid, corrections?: readonly JobCorrection[]): JobPointsResult;
  /**
   * What the surveyor noted in the field, by the record of each point (docs/mercator_field_notes_PRD.md D44 to D49): read once, on the
   * first call. It needs no place, and no correction changes it.
   */
  field(): JobField;
}

const refuse = (reason: JobRefusal['reason'], found: string): { readonly refusal: JobRefusal } => ({ refusal: { reason, found } });

const toHex = (body: Uint8Array): string => [...body.subarray(3)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * A `.job` checked as far as it goes without the grids, or why it is not read. The checks that don't need a place come first, so that
 * a refusal is the same whether the grids are there or not.
 */
export function openJob(bytes: Uint8Array): OpenedJobResult {
  const read = readJobFrames(bytes);
  return read.refusal !== undefined ? { refusal: read.refusal } : openJobFrames(read.frames);
}

export type OpenedJobResult = { readonly job: OpenedJob; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly job?: undefined };

/** `openJob` of a job's records as `readJobFrames` gives them. */
export function openJobFrames(frames: readonly JobFrame[]): OpenedJobResult {
  const records = new JobRecords(frames);
  const total = frames.some((frame) => frame.type === 0x15 || frame.type === 0x1d);
  const system = systemOf(frames, total);
  if (system.refusal !== undefined) return { refusal: system.refusal };
  const lambert = system.kind === 'lambert72';

  if (frames.some((frame) => frame.type === 0xd0 && frame.body[1] !== RENAMING && frame.body[1] !== JOB_NAME)) return refuse('unknownRecord', '0xd0');
  // A renaming belongs to a point in all 104 real cases. One that doesn't leaves the names in doubt, and the stations with them.
  const pointIds = new Set(records.points().map((point) => point.seq));
  if ([...records.renames.keys()].some((owner) => !pointIds.has(owner))) return refuse('broken', 'renamed');

  const gps = gpsOfRecords(records);
  if (gps.refusal !== undefined) return { refusal: gps.refusal };
  const hasGps = gps.job.points.length > 0 || gps.job.references.length > 0;
  const scans = readScans(records);
  let field: JobField | null = null;
  return {
    job: {
      needsGrid: hasGps && lambert,
      field: () => (field ??= readField(records)),
      read: (place, list = []) => {
        const corrections = list.length === 0 ? JobCorrections.none : new JobCorrections(list);
        // A job in coordinates of its own can hold a GPS position, copied from elsewhere: it has no place in them, in the JobXML neither.
        const placing = lambert ? place : () => null;
        const placed = placeGps(gps.job, placing, corrections);
        const scanned = scans.scans.map((scan) => scan.station);
        // A station turns with the nails the corrections move: by as much as the bearing to the nail of its shot back changes from the job
        // read without them (job-network.ts). Without a correction nothing is read twice, and nothing turns.
        let aims = new Map<number, StationAim>();
        if (list.length > 0) {
          const plain = readTotalStation(records, lambert, placeGps(gps.job, placing, JobCorrections.none).places, scanned);
          if (plain.refusal !== undefined) return { refusal: plain.refusal };
          aims = new Map(plain.station.placed.flatMap(({ record, aim }) => (aim === null ? [] : [[record, aim] as const])));
        }
        const { station, refusal } = readTotalStation(records, lambert, placed.places, scanned, corrections, aims);
        if (refusal !== undefined) return { refusal };
        const items = [...placed.items, ...station.points.map((point) => ({ record: point.record, reference: false, point: fromStation(point) }))];
        items.sort((a, b) => a.record - b.record);
        const points: FilePoint[] = [];
        const pointRecords: number[] = [];
        const references: FilePoint[] = [];
        items.forEach((item, i) => {
          if (item.point === null) return;
          if (item.reference) references.push({ line: i + 1, ...item.point });
          else {
            points.push({ line: i + 1, ...item.point });
            pointRecords.push(item.record);
          }
        });
        return {
          job: {
            points,
            references,
            without: [...placed.without, ...station.withoutPosition],
            projection: lambert ? BELGIAN_LAMBERT_72_ORIGIN : null,
            // The record of the login (0x97) is never read, only counted.
            hasLogin: frames.some((frame) => frame.type === 0x97),
            codeFile: codeFileOf(frames),
            stations: station.stations,
            hasOlderHeights: system.hasOlderHeights,
            scans: scans.scans,
            unreadableScans: scans.unreadable,
            stationPlaces: station.placed,
            records: pointRecords,
            prisms: station.prisms,
            given: station.given,
            ties: station.ties,
          },
        };
      },
    },
  };
}

/** A name that ends in `.fxl`, without its folders, and without the byte that can stand before it. */
// eslint-disable-next-line no-control-regex
const CODE_FILE = /([^\0-\x1f\\/]+\.fxl)\0/iu;

/** The code file the job names: the last one, for a job that was given another. The name is the only text of its record that ends so. */
function codeFileOf(frames: readonly JobFrame[]): string | null {
  const names = frames.filter(({ type }) => type === 0x36).map(({ body }) => CODE_FILE.exec(String.fromCharCode(...body))?.[1]);
  return names.filter((name) => name !== undefined).at(-1) ?? null;
}

/** What the surveyor has to look at, as a point holds it: nothing at all when there is nothing. */
const doubted = (doubts: readonly (PointDoubt | false)[]): { readonly doubts?: readonly PointDoubt[] } => {
  const found = doubts.filter((doubt) => doubt !== false);
  return found.length === 0 ? {} : { doubts: found };
};

const fromStation = (point: TotalStationPoint): Placed['point'] => ({
  number: point.number,
  x: point.x,
  y: point.y,
  z: point.z,
  code: point.code,
  quality: null,
  ...doubted([point.isDoubtful && 'station', !point.codeCertain && 'code']),
});

/** The system a job names: Belgian Lambert 72 with NGI's grids, or the job's own plain one (scale 1), and nothing else. */
function systemOf(frames: readonly JobFrame[], total: boolean): { readonly kind: 'lambert72' | 'plain'; readonly hasOlderHeights: boolean; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly kind?: undefined } {
  const named = checkSystem(frames);
  const of = (type: number): JobFrame[] => frames.filter((frame) => frame.type === type);
  // With total station work, every record of the system has to be there once, as in every real job, and the corrections' too.
  const bodyOf = (type: number): string => toHex(of(type)[0].body);
  const exact = (expected: Readonly<Record<number, string>>): boolean => Object.entries(expected).every(([type, hex]) => of(Number(type)).length === 1 && (bodyOf(Number(type)) === hex || bodyOf(Number(type)) === withOlderHeights(hex)));
  const corrections = (): boolean => of(0x29).length === 1 && toHex(of(0x29)[0].body) === CORRECTIONS_RECORD;
  if (named === null && (!total || (exact(BELGIAN_LAMBERT_72_RECORDS) && corrections()))) {
    return { kind: 'lambert72', hasOlderHeights: toHex(of(0x28).at(-1)!.body) !== BELGIAN_LAMBERT_72_RECORDS[0x28] };
  }
  if (exact(PLAIN_RECORDS) && corrections() && of(0x57).length === 0) return { kind: 'plain', hasOlderHeights: false };
  return refuse('system', named ?? 'corrections');
}

interface Placed {
  readonly record: number;
  readonly reference: boolean;
  /** Null for a point outside the grid. */
  readonly point: { readonly number: string; readonly x: number; readonly y: number; readonly z: number | null; readonly code: string; readonly quality: FilePoint['quality']; readonly doubts?: readonly PointDoubt[] } | null;
}

/**
 * The GPS points through NGI's grids, as a JobXML's are: in the job's system, which is Belgian Lambert 72, with Ostend heights. A
 * point outside the grid, where the conversion would be 10 to 30 cm off, has no position and is named, as a JobXML's are. `places`
 * holds where each landed, by record, for the stations on them. A nail whose place is corrected lies there instead.
 */
function placeGps(gps: JobGps, place: PlaceOnGrid, corrections: JobCorrections): { readonly items: readonly Placed[]; readonly without: readonly string[]; readonly places: ReadonlyMap<number, GridPlace | null> } {
  const all = [...gps.points.map((point) => ({ point, reference: false })), ...gps.references.map((point) => ({ point, reference: true }))];
  all.sort((a, b) => a.point.record - b.point.record);
  const places = new Map<number, GridPlace | null>();
  const without: string[] = gps.withoutPosition.map(({ number }) => number);
  const items = all.map(({ point, reference }): Placed => {
    const placed = corrections.nailPlace([point.number], place(point.longitude, point.latitude, point.height));
    places.set(point.record, placed);
    if (placed === null) {
      without.push(point.number);
      return { record: point.record, reference, point: null };
    }
    return { record: point.record, reference, point: { number: point.number, ...placed, code: point.code, quality: point.quality, ...doubted([!reference && point.isUnknownKind && 'kind', !point.codeCertain && 'code']) } };
  });
  return { items, without, places };
}
