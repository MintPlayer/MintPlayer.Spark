import type { JobFrame, JobRefusal } from './job-frames';
import { nameAndCode, type PointClass } from './job-gps';
import { JobRecords, viewOf } from './job-records';
import { correctedReading, lambert72Scale, placeOf, type GridPlace, type GridScale, type RawReading, type ReadingSetup } from './job-station';

// The points of a Trimble `.job`'s total station (docs/mercator_surveying_PRD.md D33, D34, F15). The job holds the readings: the
// angles and the distance from a station, which stands on a known point. The points come out of the instrument's own computation,
// repeated (job-station.ts). It is only right when the station is right, and a wrong station gives every point measured from it a
// wrong place that looks as good as a right one. So each station has to stand the checks below, and a job that doesn't is refused whole.
// A station that the field gave nothing to check with is named instead.

export interface TotalStationPoint {
  /** The id of its record, which is its id in a JobXML. */
  readonly record: number;
  readonly number: string;
  readonly code: string;
  readonly codeCertain: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface TotalStation {
  /** The points that count: measured with the total station, or keyed in, in the order they were made. */
  readonly points: readonly TotalStationPoint[];
  /** The numbers of the keyed points that have no coordinates. */
  readonly withoutPosition: readonly string[];
  /**
   * The names of the stations without a shot back to a known point, so that nothing in the job confirms their direction. The first
   * station of a job in coordinates of its own is not one: it sets the direction those coordinates have.
   */
  readonly unchecked: readonly string[];
}

export type TotalStationResult = { readonly station: TotalStation; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly station?: undefined };

const refuse = (reason: JobRefusal['reason'], found: string): { readonly refusal: JobRefusal } => ({ refusal: { reason, found } });

/**
 * How far a station's shot back to its known point may miss it, in metres. Across the line it must be exact, because the circle was
 * set to that very direction. Along the line it is a measured distance: 15 mm in the job's own coordinates, and 60 mm on Lambert, whose
 * known points come from GPS and are centimetres apart from one another (S11, round 3: at 15 mm, 7,700 right points were refused).
 */
const ACROSS = 0.002;
const ALONG_PLAIN = 0.015;
const ALONG_LAMBERT = 0.06;
/** How far the instrument's own residual of the shot back (record 0x5c) may differ from ours: it checks the station's place (round 4). */
const RESIDUAL = 0.002;
/** The positions that two ways of finding a station's point may differ by before the name is called ambiguous. */
const SAME_PLACE = 0.001;

interface Entry {
  readonly seq: number;
  readonly index: number;
  readonly name: string;
  readonly klass: PointClass;
  readonly deleted: boolean;
  position: GridPlace | null;
  /** A point as the JobXML counts it: a shot back to a name that has a point is not one. */
  counts: boolean;
}

interface Station {
  readonly frame: JobFrame;
  readonly name: string;
  position: GridPlace;
  /** Whether every way of finding its point gives the same place. */
  certain: boolean;
  /** Its shots back to a known point, to be checked once every place is known. */
  readonly backSights: Entry[];
}

/**
 * The points of the total station in a job whose system was checked. `places` holds the GPS points' places on the grid, by record
 * (null for one outside NGI's grid); `lambert` says the job is on Lambert 72, which scales the distances and brings them to sea level.
 */
export function readTotalStation(records: JobRecords, lambert: boolean, places: ReadonlyMap<number, GridPlace | null>): TotalStationResult {
  const grid: GridScale | null = lambert ? lambert72Scale() : null;
  const byName = new Map<string, Entry[]>();
  const stations = new Map<number, Station>();
  const points: TotalStationPoint[] = [];
  const withoutPosition: string[] = [];
  const features = new Map<number, number>();
  for (const frame of records.frames) if (frame.type === 0xd1) features.set(frame.owner, (features.get(frame.owner) ?? 0) + 1);
  const made = (entry: Entry, naming: { readonly code: string; readonly certain: boolean }, place: GridPlace): void => {
    points.push({ record: entry.seq, number: entry.name, code: naming.code, codeCertain: naming.certain && (features.get(entry.seq) ?? 0) === 1, x: place.x, y: place.y, z: place.z });
  };

  for (const record of records.points()) {
    const deleted = records.deleted.has(record.seq);
    const naming = nameAndCode(record.body);
    if (naming === null) {
      if (deleted) continue;
      return refuse('broken', 'name');
    }
    const entry: Entry = { seq: record.seq, index: record.index, name: naming.name, klass: naming.klass, deleted, position: null, counts: false };
    const list = byName.get(entry.name);
    if (list === undefined) byName.set(entry.name, [entry]);
    else list.push(entry);

    if (records.at(record.seq + 1, 0x08) !== undefined || records.at(record.seq + 1, 0x0f) !== undefined) {
      entry.position = places.get(record.seq) ?? null;
      entry.counts = !deleted;
      continue;
    }
    const keyed = records.at(record.seq + 1, 0x11);
    if (keyed !== undefined) {
      // Coordinates typed in or copied: north, east and height. A free station's result is stored the same way, with its errors after.
      if (records.at(record.seq + 2, 0x78) !== undefined) {
        if (deleted) continue;
        return refuse('freeStation', entry.name);
      }
      if (keyed.body.length !== 25) return refuse('broken', entry.name);
      const view = viewOf(keyed);
      const [north, east, height] = [view.getFloat64(1, true), view.getFloat64(9, true), view.getFloat64(17, true)];
      if (deleted) continue;
      entry.counts = true;
      // The record's "not given" is a huge number.
      if (![north, east, height].every((value) => Number.isFinite(value) && Math.abs(value) < 1e8)) {
        withoutPosition.push(entry.name);
        continue;
      }
      entry.position = { x: east, y: north, z: height };
      made(entry, naming, entry.position);
      continue;
    }
    if (records.at(record.seq + 1, 0x16) !== undefined) continue;
    const reading = records.at(record.seq + 1, 0x15);
    if (reading === undefined) return refuse('noPosition', entry.name);
    if (deleted) continue;
    // A check or a shot back of a name that has a point is no point itself. A shot back of a name that has none is a new one; of a check
    // of such a name there is no real example (both real ones have a point), so that job is not read.
    const known = list !== undefined && list.some((other) => other !== entry && other.counts && !other.deleted);
    if (naming.klass === 'check') {
      if (known) continue;
      return refuse('unresolved', entry.name);
    }

    if (records.at(record.seq + 2, 0x89) !== undefined) return refuse('remoteObject', entry.name);
    const read = readingOf(records, record, reading, entry.name);
    if (read.refusal !== undefined) return { refusal: read.refusal };
    if (read.angleOnly) {
      // With a vertical angle it is a point the job has no position for; with a horizontal angle alone it is no point (38 of the 44).
      if (Number.isFinite(read.raw.zenith) && Math.abs(read.raw.zenith) < 1e300 && (naming.klass === 'normal' || !known)) withoutPosition.push(entry.name);
      continue;
    }
    const station = stationOf(records, read.stationFrame, byName, stations, entry);
    if (station.refusal !== undefined) return { refusal: station.refusal };
    const st = station.station;
    const reduced = correctedReading(read.raw, read.setup, read.isSx10);
    entry.position = placeOf(st.position, reduced, reduced.azimuthOffset, read.setup, grid);
    if (naming.klass === 'backSight') st.backSights.push(entry);
    entry.counts = naming.klass === 'normal' || !known;
    if (entry.counts) made(entry, naming, entry.position);
  }

  const all = [...stations.values()];
  const unchecked: string[] = [];
  for (const station of all) {
    const check = checkStation(records, station, byName, grid !== null ? ALONG_LAMBERT : ALONG_PLAIN);
    if (check === 'ambiguous') return refuse('stationAmbiguous', station.name);
    if (check === 'misses') return refuse('stationCheck', station.name);
    if (check === 'unchecked' && (lambert || station !== all[0]) && !unchecked.includes(station.name)) unchecked.push(station.name);
  }
  points.sort((a, b) => a.record - b.record);
  return { station: { points, withoutPosition, unchecked } };
}

interface ReadingOf {
  readonly raw: RawReading;
  readonly setup: ReadingSetup;
  readonly stationFrame: JobFrame;
  readonly isSx10: boolean;
  readonly angleOnly: boolean;
  readonly refusal?: undefined;
}

/** A reading's numbers and the records it refers to. Anything that is not where and what every real one is, is not read. */
function readingOf(records: JobRecords, point: JobFrame, reading: JobFrame, name: string): ReadingOf | { readonly refusal: JobRefusal; readonly angleOnly?: undefined } {
  const unresolved = { refusal: { reason: 'unresolved', found: name } } as const;
  if (reading.body.length !== 67) return unresolved;
  const view = viewOf(reading);
  const [circle, zenith, distance] = [view.getFloat64(1, true), view.getFloat64(9, true), view.getFloat64(17, true)];
  const face = reading.body[25];
  const stationId = view.getUint32(53, true);
  const targetId = records.retargets.get(point.seq) ?? view.getUint32(57, true);
  const backBearingId = view.getUint32(61, true);
  const station = records.at(stationId, 0x1d);
  const target = records.at(targetId, 0x87);
  if (station === undefined || target === undefined || records.at(backBearingId, 0x1b) === undefined || (face !== 1 && face !== 2)) return unresolved;
  const filler = { raw: { circle, zenith, distance, face } as RawReading };
  // A reading with no distance is angles only: it makes no point.
  if (!Number.isFinite(distance) || distance <= 0 || distance >= 1e300) {
    return { ...filler, setup: { instrumentHeight: 0, targetHeight: 0, prismConstant: 0, ppm: 0, refraction: 0 }, stationFrame: station, isSx10: false, angleOnly: true };
  }
  const details = stationDetails(records, station);
  const targetBody = target.body;
  let second = 1;
  let zeros = 0;
  while (zeros < 2 && second < targetBody.length) {
    if (targetBody[second] === 0) zeros++;
    if (zeros < 2) second++;
  }
  if (details === null || zeros < 2 || targetBody.length < second + 40) return unresolved;
  const targetView = viewOf(target);
  const targetHeight = targetView.getFloat64(second + 2, true);
  const prismConstant = targetView.getFloat64(second + 32, true);
  const setup: ReadingSetup = { instrumentHeight: details.instrumentHeight, targetHeight, prismConstant, ppm: details.ppm, refraction: details.refraction };
  const values = [circle, zenith, distance, targetHeight, prismConstant, setup.instrumentHeight, setup.ppm, setup.refraction];
  // Plausible: a prism's height and the instrument's are metres, and the SX10 measures a few kilometres at the most.
  if (!values.every(Number.isFinite) || Math.abs(targetHeight) > 50 || Math.abs(setup.instrumentHeight) > 50 || distance > 5000) return unresolved;
  if (details.model !== 'SX10') return { refusal: { reason: 'instrument', found: details.name } };
  return { raw: filler.raw, setup, stationFrame: station, isSx10: true, angleOnly: false };
}

interface StationDetails {
  readonly name: string;
  readonly kind: number;
  readonly instrumentHeight: number;
  readonly ppm: number;
  readonly refraction: number;
  /** 'SX10' when the instrument's record says so, which is the only one whose corrections are known. */
  readonly model: string;
}

/** A station record: its name, the instrument's height, and the records of the instrument and the weather it names. Null when it is not as every real one is. */
function stationDetails(records: JobRecords, station: JobFrame): StationDetails | null {
  const body = station.body;
  const end = body.indexOf(0, 1);
  if (body[0] !== 0 || end < 2) return null;
  const length = end - 1;
  if (body.length !== length + 64) return null;
  const view = viewOf(station);
  const name = String.fromCharCode(...body.subarray(1, end));
  const measured = view.getFloat64(2 + length, true);
  const horizontalOffset = view.getFloat64(12 + length, true);
  const verticalOffset = view.getFloat64(20 + length, true);
  // The station's scale factor is 1 in every real job: another is not repeated.
  if (view.getFloat64(46 + length, true) !== 1) return null;
  const weather = records.at(view.getUint32(32 + length, true), 0x1a);
  const instrument = records.at(view.getUint32(28 + length, true), 0x1c);
  if (weather === undefined || weather.body.length !== 37 || instrument === undefined) return null;
  if (!(measured >= Math.abs(horizontalOffset))) return null;
  const weatherView = viewOf(weather);
  const model = instrument.body.length >= 124 && instrument.body[123] === 0 ? String.fromCharCode(...instrument.body.subarray(119, 123)) : '';
  return {
    name,
    kind: body[body.length - 2],
    instrumentHeight: Math.sqrt(measured * measured - horizontalOffset * horizontalOffset) + verticalOffset,
    ppm: weatherView.getFloat64(17, true),
    refraction: weatherView.getFloat64(27, true),
    model,
  };
}

/** The station of a reading: where it stands, which is the position of the point of its name, or a refusal. */
function stationOf(
  records: JobRecords,
  frame: JobFrame,
  byName: ReadonlyMap<string, Entry[]>,
  stations: Map<number, Station>,
  reading: Entry,
): { readonly station: Station; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly station?: undefined } {
  const known = stations.get(frame.seq);
  if (known !== undefined) return { station: known };
  const details = stationDetails(records, frame);
  if (details === null) return refuse('unresolved', reading.name);
  // 1 is a station on a known point, 3 a free station (resection) and 8 a scan station: the type byte of every real station.
  if (details.kind === 3) return refuse('freeStation', details.name);
  if (details.kind === 8) return refuse('scanStation', details.name);
  if (details.kind !== 1) return refuse('unresolved', reading.name);
  // The point of that name made before the station record: a point that is not a shot back wins over one that is. The latest counts.
  const candidates = (byName.get(details.name) ?? []).filter((c) => c.index < frame.index && c.position !== null && c !== reading && !c.deleted);
  const normal = candidates.filter((c) => c.klass === 'normal');
  const picked = (normal.length > 0 ? normal : candidates).at(-1);
  if (picked === undefined || picked.position === null) return refuse('stationNoPoint', details.name);
  const place = picked.position;
  const others = [candidates.at(-1), candidates[0], normal[0], normal.at(-1)];
  const certain = others.every((c) => c === undefined || c.position === null || Math.hypot(c.position.x - place.x, c.position.y - place.y) < SAME_PLACE);
  const station: Station = { frame, name: details.name, position: place, certain, backSights: [] };
  stations.set(frame.seq, station);
  return { station };
}

/**
 * The check of a station (S11), which is what makes its points trustworthy:
 * - its shot back to the known point must land on it, 2 mm across the line and 15 mm (60 on Lambert) along it. That proves the
 *   orientation, which the back bearing record does not hold in 29 of 512 real setups;
 * - the instrument's own residual of that shot (0x5c) must be ours to 2 mm, which proves the station's place: a station on a shot back
 *   that was measured from 110 m was 24 mm off, with an orientation that was right;
 * - a station whose name matches points in different places is not trusted, not even when its shot back lands: that says little where
 *   the places are a few millimetres apart.
 *
 * Without a shot back there is no correction to the circle either, so the points are the instrument's own: 2,176 of them are in the
 * office's drawings at the same place and height, and no such station was found turned away from a drawing (S11, round 5). But nothing
 * in the job confirms the direction, so the station is named.
 */
function checkStation(records: JobRecords, station: Station, byName: ReadonlyMap<string, Entry[]>, along: number): 'right' | 'unchecked' | 'misses' | 'ambiguous' {
  if (!station.certain) return 'ambiguous';
  let passed = 0;
  for (const shot of station.backSights) {
    if (shot.position === null) continue;
    const known = (byName.get(shot.name) ?? []).filter((c) => c !== shot && c.position !== null && !c.deleted && c.index < station.frame.index).at(-1);
    if (known === undefined || known.position === null) continue;
    const from = station.position;
    const toKnown = [known.position.x - from.x, known.position.y - from.y];
    const length = Math.hypot(toKnown[0], toKnown[1]) || 1;
    const miss = [shot.position.x - known.position.x, shot.position.y - known.position.y];
    const radial = (miss[0] * toKnown[0] + miss[1] * toKnown[1]) / length;
    const lateral = (-miss[0] * toKnown[1] + miss[1] * toKnown[0]) / length;
    if (Math.abs(lateral) >= ACROSS || Math.abs(radial) >= along) return 'misses';
    passed++;
    const stored = records.at(shot.seq + 2, 0x5c);
    if (stored !== undefined && stored.body.length >= 25) {
      // The instrument stores the known point's distance minus the measured one: ours is the shot's grid distance and the known point's.
      const distance = viewOf(stored).getFloat64(9, true);
      const ours = Math.hypot(shot.position.x - from.x, shot.position.y - from.y) - length;
      if (Math.abs(distance + ours) >= RESIDUAL) return 'misses';
    }
  }
  return passed > 0 ? 'right' : 'unchecked';
}
