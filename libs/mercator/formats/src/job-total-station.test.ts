import {
  antennaFrames,
  baseFrames,
  buildJob,
  correctionsFrame,
  freeStationResult,
  gpsFrames,
  instrumentFrame,
  keyedFrames,
  lambertTotalStationFrames,
  plainFrames,
  POINT_CLASS,
  readingFrames,
  renamingFrame,
  stationFrame,
  targetFrame,
  text,
  VERSION_2019,
  weatherFrame,
  type BuiltFrame,
} from './job-builder.testing';
import { openJob, type JobPointsResult, type PlaceOnGrid } from './job-points';
import { readJobGps } from './job-gps';
import { withOlderHeights } from './job-system';

// docs/mercator_surveying_PRD.md D33, D34, F15 and docs/mercator_survey_upload_PRD.md D8-D17: a total station's points are computed from
// its readings, and a station or a point that isn't sure is named. The jobs are built from invented values; the expected places are worked out here by the
// plain formulas, not by the code under test. The proof against real files is a local script that prints counts only.

const EARTH = 6371000;
const IDS = { station: 34, target: 32, backBearing: 33 };
/** Stands in for NGI's grids: near Lambert 72's coordinates of Brussels, with a geoid of 44 m. */
const place: PlaceOnGrid = (longitude, latitude, height) => ({ x: 150000 + (longitude - 4.35) * 70000, y: 170000 + (latitude - 50.8) * 111000, z: height - 44 });

