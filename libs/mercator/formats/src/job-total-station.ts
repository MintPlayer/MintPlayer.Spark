import type { JobFrame, JobRefusal } from './job-frames';
import { nameAndCode, type PointNaming } from './job-gps';
import { solveNetwork, type NetworkAim, type NetworkPoint, type NetworkStation, type PlacedStation } from './job-network';
import { JobCorrections } from './job-corrections';
import { JobRecords, viewOf } from './job-records';
import { correctedReading, lambert72Scale, placeOf, type GridPlace, type GridScale, type RawReading, type ReadingSetup } from './job-station';

// The points of a Trimble `.job`'s total station (docs/mercator_surveying_PRD.md D33, D34, F15; docs/mercator_survey_upload_PRD.md
// D8-D17). The job holds the readings: the angles and the distance from a station. The points come out of the instrument's own
// computation, repeated (job-station.ts), from where the network of nails has the station (job-network.ts). A wrong station would give
// every point measured from it a wrong place that looks as good as a right one. So a station that nothing confirms is named, and a
// point that can't be placed is named too: neither refuses the job.

export interface TotalStationPoint {
  /** The id of its record, which is its id in a JobXML. */
  readonly record: number;
  readonly number: string;
  readonly code: string;
  readonly codeCertain: boolean;
  /** Whether its station's place is a guess between two nails of one name, or hangs on such a guess. */
  readonly isDoubtful: boolean;
  readonly x: number;
  readonly y: number;
  readonly z: number | null;
}

/** A station that nothing in the job confirms, with the points that were measured from it. */
export interface StationDoubt {
  readonly name: string;
  /**
   * - `near`: the nails it shot lie 5 mm to 10 cm off (`miss`);
   * - `unchecked`: it shot no nail with a known place;
   * - `twoNails`: two nails have its name, and no shot says which it was. Its points are doubtful;
   * - `far`: its nails lie more than 10 cm off, so its points have no position;
   * - `nowhere`: the job doesn't say where it stood, so its points have no position.
   */
  readonly kind: 'near' | 'unchecked' | 'twoNails' | 'far' | 'nowhere';
  /** In metres. */
  readonly miss: number | null;
  /** The known point that lies `miss` off; null when `miss` is. */
  readonly nail: string | null;
  readonly points: number;
}

/**
 * Where a station stood, as the network has it, and how its instrument was set up: a scan is placed from its station as a reading is
 * (docs/mercator_field_scans_PRD.md D21, D24).
 */
export interface StationPlace {
  /** The id of its record (`0x1d`), which its scans name. */
  readonly record: number;
  readonly name: string;
  /** Set up on a known point (`nail`), a resection (`free`), or another kind, whose place the job doesn't have (`other`). */
  readonly kind: 'nail' | 'free' | 'other';
  /** Where its nail is: the instrument stood `instrumentHeight` above it. Null when the network can't place it (`far`, `nowhere`). */
  readonly place: GridPlace | null;
  readonly state: PlacedStation['state'];
  /** Its place is a guess between two nails of one name, or hangs on one. */
  readonly isDoubtful: boolean;
  /** How far the nail that fits worst lies off, in metres; null when there is none. */
  readonly miss: number | null;
  readonly instrumentHeight: number;
  /** The coefficient of refraction its readings were computed with. */
  readonly refraction: number;
  /** The correction for the weather its readings got, in millionths. */
  readonly ppm: number;
  /** Nothing but scans was done from it: no reading names it. */
  readonly onlyScans: boolean;
  /** How precisely its instrument measures, as the job has it; null for another instrument than the SX10, whose angles aren't known (D37, S21). */
  readonly precision: InstrumentPrecision | null;
  /** The direction of its first shot back, in radians from north, clockwise, after its correction; null when it has none. */
  readonly bearingBack: number | null;
  /**
   * The nail of its first shot back (its record) and the bearing from its nail to it, as the instrument turned its circle; null without
   * either. Read without corrections, it is what the job is read again with (`readTotalStation`'s `aims`).
   */
  readonly aim: StationAim | null;
  /** How far its directions are turned by the corrections, its own and those that moved its nails, in radians: 0 without any. */
  readonly turn: number;
}

