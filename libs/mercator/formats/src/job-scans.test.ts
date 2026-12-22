import { describe, expect, it } from 'vitest';
import {
  buildJob,
  instrumentFrame,
  keyedFrames,
  plainFrames,
  POINT_CLASS,
  readingFrames,
  scanFrame,
  stationFrame,
  targetFrame,
  weatherFrame,
  type BuiltFrame,
} from './job-builder.testing';
import { openJob, type JobPoints, type PlaceOnGrid } from './job-points';
import { scanPlacer, scanStation, type ScanStation } from './job-scans';
import { lambert72Scale, linearScale, placeOf } from './job-station';
import type { StationPlace } from './job-total-station';

// docs/mercator_field_scans_PRD.md D24, F13: the SX10's scans out of a `.job`, and every station with its place, also one from which only
// scans were made. The jobs are built from invented values. The proof against the real jobs is a local script that prints counts only (S11).

const IDS = { station: 34, target: 32, backBearing: 33 };
const place: PlaceOnGrid = () => null;

/** A station S1 on a known point at (170000, 150000), height 20, with a shot back to B1, 100 m north and east. */
const job = (more: readonly BuiltFrame[] = []): BuiltFrame[] => [
  ...plainFrames(),
  ...keyedFrames(100, 'S1', 170000, 150000, 20),
  ...keyedFrames(110, 'B1', 170100, 150100, 21),
  weatherFrame(30, 12, 0.13),
  instrumentFrame(31),
  targetFrame(32, 1.5, 0),
  { type: 0x1b, seq: 33, body: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  stationFrame(34, 'S1', 1.6, 1, 31, 30),
  ...readingFrames(120, 'B1', Math.PI / 4, Math.PI / 2, Math.hypot(100, 100), IDS, POINT_CLASS.backSight),
  ...more,
];

const read = (frames: readonly BuiltFrame[]): JobPoints => {
  const opened = openJob(buildJob(frames));
  if (opened.refusal !== undefined) throw new Error(opened.refusal.reason);
  const result = opened.job.read(place);
  if (result.refusal !== undefined) throw new Error(result.refusal.reason);
  return result.job;
};

describe('the scans of a job', () => {
  it('reads each scan once, as it was done, with its file seen from the folder <job> Files', () => {
    const { scans, unreadableScans } = read(
      job([
        // Planned first, without a file; then done. The last one counts.
        scanFrame(400, 34, ''),
        scanFrame(400, 34, 'SdeDatabase.rwi\\Station1 Scan1.rwcx', { kind: 3, points: 5000, spacing: 0.0125, ppm: 2.5 }),
        scanFrame(410, 34, 'SdeDatabase.rwi\\Station1 Scan2.rwcx', { kind: 1, deleted: true, id: '{00000000-0000-0000-0000-000000000002}' }),
      ]),
    );
    expect(unreadableScans).toBe(0);
    expect(scans).toEqual([
      {
        record: 400,
        station: 34,
        kind: 'dome',
        file: 'SdeDatabase.rwi/Station1 Scan1.rwcx',
        id: '{00000000-0000-0000-0000-000000000001}',
        points: 5000,
        spacing: { horizontal: 0.0125, vertical: 0.0125 },
        ppm: 2.5,
        isDeleted: false,
        photographs: [],
      },
      {
        record: 410,
        station: 34,
        kind: 'part',
        file: 'SdeDatabase.rwi/Station1 Scan2.rwcx',
        id: '{00000000-0000-0000-0000-000000000002}',
        points: 1000,
        spacing: { horizontal: 0.025, vertical: 0.025 },
        ppm: 0,
        isDeleted: true,
        photographs: [],
      },
    ]);
  });

  it('leaves out a scan that was only planned', () => {
    expect(read(job([scanFrame(400, 34, '')])).scans).toEqual([]);
  });

  it('counts a scan record that is not as every real one is, and still reads the others', () => {
    const cut: BuiltFrame = { type: 0x8b, seq: 440, body: [0, 1, 2] };
    const unknownKind = scanFrame(450, 34, 'b.rwcx', { kind: 7 });
    const noPoints = scanFrame(460, 34, 'c.rwcx', { points: 0 });
    const { scans, unreadableScans } = read(job([scanFrame(400, 34, 'a.rwcx'), cut, unknownKind, noPoints]));
    expect(scans.map((scan) => scan.file)).toEqual(['a.rwcx']);
    expect(unreadableScans).toBe(3);
  });

  it('gives a job without scans none', () => {
    const { scans, unreadableScans } = read(job());
    expect([scans, unreadableScans]).toEqual([[], 0]);
  });
});

describe('the stations of a job, with their places', () => {
  it('gives a station that readings were made from its nail, its instrument and its weather', () => {
    expect(read(job()).stationPlaces).toEqual([
      { record: 34, name: 'S1', kind: 'nail', place: { x: 150000, y: 170000, z: 20 }, state: 'confirmed', isDoubtful: false, miss: expect.any(Number), instrumentHeight: 1.6, refraction: 0.13, ppm: 12, onlyScans: false, precision: { distance: 0.001, ppm: 1.5, centring: 0.003, angle: Math.PI / 648_000 }, bearingBack: Math.PI / 4, aim: { bearing: Math.PI / 4, nail: 110 }, turn: 0 },
    ]);
  });

  it('places a station on a nail from which only scans were made, and changes no point for it', () => {
    const scanOnly = [...keyedFrames(130, 'S2', 170050, 150050, 21), stationFrame(40, 'S2', 1.7, 1, 31, 30), scanFrame(420, 40, 'SdeDatabase.rwi\\Station2 Scan1.rwcx')];
    const before = read(job(keyedFrames(130, 'S2', 170050, 150050, 21)));
    const after = read(job(scanOnly));
    expect(after.stationPlaces.map(({ name, kind, place, state, instrumentHeight, onlyScans }) => ({ name, kind, place, state, instrumentHeight, onlyScans }))).toEqual([
      { name: 'S1', kind: 'nail', place: { x: 150000, y: 170000, z: 20 }, state: 'confirmed', instrumentHeight: 1.6, onlyScans: false },
      { name: 'S2', kind: 'nail', place: { x: 150050, y: 170050, z: 21 }, state: 'unchecked', instrumentHeight: 1.7, onlyScans: true },
    ]);
    expect(after.points).toEqual(before.points);
    expect(after.stations).toEqual(before.stations);
  });

  it('gives a station of another kind, which the job has no place for, without a place', () => {
    const { stationPlaces } = read(job([stationFrame(42, 'S3', 1.5, 8, 31, 30), scanFrame(430, 42, 'SdeDatabase.rwi\\Station3 Scan1.rwcx')]));
    expect(stationPlaces.find(({ record }) => record === 42)).toMatchObject({ name: 'S3', kind: 'other', place: null, state: 'nowhere', onlyScans: true });
  });

  it('gives no place for a scan whose station is not in the job, or is of an instrument whose corrections are not known', () => {
    const { scans, stationPlaces } = read(job([instrumentFrame(35, 'S7'), stationFrame(44, 'S4', 1.5, 1, 35, 30), scanFrame(470, 99, 'd.rwcx'), scanFrame(480, 44, 'e.rwcx')]));
    expect(scans.map((scan) => scan.station)).toEqual([99, 44]);
    expect(stationPlaces.map(({ record }) => record)).toEqual([34]);
  });
});

describe('the points of a scan, placed from its station', () => {
  const EARTH = 6371000;
  const station = (lambert: boolean): ScanStation => ({ record: 34, place: { x: 150000, y: 170000, z: 20 }, instrumentHeight: 1.6, refraction: 0.13, lambert });

  it('puts x east and y north of the station, and z above the instrument, with the bend of the earth', () => {
    const at = scanPlacer(station(false))(40, 30, 2);
    expect(at.x).toBeCloseTo(150040, 9);
    expect(at.y).toBeCloseTo(170030, 9);
    expect(at.z!).toBeCloseTo(20 + 1.6 + 2 + (0.87 * 50 * 50) / (2 * EARTH), 9);
    expect(scanPlacer(station(false))(0, 0, -1.6)).toEqual({ x: 150000, y: 170000, z: 20 });
  });

  it('puts a point where a reading to it would put it, on Lambert 72 too', () => {
    // A reading from the same station to the same point: 40 m east, 30 m north and 2 m up from the instrument's axis, a target height of 0.
    const [east, north, up] = [40, 30, 2];
    const flat = Math.hypot(east, north);
    const reading = { azimuthOffset: 0, zenith: Math.atan2(flat, up), distance: Math.hypot(flat, up), horizontalDistance: flat };
    const setup = { instrumentHeight: 1.6, targetHeight: 0, prismConstant: 0, ppm: 0, refraction: 0.13 };
    const read = placeOf(station(true).place, reading, Math.atan2(east, north), setup, lambert72Scale());
    const scanned = scanPlacer(station(true))(east, north, up);
    expect(Math.abs(scanned.x - read.x)).toBeLessThan(1e-7);
    expect(Math.abs(scanned.y - read.y)).toBeLessThan(1e-7);
    expect(Math.abs(scanned.z! - read.z!)).toBeLessThan(1e-9);
    // On Lambert 72 the scale and sea level shorten the line here: a reading and a scan see the same.
    expect(Math.hypot(scanned.x - 150000, scanned.y - 170000)).not.toBeCloseTo(50, 4);
  });

  it('makes the projection\'s scale linear round the station, off by less than 2e-9 within 300 m and 2e-8 within a kilometre', () => {
    const exact = lambert72Scale();
    for (const [north, east] of [[170000, 150000], [240000, 40000], [30000, 250000]])
      for (const [reach, bound] of [[300, 2e-9], [1000, 2e-8]]) {
        const linear = linearScale(exact, north, east);
        let worst = 0;
        for (let i = -10; i <= 10; i++)
          for (let j = -10; j <= 10; j++) worst = Math.max(worst, Math.abs(linear.scale(north + (reach * i) / 10, east + (reach * j) / 10) - exact.scale(north + (reach * i) / 10, east + (reach * j) / 10)));
        expect(worst).toBeLessThan(bound);
      }
  });

  it('places a scan only from a station with a place and a height', () => {
    const placed: StationPlace = { record: 34, name: 'S1', kind: 'nail', place: { x: 1, y: 2, z: 3 }, state: 'confirmed', isDoubtful: false, miss: null, instrumentHeight: 1.5, refraction: 0.142, ppm: 0, onlyScans: false, precision: null, bearingBack: null, aim: null, turn: 0 };
    expect(scanStation(placed, true)).toEqual({ record: 34, place: { x: 1, y: 2, z: 3 }, instrumentHeight: 1.5, refraction: 0.142, lambert: true });
    expect(scanStation({ ...placed, place: { x: 1, y: 2, z: null } }, true)).toBeNull();
    expect(scanStation({ ...placed, place: null, state: 'nowhere' }, false)).toBeNull();
  });
});