const tools = (name = 'S1', kind = 1, scale = 1, model = 'SX10'): BuiltFrame[] => [
  weatherFrame(30, 0, 0.13),
  instrumentFrame(31, model),
  targetFrame(32, 1.5, 0),
  { type: 0x1b, seq: 33, body: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  stationFrame(34, name, 1.6, kind, 31, 30, scale),
];

/** A station on a known point at (170000, 150000), height 20, a back sight to a known point 100 m north and east, and its reading. */
const plain = (more: readonly BuiltFrame[] = [], kept: { readonly backSight?: boolean; readonly station?: string; readonly before?: readonly BuiltFrame[] } = {}): BuiltFrame[] => [
  ...plainFrames(),
  ...keyedFrames(100, 'S1', 170000, 150000, 20),
  ...keyedFrames(110, 'B1', 170100, 150100, 21),
  ...(kept.before ?? []),
  ...tools(kept.station ?? 'S1'),
  // The circle was set to the azimuth of the back sight: 45 degrees, to a point 100 m north and 100 m east.
  ...(kept.backSight === false ? [] : readingFrames(120, 'B1', Math.PI / 4, Math.PI / 2, Math.hypot(100, 100), IDS, POINT_CLASS.backSight)),
  ...more,
];

const read = (frames: readonly BuiltFrame[], gridPlace: PlaceOnGrid = place): JobPointsResult => {
  const opened = openJob(buildJob(frames));
  return opened.refusal !== undefined ? opened : opened.job.read(gridPlace);
};

/** The instrument height 1.6, the target 1.5 and the refraction 0.13: the plain formulas of a reading from a station at height 20. */
const expected = (circle: number, zenith: number, distance: number): { x: number; y: number; z: number } => {
  const flat = distance * Math.sin(zenith);
  return { x: 150000 + flat * Math.sin(circle), y: 170000 + flat * Math.cos(circle), z: 20 + 1.6 + distance * Math.cos(zenith) + (0.87 * flat * flat) / (2 * EARTH) - 1.5 };
};

describe('a total station job in the job\'s own coordinates', () => {
  it('computes the points of its readings from the station, the circle, the zenith angle and the distance', () => {
    const a = readingFrames(130, 'P1', Math.PI / 2, Math.PI / 2, 50, IDS);
    const b = readingFrames(140, 'P2', 0, (80 * Math.PI) / 180, 30, IDS);
    const { job, refusal } = read(plain([...a, ...b]));
    expect(refusal).toBeUndefined();
    // The keyed points are points too, and the shot back to a name that has a point is a check and not a new one.
    expect(job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'P1', 'P2']);
    const [first, second] = job!.points.slice(2);
    for (const [point, want] of [[first, expected(Math.PI / 2, Math.PI / 2, 50)], [second, expected(0, (80 * Math.PI) / 180, 30)]] as const) {
      expect(point.x).toBeCloseTo(want.x, 6);
      expect(point.y).toBeCloseTo(want.y, 6);
      expect(point.z).toBeCloseTo(want.z, 6);
    }
    expect([first.code, job!.projection, job!.without, job!.references]).toEqual(['tp', null, [], []]);
  });

  it('takes the other face as the same place: the circle half a turn on, and the zenith angle a whole turn minus the real one', () => {
    const zenith = (80 * Math.PI) / 180;
    const { job } = read(plain(readingFrames(130, 'P1', Math.PI / 3, zenith, 30, IDS)).concat(readingFrames(140, 'P2', Math.PI / 3 + Math.PI, 2 * Math.PI - zenith, 30, IDS, POINT_CLASS.normal, 2)));
    const [one, two] = job!.points.slice(2);
    expect(one.x).toBeCloseTo(two.x, 9);
    expect(one.y).toBeCloseTo(two.y, 9);
    expect(one.z).toBeCloseTo(two.z!, 9);
    expect(one.y).toBeCloseTo(expected(Math.PI / 3, zenith, 30).y, 6);
  });

  it('leaves out a point deleted in the field, and brings it back when the job says so', () => {
    const p1 = readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS);
    const gone: BuiltFrame = { type: 0xcd, seq: 150, owner: 130, body: [0, 0] };
    expect(read(plain([...p1, gone])).job!.points.map((p) => p.number)).toEqual(['S1', 'B1']);
    expect(read(plain([...p1, gone, { ...gone, seq: 151, body: [0, 1] }])).job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'P1']);
  });

  it('names keyed points that have no coordinates, which are not points', () => {
    const { job } = read(plain(keyedFrames(105, 'K1', 1e308, 1e308, 1e308)));
    expect(job!.without).toEqual(['K1']);
    expect(job!.points.map((p) => p.number)).toEqual(['S1', 'B1']);
  });

  it('does not name a record without coordinates when a record of that name has a place (a free station is stored twice)', () => {
    const twice = plain([...keyedFrames(140, 'K1', 1e308, 1e308, 1e308), ...keyedFrames(160, 'K1', 170010, 150010, 20)]);
    const { job } = read(twice);
    expect([job!.without, job!.points.map((p) => p.number)]).toEqual([[], ['S1', 'B1', 'K1']]);
    // Placed first and without coordinates after it is the same.
    expect(read(plain([...keyedFrames(140, 'K1', 170010, 150010, 20), ...keyedFrames(160, 'K1', 1e308, 1e308, 1e308)])).job!.without).toEqual([]);
  });

  it('still names a measurement without a position, also when a point of that name was placed', () => {
    const { job } = read(plain(readingFrames(130, 'S1', 1, Math.PI / 2, 20, { ...IDS, target: 99 })));
    expect(job!.without).toEqual(['S1']);
  });

  it('says that the job has a login to a correction service by its record, and never keeps what it holds', () => {
    const login: BuiltFrame = { type: 0x97, seq: 180, body: [0, ...text('LOGIN-SECRET')] };
    expect([read(plain()).job!.hasLogin, read(plain([login])).job!.hasLogin]).toEqual([false, true]);
  });

  it('takes a shot back to a name with no earlier point as a new point', () => {
    const unknown = plain([], { backSight: false }).concat(readingFrames(120, 'N1', Math.PI / 4, Math.PI / 2, 50, IDS, POINT_CLASS.backSight));
    expect(read(unknown).job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'N1']);
  });

  it('takes a check of a point as no point, and names one of a name that has no point', () => {
    const check = (seq: number, name: string): BuiltFrame[] => readingFrames(seq, name, 1, Math.PI / 2, 20, IDS, POINT_CLASS.check);
    const p1 = readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS);
    expect(read(plain([...p1, ...check(140, 'P1')])).job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'P1']);
    expect(read(plain([...p1, ...check(140, 'P2')])).job!.without).toEqual(['P2']);
  });

  it("reads the name behind a code's attribute, also when that looks like the mark that follows a name", () => {
    const p1 = readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS);
    // One word, its attribute 'E51' and zeros, the name, and the tag: the attribute's end has the shape of a tag.
    const body = [0, 1, 0, 0, 0, 0, ...text('TP'), 0, 1, 0, 0, 0, 2, 0, ...text('KLEUR'), 0, 0, 0, ...text('E51'), 0, 0, 0, 0, 0, ...text('812'), 0, 0x46, 0x31, 0x27, 0, 0x03, 0, 0x04, 0, 0, 0, 0];
    const { job } = read(plain([{ ...p1[0], body }, ...p1.slice(1)]));
    expect(job!.points.map((p) => [p.number, p.doubts])).toEqual([['S1', undefined], ['B1', undefined], ['812', ['code']]]);
  });

  it('names a station without a shot back to a known point, but not the first one, which sets the direction itself', () => {
    const second = [stationFrame(35, 'B1', 1.6, 1, 31, 30), ...readingFrames(130, 'P1', 1, Math.PI / 2, 20, { ...IDS, station: 35 })];
    const first = readingFrames(120, 'P0', 1, Math.PI / 2, 20, IDS);
    expect(read(plain(first, { backSight: false })).job!.stations).toEqual([]);
    expect(read(plain([...first, ...second], { backSight: false })).job!.stations).toEqual([{ name: 'B1', kind: 'unchecked', miss: null, nail: null, points: 1 }]);
    const back = readingFrames(140, 'S1', (5 * Math.PI) / 4, Math.PI / 2, Math.hypot(100, 100), { ...IDS, station: 35 }, POINT_CLASS.backSight);
    expect(read(plain([...first, ...second, ...back], { backSight: false })).job!.stations).toEqual([]);
  });

  it('counts the angles-only point with a vertical angle among the points the job has no position for', () => {
    const angles = readingFrames(130, 'A1', 1, 1.5, 1e308, IDS);
    const { job } = read(plain(angles));
    expect(job!.without).toEqual(['A1']);
    expect(job!.points.map((p) => p.number)).toEqual(['S1', 'B1']);
  });

  it('does not trust a code whose feature was edited', () => {
    const edited: BuiltFrame = { type: 0xd1, seq: 133, owner: 130, body: [0, 1] };
    const { job } = read(plain([...readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS), edited]));
    expect(job!.points.map((p) => p.doubts)).toEqual([undefined, undefined, ['code']]);
  });
});