/**
 * How precisely an instrument measures (docs/mercator_field_scans_PRD.md D37, S21): what the adjustment weighs its readings by. The job keeps the
 * distance's, in metres and millionths of the distance, and how far a nail and a target can be off centre, in its instrument's record (`0x1c`)
 * as the controller's survey style had them; the angles' isn't kept, and is the SX10's sheet's: 1″.
 */
export interface InstrumentPrecision {
  readonly distance: number;
  readonly ppm: number;
  readonly centring: number;
  /** In radians. */
  readonly angle: number;
}

/** The SX10's angles, from its sheet: 1″ (S21). */
const SX10_ANGLE = Math.PI / 648_000;

/** A target of the readings, with the readings that used it (docs/mercator_field_scans_PRD.md D35): a prism's height is corrected for them. */
export interface JobPrism {
  /** The id of its record (`0x87`). */
  readonly record: number;
  readonly name: string;
  /** Its height above the point, as the job has it; null when it wasn't filled in. */
  readonly height: number | null;
  /** The ids of the points' records whose reading used it, a target given afterwards included. */
  readonly readings: readonly number[];
}

export interface TotalStation {
  /** The points that count: measured with the total station, or keyed in, in the order they were made. */
  readonly points: readonly TotalStationPoint[];
  /** The numbers of the points that have no place. */
  readonly withoutPosition: readonly string[];
  /** Each name and kind once. The first station of a job in coordinates of its own isn't here: it sets the direction they have. */
  readonly stations: readonly StationDoubt[];
  /** Every station, also one that only scanned, in the order they were set up. */
  readonly placed: readonly StationPlace[];
  /** The targets the readings used, in the order of their records. */
  readonly prisms: readonly JobPrism[];
  /** The points whose place was typed in or measured with GPS, each name once, after their corrections: the nails a correction can move. */
  readonly given: readonly GivenPoint[];
  /** What ties the placed stations to the nails, station by station in the order they were set up: what the adjustment weighs (D37). */
  readonly ties: readonly StationTie[];
}

/**
 * What ties a station to a nail in the adjustment (docs/mercator_field_scans_PRD.md D37): it was set up over it (`on`), shot it (`shot`, with
 * the record of the reading), shot it to find its own place as a free station (`resection`: before its circle had a direction, so the
 * directions of those shots have an orientation of their own), or turned its circle to it by its angles alone (`aim`, which says only the
 * direction). `seen` is where the station puts the nail, its own place for `on` and the nail's for `aim`; `at` is where the nail is. `from` is
 * the record of the station that measured the nail, null for one whose place the job was given: what a correction of that station moves along.
 */
export interface StationTie {
  readonly station: number;
  readonly kind: 'on' | 'shot' | 'resection' | 'aim';
  readonly shot: number | null;
  readonly nail: number;
  readonly seen: GridPlace;
  readonly at: GridPlace;
  readonly from: number | null;
}

/** A point whose coordinates the job was given (docs/mercator_field_scans_PRD.md D35): typed in, or measured with GPS. */
export interface GivenPoint {
  readonly name: string;
  readonly place: GridPlace;
}

export type TotalStationResult = { readonly station: TotalStation; readonly refusal?: undefined } | { readonly refusal: JobRefusal; readonly station?: undefined };

