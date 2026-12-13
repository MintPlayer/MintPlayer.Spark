import { antennaFrames, baseFrames, buildJob, correctionsFrame, gpsFrames, instrumentFrame, keyedFrames, lambertTotalStationFrames, plainFrames, POINT_CLASS, readingFrames, residualFrame, stationFrame, targetFrame, text, weatherFrame, type BuiltFrame } from './job-builder.testing';
import { openJob, type JobPointsResult, type PlaceOnGrid } from './job-points';
import { readJobGps } from './job-gps';

// docs/mercator_surveying_PRD.md D33, D34, F15: a total station's points are computed from its readings, and a job whose stations
// can't be shown to be right is refused whole. The jobs are built from invented values; the expected places are worked out here by the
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

  it('takes a shot back to a name with no earlier point as a new point', () => {
    const unknown = plain([], { backSight: false }).concat(readingFrames(120, 'N1', Math.PI / 4, Math.PI / 2, 50, IDS, POINT_CLASS.backSight));
    expect(read(unknown).job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'N1']);
  });

  it('takes a check of a point as no point, and refuses one of a name that has no point', () => {
    const check = (seq: number, name: string): BuiltFrame[] => readingFrames(seq, name, 1, Math.PI / 2, 20, IDS, POINT_CLASS.check);
    const p1 = readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS);
    expect(read(plain([...p1, ...check(140, 'P1')])).job!.points.map((p) => p.number)).toEqual(['S1', 'B1', 'P1']);
    expect(read(plain([...p1, ...check(140, 'P2')])).refusal).toEqual({ reason: 'unresolved', found: 'P2' });
  });

  it("reads the name behind a code's attribute, also when that looks like the mark that follows a name", () => {
    const p1 = readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS);
    // One word, its attribute 'E51' and zeros, the name, and the tag: the attribute's end has the shape of a tag.
    const body = [0, 1, 0, 0, 0, 0, ...text('TP'), 0, 1, 0, 0, 0, 2, 0, ...text('KLEUR'), 0, 0, 0, ...text('E51'), 0, 0, 0, 0, 0, ...text('812'), 0, 0x46, 0x31, 0x27, 0, 0x03, 0, 0x04, 0, 0, 0, 0];
    const { job } = read(plain([{ ...p1[0], body }, ...p1.slice(1)]));
    expect(job!.points.map((p) => p.number)).toEqual(['S1', 'B1', '812']);
    expect(job!.uncertainCodes).toEqual(['812']);
  });

  it('names a station without a shot back to a known point, but not the first one, which sets the direction itself', () => {
    const second = [stationFrame(35, 'B1', 1.6, 1, 31, 30), ...readingFrames(130, 'P1', 1, Math.PI / 2, 20, { ...IDS, station: 35 })];
    const first = readingFrames(120, 'P0', 1, Math.PI / 2, 20, IDS);
    expect(read(plain(first, { backSight: false })).job!.uncheckedStations).toEqual([]);
    expect(read(plain([...first, ...second], { backSight: false })).job!.uncheckedStations).toEqual(['B1']);
    const back = readingFrames(140, 'S1', (5 * Math.PI) / 4, Math.PI / 2, Math.hypot(100, 100), { ...IDS, station: 35 }, POINT_CLASS.backSight);
    expect(read(plain([...first, ...second, ...back], { backSight: false })).job!.uncheckedStations).toEqual([]);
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
    expect(job!.uncertainCodes).toEqual(['P1']);
  });
});