describe('the stations of a job', () => {
  const p1 = (ids = IDS): BuiltFrame[] => readingFrames(130, 'P1', 1, Math.PI / 2, 20, ids);
  const numbers = (frames: readonly BuiltFrame[]): string[] => read(frames).job!.points.map((p) => p.number);
  const sight = (turn: number, extra = 0): BuiltFrame[] => readingFrames(120, 'B1', Math.PI / 4 + turn, Math.PI / 2, Math.hypot(100, 100) + extra, IDS, POINT_CLASS.backSight);

  it('is confirmed by a shot back within 5 mm, named with its difference up to 10 cm, and has no points beyond that', () => {
    const stations = (turn: number, extra = 0) => read(plain([...sight(turn, extra), ...p1()], { backSight: false })).job!;
    // At 141 m, 0.00003 rad is 4 mm and 0.0001 rad is 14 mm.
    expect(stations(0.00003).stations).toEqual([]);
    expect(stations(0.0001).stations).toEqual([{ name: 'S1', kind: 'near', miss: expect.closeTo(0.0141, 4), nail: 'B1', points: 1 }]);
    expect(stations(0, 0.02).stations).toEqual([{ name: 'S1', kind: 'near', miss: expect.closeTo(0.02, 4), nail: 'B1', points: 1 }]);
    expect(stations(0.0001).points.map((p) => [p.number, p.doubts])).toEqual([['S1', undefined], ['B1', undefined], ['P1', undefined]]);
    const far = stations(0.002);
    expect([far.points.map((p) => p.number), far.without, far.stations]).toEqual([['S1', 'B1'], ['P1'], [{ name: 'S1', kind: 'far', miss: expect.closeTo(0.283, 2), nail: 'B1', points: 1 }]]);
  });

  it('ties the station to the nail it stood on and to the nails it shot, for the adjustment (D37)', () => {
    const { job } = read(plain([...sight(0.00003), ...p1()]));
    expect(job!.ties.map(({ kind, from }) => [kind, from])).toEqual([
      ['on', null],
      ['shot', null],
    ]);
    const [on, shot] = job!.ties;
    expect(on.seen).toEqual(on.at);
    // At 141 m, 0.00003 rad is 4 mm.
    expect(Math.hypot(shot.seen.x - shot.at.x, shot.seen.y - shot.at.y)).toBeCloseTo(0.0042, 4);
    expect(job!.stationPlaces[0].precision).toEqual({ distance: 0.001, ppm: 1.5, centring: 0.003, angle: Math.PI / 648_000 });
  });

  it('moves a station by its own correction, and what it measured with it (D37)', () => {
    const frames = plain([...sight(0), ...p1()]);
    const before = read(frames).job!;
    const opened = openJob(buildJob(frames));
    const after = opened.job!.read(place, [{ kind: 'station', station: 34, shift: { x: 0.01, y: 0, z: 0.02 }, turn: 0 }]).job!;
    const [was, now] = [before.stationPlaces[0].place!, after.stationPlaces[0].place!];
    expect([now.x - was.x, now.y - was.y, now.z! - was.z!].map((d) => Number(d.toFixed(9)))).toEqual([0.01, 0, 0.02]);
    expect(after.points.at(-1)!.z! - before.points.at(-1)!.z!).toBeCloseTo(0.02, 9);
    // Its circle was turned to its aim from where it stood: from 10 mm further east, the bearing to B1, 141 m north-east, is 0.00005 rad less.
    expect(after.stationPlaces[0].turn - before.stationPlaces[0].turn).toBeCloseTo(-0.01 / Math.hypot(100, 100) / Math.SQRT2, 7);
  });

  it('marks the points of a station on a name that two nails have, when no shot says which', () => {
    const two = { before: keyedFrames(105, 'S1', 170030, 150000, 20) };
    const unsure = read(plain(p1(), { ...two, backSight: false })).job!;
    expect(unsure.stations).toEqual([{ name: 'S1', kind: 'twoNails', miss: null, nail: null, points: 1 }]);
    expect(unsure.points.map((p) => [p.number, p.doubts])).toEqual([['S1', undefined], ['S1', undefined], ['B1', undefined], ['P1', ['station']]]);
    // With the shot back it stood on the first one.
    const sure = read(plain(p1(), two)).job!;
    expect([sure.stations, sure.points.at(-1)!.doubts]).toEqual([[], undefined]);
    expect(sure.points.at(-1)!.y).toBeCloseTo(expected(1, Math.PI / 2, 20).y, 6);
  });

  it('names a station whose name no point has, and places it all the same when its shots show the nail', () => {
    const nowhere = read(plain(p1(), { station: 'Z9', backSight: false })).job!;
    expect([nowhere.without, nowhere.stations]).toEqual([['P1'], [{ name: 'Z9', kind: 'nowhere', miss: null, nail: null, points: 1 }]]);
    const shown = read(plain(p1(), { station: 'Z9' })).job!;
    expect([shown.without, shown.stations]).toEqual([[], []]);
    expect(shown.points.at(-1)!.x).toBeCloseTo(expected(1, Math.PI / 2, 20).x, 6);
  });

  it('stands on the nail that was there when it was set up, also when its record was stored again later', () => {
    // The instrument's height typed in again: the whole station is stored again, after a second S1 was measured.
    const again = [...p1(), ...keyedFrames(150, 'S1', 170500, 150500, 20), stationFrame(34, 'S1', 1.7, 1, 31, 30)];
    const { job } = read(plain(again));
    const point = job!.points.find((p) => p.number === 'P1')!;
    expect(point.x).toBeCloseTo(expected(1, Math.PI / 2, 20).x, 6);
    expect(point.z).toBeCloseTo(expected(1, Math.PI / 2, 20).z + 0.1, 6);
  });

  it('reads a station record that has more between its name and the rest', () => {
    const { job } = read(plain(p1()).map((f) => (f.type === 0x1d ? stationFrame(34, 'S1', 1.6, 1, 31, 30, 1, [0, 7, 7, 7]) : f)));
    expect(job!.points.at(-1)!.x).toBeCloseTo(expected(1, Math.PI / 2, 20).x, 6);
  });

  describe('a free station', () => {
    const FREE = { ...IDS, station: 35 };
    const at = { east: 150030, north: 170050 };
    const shot = (seq: number, name: string, east: number, north: number, klass: number = POINT_CLASS.backSight): BuiltFrame[] =>
      readingFrames(seq, name, Math.atan2(east - at.east, north - at.north), Math.PI / 2, Math.hypot(east - at.east, north - at.north), FREE, klass);
    const free = (...shots: readonly (readonly BuiltFrame[])[]): BuiltFrame[] =>
      plain([stationFrame(35, 'F1', 1.6, 3, 31, 30), ...shots.flat(), ...freeStationResult(300, 'F1', at.north, at.east, 20), ...shot(310, 'P9', 150040, 170060, POINT_CLASS.normal)]);

    it('stands where the instrument found it, which is a point of the job too', () => {
      const { job } = read(free(shot(200, 'S1', 150000, 170000), shot(210, 'B1', 150100, 170100)));
      expect(job!.stations).toEqual([]);
      expect(job!.points.slice(-2).map((p) => [p.number, p.x, p.y])).toEqual([
        ['F1', at.east, at.north],
        ['P9', expect.closeTo(150040, 6), expect.closeTo(170060, 6)],
      ]);
    });

    it('ties its shots to their nails as the instrument turned its circle, which they were shot without (D37)', () => {
      const turned = (seq: number, name: string, east: number, north: number): BuiltFrame[] =>
        readingFrames(seq, name, Math.atan2(east - at.east, north - at.north) + 0.3, Math.PI / 2, Math.hypot(east - at.east, north - at.north), FREE, POINT_CLASS.backSight);
      const { job } = read(free(turned(200, 'S1', 150000, 170000), turned(210, 'B1', 150100, 170100)));
      const ties = job!.ties.filter(({ station }) => station === 35);
      expect(ties.map(({ kind }) => kind)).toEqual(['resection', 'resection']);
      for (const { seen, at: nail } of ties) expect(Math.hypot(seen.x - nail.x, seen.y - nail.y)).toBeLessThan(1e-6);
    });

    it('is named when a single nail was shot', () => {
      const { job } = read(free(shot(200, 'S1', 150000, 170000)));
      expect(job!.stations).toEqual([{ name: 'F1', kind: 'unchecked', miss: expect.closeTo(0, 6), nail: 'S1', points: 1 }]);
      expect(job!.points.at(-1)!.number).toBe('P9');
    });

    it('has no points when the job has no place for it, nor has a station that scanned', () => {
      for (const kind of [3, 8]) {
        const { job } = read(plain([stationFrame(35, 'F1', 1.6, kind, 31, 30), ...shot(310, 'P9', 150040, 170060, POINT_CLASS.normal)]));
        expect([job!.without, job!.stations]).toEqual([['P9'], [{ name: 'F1', kind: 'nowhere', miss: null, nail: null, points: 1 }]]);
      }
    });
  });

  it('gives a renamed point its last name, and knows a station on it by the name it had', () => {
    const renamed = [renamingFrame(400, 100, 'N8'), renamingFrame(401, 100, 'N9')];
    const { job } = read(plain([...p1(), ...renamed]));
    expect([job!.points.map((p) => p.number), job!.stations]).toEqual([['N9', 'B1', 'P1'], []]);
    // The other kind of that record is a note on a point, and is not read.
    expect(numbers(plain([{ ...renamed[0], body: [0, 2, ...text('note'), 0] }]))).toEqual(['S1', 'B1']);
    expect(read(plain([{ ...renamed[0], body: [0, 7, 0] }])).refusal).toEqual({ reason: 'unknownRecord', found: '0xd0' });
    expect(read(plain([renamingFrame(400, 999, 'N8')])).refusal).toEqual({ reason: 'broken', found: 'renamed' });
  });
});