/** Coordinates beyond this are no place: the record's "not given" is a huge number, and a computation with one is another. */
const FURTHEST = 1e7;
const isGiven = (value: number): boolean => Number.isFinite(value) && Math.abs(value) < 1e8;
const isPlace = (place: GridPlace | null): place is GridPlace => place !== null && Number.isFinite(place.x) && Number.isFinite(place.y) && Math.abs(place.x) < FURTHEST && Math.abs(place.y) < FURTHEST;
/** A point turned counter-clockwise by `angle` about `centre`, at its own height. */
const turnedAbout = (centre: GridPlace, point: GridPlace, angle: number): GridPlace => {
  const [dx, dy] = [point.x - centre.x, point.y - centre.y];
  return { x: centre.x + Math.cos(angle) * dx - Math.sin(angle) * dy, y: centre.y + Math.sin(angle) * dx + Math.cos(angle) * dy, z: point.z };
};

/** A point of the job on its way through: what the network needs, and what the point itself says. */
interface Entry extends NetworkPoint {
  readonly record: number;
  readonly naming: PointNaming | null;
  /** A point as the JobXML counts it: a shot back to a name that has a point is not one. */
  readonly counts: boolean;
}

/** Where a station turned its circle to: the record of the nail, and the bearing to it in radians from north, clockwise. */
export interface StationAim {
  readonly bearing: number;
  readonly nail: number;
}

interface Station extends NetworkStation {
  readonly shots: Entry[];
  /** Set once every point is known: its nail is one of them. */
  aim?: NetworkAim | null;
  turnedTo?: string;
  /** The id of its record. */
  readonly record: number;
  readonly details: StationDetails;
  readonly onlyScans: boolean;
}

/**
 * The points of the total station in a job whose system was checked. `places` holds the GPS points' places on the grid, by record
 * (null for one outside NGI's grid); `lambert` says the job is on Lambert 72, which scales the distances and brings them to sea level.
 * `scanned` holds the ids of the stations the job's scans name: one that no reading names is placed all the same. `corrections` are those
 * that are on (docs/mercator_field_scans_PRD.md D33): the GPS points' places in `places` have theirs already. `aims` are the stations'
 * `aim`s in the job read without them, by record: a station whose nails the corrections move turns by as much as its aim changes.
 */