describe('what a total station job is refused for', () => {
  const refusal = (frames: readonly BuiltFrame[]) => read(frames).refusal;

  it('refuses a station whose shot back does not land on its known point, across the line by 2 mm', () => {
    // A circle 0.00001 rad (2 arc seconds) off is 1.4 mm at 141 m: it passes. 0.00003 is 4 mm: it doesn't.
    const near = plain([], { backSight: false }).concat(readingFrames(120, 'B1', Math.PI / 4 + 0.00001, Math.PI / 2, Math.hypot(100, 100), IDS, POINT_CLASS.backSight));
    expect(refusal(near)).toBeUndefined();
    const off = plain([], { backSight: false }).concat(readingFrames(120, 'B1', Math.PI / 4 + 0.00003, Math.PI / 2, Math.hypot(100, 100), IDS, POINT_CLASS.backSight));
    expect(refusal(off)).toEqual({ reason: 'stationCheck', found: 'S1' });
  });

  it('refuses a shot back whose distance is 15 mm off along the line, and takes 10 mm', () => {
    const shot = (extra: number): BuiltFrame[] => plain([], { backSight: false }).concat(readingFrames(120, 'B1', Math.PI / 4, Math.PI / 2, Math.hypot(100, 100) + extra, IDS, POINT_CLASS.backSight));
    expect(refusal(shot(0.01))).toBeUndefined();
    expect(refusal(shot(0.02))?.reason).toBe('stationCheck');
  });

  it("refuses a station whose instrument's own residual of the shot back is not ours", () => {
    const withResidual = (distance: number): BuiltFrame[] => plain([residualFrame(122, distance, 0)]);
    expect(refusal(withResidual(0.001))).toBeUndefined();
    expect(refusal(withResidual(0.01))).toEqual({ reason: 'stationCheck', found: 'S1' });
  });

  it('refuses a free station and a scan station, naming the station', () => {
    expect(refusal(plain(readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS), { backSight: false }).map((f) => (f.type === 0x1d ? stationFrame(34, 'S1', 1.6, 3, 31, 30) : f)))).toEqual({ reason: 'freeStation', found: 'S1' });
    expect(refusal(plain(readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS), { backSight: false }).map((f) => (f.type === 0x1d ? stationFrame(34, 'S1', 1.6, 8, 31, 30) : f)))).toEqual({ reason: 'scanStation', found: 'S1' });
  });

  it('refuses a free station\'s result, which has its errors stored after it', () => {
    const result: BuiltFrame[] = [...keyedFrames(300, 'R1', 170000, 150000, 20), { type: 0x78, seq: 302, body: [0, ...new Array<number>(24).fill(0)] }];
    expect(refusal(plain(result))).toEqual({ reason: 'freeStation', found: 'R1' });
  });

  it('refuses a job in which a point was renamed afterwards, naming the new name', () => {
    const renamed: BuiltFrame = { type: 0xd0, seq: 400, body: [0, 0, ...text('N9'), 0] };
    expect(refusal(plain([renamed]))).toEqual({ reason: 'renamed', found: 'N9' });
    // The other kind of that record is a note on a point, and is not read.
    expect(refusal(plain([{ ...renamed, body: [0, 2, ...text('note'), 0] }]))).toBeUndefined();
    expect(refusal(plain([{ ...renamed, body: [0, 7, 0] }]))).toEqual({ reason: 'unknownRecord', found: '0xd0' });
  });

  it('refuses a station on a name that has no point with a position before it', () => {
    expect(refusal(plain([], { station: 'Z9' }))).toEqual({ reason: 'stationNoPoint', found: 'Z9' });
  });

  it('refuses a station whose name matches points in different places', () => {
    const second = keyedFrames(105, 'S1', 170000.005, 150000, 20);
    expect(refusal(plain([], { before: second }))).toEqual({ reason: 'stationAmbiguous', found: 'S1' });
    expect(refusal(plain([], { before: keyedFrames(105, 'S1', 170000.0004, 150000, 20) }))).toBeUndefined();
  });

  it('refuses a reading whose target, station or back bearing is not in the job, or has not the layout of every real one', () => {
    const lost = (ids: typeof IDS): BuiltFrame[] => plain(readingFrames(130, 'P1', 1, Math.PI / 2, 20, ids));
    expect(refusal(lost({ ...IDS, target: 99 }))).toEqual({ reason: 'unresolved', found: 'P1' });
    expect(refusal(lost({ ...IDS, station: 99 }))).toEqual({ reason: 'unresolved', found: 'P1' });
    expect(refusal(lost({ ...IDS, backBearing: 99 }))).toEqual({ reason: 'unresolved', found: 'P1' });
    expect(refusal(plain(readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS)).map((f) => (f.type === 0x1d ? stationFrame(34, 'S1', 1.6, 1, 31, 30, 1.0001) : f)))).toEqual({ reason: 'unresolved', found: 'B1' });
    expect(refusal(plain(readingFrames(130, 'P1', 1, Math.PI / 2, 7000, IDS)))).toEqual({ reason: 'unresolved', found: 'P1' });
  });

  it('refuses readings of an instrument other than the SX10, whose corrections are known', () => {
    expect(refusal(plain().map((f) => (f.type === 0x1c ? instrumentFrame(31, 'S9') : f)))).toEqual({ reason: 'instrument', found: 'S1' });
  });

  it('refuses a remote object, which is a point made from a base point and an offset', () => {
    const remote = readingFrames(130, 'R1', 1, Math.PI / 2, 20, IDS);
    expect(refusal(plain([...remote, { type: 0x89, seq: 132, body: [0, 1, 2, 3] }]))).toEqual({ reason: 'remoteObject', found: 'R1' });
  });

  it('refuses a system that is not exactly the plain one or Lambert 72, and one that has no corrections record', () => {
    expect(refusal(plain().filter((f) => f.type !== 0x29))?.reason).toBe('system');
    expect(refusal(plain().map((f) => (f.type === 0x24 ? { ...f, body: f.body.map((b, i) => (i === 5 ? b ^ 1 : b)) } : f)))?.reason).toBe('system');
    expect(refusal(plain().map((f) => (f.type === 0x29 ? { ...correctionsFrame(), body: [...f.body.slice(0, 10), 9, ...f.body.slice(11)] } : f)))?.reason).toBe('system');
  });

  it('refuses a job with a record no real file has', () => {
    expect(refusal(plain([{ type: 0x5d, seq: 410, body: [0, 1] }]))).toEqual({ reason: 'unknownRecord', found: '0x5d' });
  });
});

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
    expect(job!.uncheckedStations).toEqual([]);
    // Without the shot back the point is the same, but nothing confirms the direction, not even for the first station.
    const alone = read(survey(reading)).job!;
    expect([alone.uncheckedStations, alone.points[2].x, alone.points[2].y]).toEqual([['1'], shot.x, shot.y]);
  });

  it('refuses a station on a GPS point that is outside the grid, which has no place', () => {
    const outside: PlaceOnGrid = (longitude, latitude, height) => (longitude > 4.349 && longitude < 4.3501 ? null : place(longitude, latitude, height));
    expect(read(survey(readingFrames(130, 'P1', 1, Math.PI / 2, 20, IDS)), outside).refusal).toEqual({ reason: 'stationNoPoint', found: '1' });
  });

  it('refuses a plain job that has GPS points, which have no grid in it', () => {
    const mixed = [...plainFrames(), ...antennaFrames(80, 81, 1.5, 0.112), ...baseFrames(100, 'B1', 50.8 * RAD, 4.35 * RAD, 60), ...gpsFrames(110, '1', ['ml'], [0, 0, 0], 105, 81, [0.012, 0.02]), ...tools('1')];
    expect(read(mixed).refusal).toEqual({ reason: 'system', found: 'GPS' });
  });
});