describe('a point that can not be computed', () => {
  const without = (frames: readonly BuiltFrame[]): readonly (readonly string[])[] => {
    const { job } = read(frames);
    return [job!.points.map((p) => p.number), job!.without];
  };
  const p1 = (ids = IDS, distance = 20): BuiltFrame[] => readingFrames(130, 'P1', 1, Math.PI / 2, distance, ids);

  it('is named when its target, station or back bearing is not in the job, and the others are read', () => {
    for (const ids of [{ ...IDS, target: 99 }, { ...IDS, station: 99 }, { ...IDS, backBearing: 99 }]) {
      expect(without(plain([...p1(ids), ...readingFrames(140, 'P2', 1, Math.PI / 2, 20, IDS)]))).toEqual([['S1', 'B1', 'P2'], ['P1']]);
    }
    expect(without(plain(p1(IDS, 7000)))).toEqual([['S1', 'B1'], ['P1']]);
    expect(without(plain(readingFrames(130, 'P1', 1, 1e308, 20, IDS)))).toEqual([['S1', 'B1'], ['P1']]);
    expect(without(plain(p1()).map((f) => (f.type === 0x1d ? stationFrame(34, 'S1', 1.6, 1, 31, 30, 1.0001) : f)))).toEqual([['S1', 'B1'], ['P1']]);
  });

  it('is named when it is a point on an object, made from a base point and an offset', () => {
    expect(without(plain([...p1(), { type: 0x89, seq: 132, body: [0, 1, 2, 3] }]))).toEqual([['S1', 'B1'], ['P1']]);
  });

  it('has its place but no height when the height of the prism was not filled in', () => {
    const { job } = read(plain(p1()).map((f) => (f.type === 0x87 ? targetFrame(32, 1e308, 0) : f)));
    const point = job!.points.at(-1)!;
    expect([point.number, point.z]).toEqual(['P1', null]);
    expect(point.x).toBeCloseTo(expected(1, Math.PI / 2, 20).x, 6);
  });

  it('finds the height of the prism whatever the target says of itself and whatever its number is', () => {
    // 33 real records have text before the name, or a number with other bytes: the height stands four bytes after the name all the same.
    for (const target of [targetFrame(32, 1.5, 0, 'Scanned 10:15\r\n'), targetFrame(32, 1.5, 0, '', [0, 0, 1]), targetFrame(32, 1.5, 0, '', [4, 0, 0])]) {
      const { job } = read(plain(p1()).map((f) => (f.type === 0x87 ? target : f)));
      expect(job!.points.at(-1)!.z).toBeCloseTo(expected(1, Math.PI / 2, 20).z, 6);
    }
  });

  it('is computed without a correction for the weather when the job does not give one, as the instrument does', () => {
    const { job } = read(plain(p1()).map((f) => (f.type === 0x1a ? weatherFrame(30, 1e308, 0.13) : f)));
    expect(job!.points.at(-1)!.x).toBeCloseTo(expected(1, Math.PI / 2, 20).x, 6);
  });
});