export function readTotalStation(
  records: JobRecords,
  lambert: boolean,
  places: ReadonlyMap<number, GridPlace | null>,
  scanned: readonly number[] = [],
  corrections = JobCorrections.none,
  aims: ReadonlyMap<number, StationAim> = new Map(),
): TotalStationResult {
  const grid: GridScale | null = lambert ? lambert72Scale() : null;
  const entries: Entry[] = [];
  const named = new Map<string, Entry[]>();
  const stations = new Map<number, Station>();
  const withoutReading: Entry[] = [];
  const free = freeStations(records, corrections);
  const features = new Map<number, number>();
  const prisms = new Map<number, { readonly frame: JobFrame; readonly readings: number[] }>();
  const bearingsBack = new Map<number, number>();
  /** The name of each station's first shot back, by its record. */
  const firstBack = new Map<number, string>();
  const turnedTo = (station: number, names: readonly string[]): void => {
    const name = names.at(-1);
    if (name !== undefined && !firstBack.has(station)) firstBack.set(station, name);
  };
  const setUp = (frame: JobFrame, details: StationDetails, onlyScans: boolean): Station => {
    const { name, kind } = details;
    // 1 is a station on a known point and 3 a free station (a resection). Of another kind, such as a scan's, the place is not known.
    const order = records.orderOf(frame);
    const shift = corrections.shift(frame.seq);
    return { record: frame.seq, details, onlyScans, order, name, free: kind === 1 ? null : { place: kind === 3 ? free(name, order) : null }, shots: [], ...(shift === undefined ? {} : { shift }) };
  };
  for (const frame of records.frames) if (frame.type === 0xd1) features.set(frame.owner, (features.get(frame.owner) ?? 0) + 1);

  for (const record of records.points()) {
    const naming = nameAndCode(record.body);
    const names = naming === null ? [] : [naming.name, ...(records.renames.get(record.seq) ?? [])];
    const isDeleted = records.deleted.has(record.seq);
    const klass = naming?.klass ?? 'normal';
    const keep = (more: Pick<Entry, 'given' | 'seen' | 'counts'>): Entry => {
      const entry: Entry = { record: record.seq, order: records.orderOf(record), names, naming, isDeleted, isNormal: klass === 'normal', ...more };
      entries.push(entry);
      for (const name of new Set(names)) named.set(name, [...(named.get(name) ?? []), entry]);
      return entry;
    };

    // The GPS points are job-gps.ts's: here they are only nails.
    if (records.at(record.seq + 1, 0x08) !== undefined || records.at(record.seq + 1, 0x0f) !== undefined) {
      keep({ given: places.get(record.seq) ?? null, seen: null, counts: false });
      continue;
    }
    const keyed = records.at(record.seq + 1, 0x11);
    if (keyed !== undefined) {
      keep({ given: corrections.nailPlace(names, placeTypedIn(keyed)), seen: null, counts: !isDeleted });
      continue;
    }
    // Angles only, which make no point.
    if (records.at(record.seq + 1, 0x16) !== undefined) continue;
    // A check or a shot back of a name that has a point is no point itself. A shot back of a name that has none is a new one.
    const hasPoint = names.some((name) => named.get(name)?.some((other) => other.counts || (other.given !== null && !other.isDeleted)));
    const counts = !isDeleted && (klass === 'normal' || !hasPoint);
    const reading = records.at(record.seq + 1, 0x15);
    // A point made from a base point and an offset on an object has a record of its own after the reading.
    const isOnObject = records.at(record.seq + 2, 0x89) !== undefined;
    const read = reading === undefined || isOnObject || klass === 'check' ? null : readingOf(records, record, reading, corrections);
    if (read === 'instrument') return { refusal: { reason: 'instrument', found: names.at(-1) ?? '' } };
    if (read === 'anglesOnly') {
      // A shot back of the angles alone checks nothing, and the instrument was turned to its nail all the same (36 of 696 real stations).
      if (klass === 'backSight' && !isDeleted && reading !== undefined) turnedTo(viewOf(reading).getUint32(53, true), names);
      // With a vertical angle it is a point the job has no position for; with a horizontal angle alone it is no point (38 of the 44).
      if (counts && reading !== undefined && Math.abs(viewOf(reading).getFloat64(9, true)) < 1e300) withoutReading.push(keep({ given: null, seen: null, counts: false }));
      continue;
    }
    if (read === null) {
      if (counts) withoutReading.push(keep({ given: null, seen: null, counts: false }));
      continue;
    }
    let station = stations.get(read.station.seq);
    if (station === undefined) {
      station = setUp(read.station, read.details, false);
      stations.set(read.station.seq, station);
    }
    const reduced = correctedReading(read.raw, read.setup, true);
    const direction = corrections.direction(read.station.seq, reduced.azimuthOffset);
    const entry = keep({ given: null, seen: { from: station, at: (from, turn) => placeOf(from, reduced, turn === 0 ? direction : direction + turn, read.setup, grid) }, counts });
    if (klass === 'backSight') {
      station.shots.push(entry);
      if (!isDeleted) turnedTo(station.record, names);
      if (!bearingsBack.has(station.record)) bearingsBack.set(station.record, direction);
    }
    const prism = prisms.get(read.target.seq) ?? { frame: read.target, readings: [] };
    prism.readings.push(record.seq);
    prisms.set(read.target.seq, prism);
  }
  // A station from which only scans were made has no reading that names it, and its scans need its place all the same. It shoots no nail,
  // so it changes no other station's place. Only the SX10's are known (docs/mercator_field_scans_PRD.md F13).
  for (const record of scanned) {
    const frame = stations.has(record) ? undefined : records.at(record, 0x1d);
    const details = frame === undefined ? null : stationDetails(records, frame, corrections);
    if (frame !== undefined && details !== null && details.model === 'SX10') stations.set(record, setUp(frame, details, true));
  }

  // A station on a nail turns with its nails, unless its bearing back was typed in: then that is its direction.
  const entryOf = new Map(entries.map((entry) => [entry.record, entry]));
  for (const station of stations.values()) {
    station.turnedTo = firstBack.get(station.record);
    const aim = station.details.kind === 1 && !corrections.isTurned(station.record) ? aims.get(station.record) : undefined;
    const nail = aim === undefined ? undefined : entryOf.get(aim.nail);
    station.aim = aim === undefined || nail === undefined ? null : { bearing: aim.bearing, nail };
  }
  const network = solveNetwork(entries, [...stations.values()]);
  const points: TotalStationPoint[] = [];
  const without = withoutReading.map(({ record, names }) => ({ record, number: names.at(-1) ?? '' }));
  const measured = new Map<NetworkStation, number>();
  // A free station is stored twice, the first time without coordinates. That record is not left out when its name has a place: the
  // later record holds it (#840). A measurement without a position stays named.
  const placedNames = new Set<string>();
  for (const entry of entries) if (entry.counts && isPlace(network.placeOf(entry))) placedNames.add(entry.names.at(-1) ?? '');
  for (const entry of entries) {
    if (!entry.counts) continue;
    const number = entry.names.at(-1) ?? '';
    const place = network.placeOf(entry);
    if (entry.seen !== null) measured.set(entry.seen.from, (measured.get(entry.seen.from) ?? 0) + 1);
    if (!isPlace(place)) {
      if (entry.seen === null && placedNames.has(number)) continue;
      without.push({ record: entry.record, number });
      continue;
    }
    // A reading has one feature record, and a second one when its code was changed. A point without a reading can have none.
    const featured = features.get(entry.record) ?? 0;
    points.push({
      record: entry.record,
      number,
      code: entry.naming?.code ?? '',
      codeCertain: entry.naming !== null && entry.naming.certain && (featured === 1 || (featured === 0 && entry.seen === null)),
      isDoubtful: entry.seen !== null && network.stations.get(entry.seen.from)!.isDoubtful,
      x: place.x,
      y: place.y,
      z: place.z,
    });
  }
  points.sort((a, b) => a.record - b.record);
  without.sort((a, b) => a.record - b.record);
  const placed = [...stations.values()].sort((a, b) => a.order - b.order).map((station): StationPlace => {
    const { state, place, miss, isDoubtful, aim, turn } = network.stations.get(station)!;
    const bearingBack = bearingsBack.get(station.record);
    const { kind, instrumentHeight, refraction, ppm } = station.details;
    return {
      record: station.record,
      name: station.name,
      kind: kind === 1 ? 'nail' : kind === 3 ? 'free' : 'other',
      place: isPlace(place) ? place : null,
      state,
      isDoubtful,
      miss,
      instrumentHeight,
      refraction,
      ppm,
      onlyScans: station.onlyScans,
      precision: station.details.precision,
      bearingBack: bearingBack === undefined ? null : turn === 0 ? bearingBack : bearingBack + turn,
      aim: aim === null ? null : { bearing: aim.bearing, nail: (aim.nail as Entry).record },
      turn: corrections.turn(station.record) + turn,
    };
  });
  const ties: StationTie[] = [];
  for (const station of [...stations.values()].sort((a, b) => a.order - b.order)) {
    const { place, nail, ties: shots, aim } = network.stations.get(station)!;
    if (!isPlace(place)) continue;
    const tie = (kind: StationTie['kind'], shot: NetworkPoint | null, point: NetworkPoint, seen: GridPlace | null): void => {
      const at = network.placeOf(point);
      if (!isPlace(at) || !isPlace(seen)) return;
      const from = point.seen === null ? null : (point.seen.from as Station).record;
      ties.push({ station: station.record, kind, shot: shot === null ? null : (shot as Entry).record, nail: (point as Entry).record, seen, at, from });
    };
    if (nail !== null) tie('on', null, nail, place);
    // A free station shot its nails before its circle had a direction (freeSights): its shots are turned by the mean of what their directions
    // miss, as near as the instrument turned its circle by them. The adjustment gives them an orientation of their own all the same.
    let turnFree = 0;
    if (station.free !== null) {
      let [sin, cos] = [0, 0];
      for (const { shot, nail: hit } of shots) {
        const [seen, at] = [network.placeOf(shot), network.placeOf(hit)];
        if (!isPlace(seen) || !isPlace(at)) continue;
        const missed = Math.atan2(at.y - place.y, at.x - place.x) - Math.atan2(seen.y - place.y, seen.x - place.x);
        [sin, cos] = [sin + Math.sin(missed), cos + Math.cos(missed)];
      }
      if (sin !== 0 || cos !== 0) turnFree = Math.atan2(sin, cos);
    }
    const kind = station.free === null ? 'shot' : 'resection';
    for (const { shot, nail: hit } of shots) {
      const seen = network.placeOf(shot);
      tie(kind, shot, hit, turnFree === 0 || !isPlace(seen) ? seen : turnedAbout(place, seen, turnFree));
    }
    if (aim !== null && !shots.some(({ nail: hit }) => hit === aim.nail)) {
      // The circle was turned to the nail, and further by the station's own correction (an aim has no bearing back typed in): where it sees it.
      const nailAt = network.placeOf(aim.nail);
      const own = corrections.turn(station.record);
      tie('aim', null, aim.nail, own === 0 || !isPlace(nailAt) ? nailAt : turnedAbout(place, nailAt, -own));
    }
  }
  const targets = [...prisms.values()]
    .sort((a, b) => a.frame.seq - b.frame.seq)
    .map(({ frame, readings }): JobPrism => ({ record: frame.seq, name: targetName(frame), height: prismOf(frame)?.height ?? null, readings }));
  // Each name once: a correction of a nail's coordinates moves every point of that name (JobCorrections.nailPlace).
  const given = new Map<string, GridPlace>();
  for (const entry of entries) {
    const name = entry.names.at(-1);
    if (entry.given !== null && !entry.isDeleted && name !== undefined && isPlace(entry.given) && !given.has(name)) given.set(name, entry.given);
  }
  return {
    station: {
      points,
      withoutPosition: without.map(({ number }) => number),
      stations: doubtsOf([...stations.values()], network.stations, measured, lambert),
      placed,
      prisms: targets,
      given: [...given].map(([name, place]) => ({ name, place })),
      ties,
    },
  };
}

/** The stations to name, each name and kind once. One that no point was measured from has nothing to say. */
function doubtsOf(stations: readonly Station[], placed: ReadonlyMap<NetworkStation, PlacedStation>, measured: ReadonlyMap<NetworkStation, number>, lambert: boolean): StationDoubt[] {
  const doubts = new Map<string, StationDoubt>();
  stations.forEach((station, i) => {
    const { state, miss, missNail, hasTwoNails } = placed.get(station)!;
    const points = measured.get(station) ?? 0;
    const isFirst = i === 0 && !lambert;
    if (points === 0 || state === 'confirmed' || (isFirst && state === 'unchecked' && !hasTwoNails)) return;
    const kind = hasTwoNails ? 'twoNails' : state;
    const before = doubts.get(`${kind} ${station.name}`);
    // Two stations of one name and kind merge: the larger miss, with its point.
    const keepBefore = before?.miss != null && (miss === null || before.miss >= miss);
    doubts.set(`${kind} ${station.name}`, {
      name: station.name,
      kind,
      miss: keepBefore ? before.miss : miss,
      nail: keepBefore ? before.nail : missNail,
      points: points + (before?.points ?? 0),
    });
  });
  return [...doubts.values()];
}

/** Coordinates that were typed in or copied: north, east and height. Null when the job has none, or not as every real one has them. */
function placeTypedIn(keyed: JobFrame): GridPlace | null {
  if (keyed.body.length !== 25) return null;
  const view = viewOf(keyed);
  const [north, east, height] = [view.getFloat64(1, true), view.getFloat64(9, true), view.getFloat64(17, true)];
  return isGiven(north) && isGiven(east) ? { x: east, y: north, z: isGiven(height) ? height : null } : null;
}