describe('what a total station job is refused for', () => {
  const refusal = (frames: readonly BuiltFrame[]) => read(frames).refusal;

  it('refuses readings of an instrument other than the SX10, whose corrections are known', () => {
    expect(refusal(plain().map((f) => (f.type === 0x1c ? instrumentFrame(31, 'S9') : f)))).toEqual({ reason: 'instrument', found: 'B1' });
  });

  it('refuses a system that is not exactly the plain one or Lambert 72, and one that has no corrections record', () => {
    expect(refusal(plain().filter((f) => f.type !== 0x29))?.reason).toBe('system');
    expect(refusal(plain().map((f) => (f.type === 0x24 ? { ...f, body: f.body.map((b, i) => (i === 5 ? b ^ 1 : b)) } : f)))?.reason).toBe('system');
    expect(refusal(plain().map((f) => (f.type === 0x29 ? { ...correctionsFrame(), body: [...f.body.slice(0, 10), 9, ...f.body.slice(11)] } : f)))?.reason).toBe('system');
  });

  // docs/mercator_trimble_files.md §3: what a job holds about a point that was set out, and what belongs to a new name.
  it('reads a job with setting out in it, and the points are the same', () => {
    const more: BuiltFrame[] = [0x34, 0x5e, 0x5f, 0x62].map((type, i) => ({ type, seq: 900 + i, body: [0, 1, 2, 3] }));
    expect(read(plain(more)).job!.points).toEqual(read(plain()).job!.points);
  });

  it('names the last code file the job was given (field data PRD D4)', () => {
    const codes = (seq: number, name: string): BuiltFrame => ({ type: 0x36, seq, body: [0, 1, 0, ...text('Library'), 0, 7, ...text(name), 0, 3] });
    expect(read(plain([codes(900, 'Old.fxl'), codes(901, 'Office 2.FXL')])).job!.codeFile).toBe('Office 2.FXL');
    expect(read(plain([codes(900, 'Office.fxl'), codes(901, '')])).job!.codeFile).toBe('Office.fxl');
    expect(read(plain()).job!.codeFile).toBeNull();
  });

  it('refuses a job with a record no real file has', () => {
    expect(refusal(plain([{ type: 0x5d, seq: 410, body: [0, 1] }]))).toEqual({ reason: 'unknownRecord', found: '0x5d' });
  });
});