/**
 * Where the instrument found its free stations: coordinates as typed ones, with their errors in the record after (0x78). They are stored
 * once the shots to the nails are done, so a station's place is the first of its name after it. The circle was turned to the grid with
 * the same computation, so the readings have their directions as they are.
 */
function freeStations(records: JobRecords, corrections: JobCorrections): (name: string, after: number) => GridPlace | null {
  const results = records.points().flatMap((record) => {
    const keyed = records.at(record.seq + 1, 0x11);
    const naming = keyed === undefined || records.at(record.seq + 2, 0x78) === undefined ? null : nameAndCode(record.body);
    if (keyed === undefined || naming === null) return [];
    const names = [naming.name, ...(records.renames.get(record.seq) ?? [])];
    return [{ names, order: records.orderOf(record), place: corrections.nailPlace(names, placeTypedIn(keyed)) }];
  });
  return (name, after) => results.find((result) => result.order > after && result.names.includes(name))?.place ?? null;
}

interface ReadingOf {
  readonly raw: RawReading;
  readonly setup: ReadingSetup;
  readonly station: JobFrame;
  readonly details: StationDetails;
  readonly target: JobFrame;
}

/**
 * A reading's numbers and the records it refers to. Null when anything is not where and what every real one is: the point has no place
 * then. An instrument whose corrections are not known refuses the job, because every point would be a little wrong.
 */
function readingOf(records: JobRecords, point: JobFrame, reading: JobFrame, corrections: JobCorrections): ReadingOf | 'anglesOnly' | 'instrument' | null {
  if (reading.body.length !== 67) return null;
  const view = viewOf(reading);
  const [circle, zenith, distance] = [view.getFloat64(1, true), view.getFloat64(9, true), view.getFloat64(17, true)];
  if (!Number.isFinite(distance) || distance <= 0 || distance >= 1e300) return 'anglesOnly';
  const face = reading.body[25];
  const station = records.at(view.getUint32(53, true), 0x1d);
  const target = records.at(records.retargets.get(point.seq) ?? view.getUint32(57, true), 0x87);
  const hasBackBearing = records.at(view.getUint32(61, true), 0x1b) !== undefined;
  if (station === undefined || target === undefined || !hasBackBearing || (face !== 1 && face !== 2)) return null;
  const details = stationDetails(records, station, corrections);
  const prism = prismOf(target);
  if (details === null || prism === null) return null;
  // Plausible: angles are at most a turn or two, the instrument stands a few metres high, and the SX10 measures a few kilometres.
  if (!(Math.abs(circle) < 4 * Math.PI) || !(Math.abs(zenith) < 4 * Math.PI) || !(Math.abs(details.instrumentHeight) <= 50) || distance > 5000) return null;
  if (details.model !== 'SX10') return 'instrument';
  return {
    raw: { circle, zenith, distance, face },
    setup: { instrumentHeight: details.instrumentHeight, targetHeight: corrections.targetHeight(point.seq, prism.height), prismConstant: prism.constant, ppm: details.ppm, refraction: details.refraction },
    station,
    details,
    target,
  };
}

/** A target's name: the text after the instrument's own, each with its zero. */
function targetName(target: JobFrame): string {
  const first = target.body.indexOf(0);
  const end = first < 0 ? -1 : target.body.indexOf(0, first + 1);
  return end < 0 ? '' : String.fromCharCode(...target.body.subarray(first + 1, end));
}

/**
 * A target's record: what the instrument says of itself, which is empty for a prism, and the target's name, each with its zero. Then
 * three bytes and the height of the prism, which is null when it wasn't filled in, and 22 bytes after that its constant.
 */