describe('a job of the version of 2019', () => {
  it('is the same job with lower numbers for its later records: a deletion, a renaming and a feature', () => {
    const frames = plain([...readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS), ...readingFrames(140, 'P2', 2, Math.PI / 2, 20, IDS), { type: 0xcd, seq: 150, owner: 130, body: [0, 0] }, renamingFrame(151, 140, 'N2')]);
    const { job } = openJob(buildJob(frames, VERSION_2019)).job!.read(place);
    expect(job).toEqual(read(frames).job);
    expect(job!.points.map((p) => [p.number, p.doubts])).toEqual([['S1', undefined], ['B1', undefined], ['N2', undefined]]);
  });
});

const hexOf = (bytes: readonly number[]): string => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
const bytesOf = (hex: string): number[] => (hex.match(/../gu) ?? []).map((pair) => parseInt(pair, 16));

describe('a total station job on Lambert 72', () => {
  const RAD = Math.PI / 180;
  const survey = (more: readonly BuiltFrame[] = []): BuiltFrame[] => [
    ...lambertTotalStationFrames(),
    ...antennaFrames(80, 81, 1.5, 0.112),
    ...baseFrames(100, 'B1', 50.8 * RAD, 4.35 * RAD, 60),
    ...gpsFrames(110, '1', ['ml'], [0, 0, 0], 105, 81, [0.012, 0.02]),
    ...gpsFrames(120, '2', ['bd'], [60, -20, 40], 105, 81, [0.015, 0.03]),
    ...tools('1'),
    ...more,
  ];

  it('stands on a GPS point whose place on the grid comes from the caller, and scales the distance by the projection and sea level', () => {
    const gps = readJobGps(buildJob(survey())).job!.points;
    const [station, known] = gps.map((p) => place(p.longitude, p.latitude, p.height));
    const azimuth = Math.atan2(known!.x - station!.x, known!.y - station!.y);
    const distance = Math.hypot(known!.x - station!.x, known!.y - station!.y);
    const reading = readingFrames(130, 'P1', azimuth, Math.PI / 2, 80, IDS);
    const back = readingFrames(140, '2', azimuth, Math.PI / 2, distance, IDS, POINT_CLASS.backSight);
    const { job, refusal } = read(survey([...back, ...reading]));
    expect(refusal).toBeUndefined();
    expect(job!.projection).toEqual({ falseEasting: 150000.013, falseNorthing: 5400088.438 });
    expect(job!.points.map((p) => p.number)).toEqual(['1', '2', 'P1']);
    const shot = job!.points[2];
    const ground = Math.hypot(shot.x - station!.x, shot.y - station!.y);
    // 80 m of ground distance: Lambert 72's scale near Brussels is within 0.0002 of 1, sea level takes 16 m of 6371 km (2.5 ppm).
    expect(ground / 80).toBeGreaterThan(0.9997);
    expect(ground / 80).toBeLessThan(1.0001);
    expect(ground / 80).not.toBeCloseTo(1, 7);
    expect(Math.atan2(shot.x - station!.x, shot.y - station!.y)).toBeCloseTo(azimuth, 9);
    expect(shot.z).toBeCloseTo(station!.z! + 1.6 - 1.5 + (0.87 * 80 * 80) / (2 * EARTH), 6);
    expect(job!.stations).toEqual([]);
    // Without the shot back the point is the same, but nothing confirms the direction, not even for the first station.
    const alone = read(survey(reading)).job!;
    expect([alone.stations, alone.points[2].x, alone.points[2].y]).toEqual([[{ name: '1', kind: 'unchecked', miss: null, nail: null, points: 1 }], shot.x, shot.y]);
  });

  it('gives no place to the points of a station on a GPS point that is outside the grid', () => {
    const outside: PlaceOnGrid = (longitude, latitude, height) => (Math.abs(latitude - 50.8) < 1e-5 ? null : place(longitude, latitude, height));
    const { job } = read(survey(readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS)), outside);
    expect([job!.points.map((p) => p.number), job!.without]).toEqual([['2'], ['B1', '1', 'P1']]);
    expect(job!.stations).toEqual([{ name: '1', kind: 'nowhere', miss: null, nail: null, points: 1 }]);
  });

  it('names the GPS points of a job in coordinates of its own, which have no place in it, and needs no grid', () => {
    const mixed = plain([...antennaFrames(80, 81, 1.5, 0.112), ...baseFrames(200, 'G1', 50.8 * RAD, 4.35 * RAD, 60), ...gpsFrames(210, 'G2', ['ml'], [0, 0, 0], 205, 81, [0.012, 0.02])]);
    const opened = openJob(buildJob(mixed)).job!;
    expect(opened.needsGrid).toBe(false);
    const { job } = opened.read(place);
    expect([job!.points.map((p) => p.number), job!.without, job!.projection]).toEqual([['S1', 'B1'], ['G1', 'G2'], null]);
  });

  it('reads a job with the older height model, and says so', () => {
    const older = survey().map((frame) => (frame.type === 0x28 || frame.type === 0x57 ? { ...frame, body: [...frame.body.slice(0, 3), ...bytesOf(withOlderHeights(hexOf(frame.body.slice(3))))] } : frame));
    expect(older.filter((frame, i) => hexOf(frame.body) !== hexOf(survey()[i].body))).toHaveLength(2);
    const { job } = read(older);
    expect([job!.hasOlderHeights, read(survey()).job!.hasOlderHeights]).toEqual([true, false]);
    expect(job!.points).toEqual(read(survey()).job!.points);
  });
});