function prismOf(target: JobFrame): { readonly height: number | null; readonly constant: number } | null {
  const { body } = target;
  const first = body.indexOf(0);
  const end = first < 0 ? -1 : body.indexOf(0, first + 1);
  if (end < 0 || body.length < end + 42) return null;
  const view = viewOf(target);
  const height = view.getFloat64(end + 4, true);
  const constant = view.getFloat64(end + 34, true);
  if (!isGiven(constant)) return null;
  return { height: Number.isFinite(height) && Math.abs(height) <= 50 ? height : null, constant };
}

interface StationDetails {
  readonly name: string;
  readonly kind: number;
  readonly instrumentHeight: number;
  readonly ppm: number;
  readonly refraction: number;
  /** 'SX10' when the instrument's record says so, which is the only one whose corrections are known. */
  readonly model: string;
  readonly precision: InstrumentPrecision | null;
}

/** How many bytes a station's record has after its name, in every real job. */
const STATION_TAIL = 64;

/**
 * A station record: its name, the instrument's height, and the records of the instrument and the weather it names. Everything after the
 * name stands at a fixed distance from the end: three real records have more before it. Null when it is not as every real one is. Its nail
 * and its height are those of its corrections, when it has any.
 */
function stationDetails(records: JobRecords, station: JobFrame, corrections: JobCorrections): StationDetails | null {
  const body = station.body;
  const end = body.indexOf(0, 1);
  const from = body[0] === 0 ? 1 : 0;
  const tail = body.length - STATION_TAIL;
  if (end <= from || tail < 1) return null;
  const view = viewOf(station);
  const name = String.fromCharCode(...body.subarray(from, end));
  const measured = view.getFloat64(2 + tail, true);
  const horizontalOffset = view.getFloat64(12 + tail, true);
  const verticalOffset = view.getFloat64(20 + tail, true);
  // The station's scale factor is 1 in every real job: another is not repeated.
  if (view.getFloat64(46 + tail, true) !== 1) return null;
  const weather = records.at(view.getUint32(32 + tail, true), 0x1a);
  const instrument = records.at(view.getUint32(28 + tail, true), 0x1c);
  if (weather === undefined || weather.body.length !== 37 || instrument === undefined) return null;
  if (!(measured >= Math.abs(horizontalOffset))) return null;
  const weatherView = viewOf(weather);
  const [ppm, refraction] = [weatherView.getFloat64(17, true), weatherView.getFloat64(27, true)];
  const model = instrument.body.length >= 124 && instrument.body[123] === 0 ? String.fromCharCode(...instrument.body.subarray(119, 123)) : '';
  return {
    name: corrections.nail(station.seq, name),
    kind: body[body.length - 2],
    instrumentHeight: corrections.instrumentHeight(station.seq, Math.sqrt(measured * measured - horizontalOffset * horizontalOffset) + verticalOffset),
    ppm: isGiven(ppm) ? ppm : 0,
    refraction: isGiven(refraction) ? refraction : 0,
    model,
    precision: model === 'SX10' ? precisionOf(instrument) : null,
  };
}

/**
 * The precision in an instrument's record: at 64, 72 and 88 in 972 of 973 real records whose JobXML has them, and all three in 5,916 of the
 * 5,920 records of every job (S21). Null when one isn't a plausible value.
 */
function precisionOf(instrument: JobFrame): InstrumentPrecision | null {
  if (instrument.body.length < 96) return null;
  const view = viewOf(instrument);
  const [distance, ppm, centring] = [view.getFloat64(64, true), view.getFloat64(72, true), view.getFloat64(88, true)];
  const plausible = distance > 0 && distance < 0.1 && ppm >= 0 && ppm < 100 && centring >= 0 && centring < 0.1;
  return plausible ? { distance, ppm, centring, angle: SX10_ANGLE } : null;
}
