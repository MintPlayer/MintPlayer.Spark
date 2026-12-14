import { antennaFrames, baseFrames, buildJob, f64, gpsFrames, renamingFrame, systemFrames, text, type BuiltFrame } from './job-builder.testing';
import { isJobFile, readJobFrames } from './job-frames';
import { readJobGps } from './job-gps';
import { openJob, type PlaceOnGrid } from './job-points';

// docs/mercator_surveying_PRD.md D34, docs/mercator_survey_upload_PRD.md D10, D17: a `.job` is read for its GPS points. The jobs here
// are built from invented values (job-builder.testing.ts); the proof against real files is a local script that prints counts only.

const RAD = Math.PI / 180;
// An invented base near Brussels, and a rover with an antenna measured 1.5 m to the bottom of its mount, 0.112 m under the phase centre.
const BASE: [number, number, number] = [50.8 * RAD, 4.35 * RAD, 60];
const GRS80 = { a: 6378137, e2: (1 / 298.257222101) * (2 - 1 / 298.257222101) };
function ecef(lat: number, lon: number, h: number): [number, number, number] {
  const n = GRS80.a / Math.sqrt(1 - GRS80.e2 * Math.sin(lat) ** 2);
  return [(n + h) * Math.cos(lat) * Math.cos(lon), (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - GRS80.e2) + h) * Math.sin(lat)];
}

const survey = (more: readonly BuiltFrame[] = []): BuiltFrame[] => [
  ...systemFrames(),
  ...antennaFrames(80, 81, 1.5, 0.112),
  ...baseFrames(100, 'B1', ...BASE),
  ...gpsFrames(110, '1', ['ml', 'e'], [0, 0, 0], 105, 81, [0.012, 0.02]),
  ...gpsFrames(120, '2', ['bd'], [30, -20, 40], 105, 81, [0.015, 0.03]),
  ...more,
];

describe('a GPS job as the import takes it', () => {
  /** Stands in for NGI's grids: 100 km a degree, and a geoid of 44 m. */
  const place: PlaceOnGrid = (longitude, latitude, height) => ({ x: longitude * 100_000, y: latitude * 1000, z: height - 44 });

  it('gives the points their place, height, code and system, and keeps the base stations apart', () => {
    const opened = openJob(buildJob(survey())).job!;
    expect(opened.needsGrid).toBe(true);
    const { job } = opened.read(place);
    expect(job!.points.map((point) => [point.number, point.code, point.x, point.y, point.z])).toEqual([
      ['1', 'ml e', expect.closeTo(435_000, 3), expect.closeTo(50_800, 5), expect.closeTo(16 - 1.612, 6)],
      ['2', 'bd', expect.any(Number), expect.any(Number), expect.any(Number)],
    ]);
    expect(job!.references.map((point) => [point.number, point.z])).toEqual([['B1', expect.closeTo(16, 6)]]);
    expect([job!.without, job!.stations, job!.points.map((point) => point.doubts)]).toEqual([[], [], [undefined, undefined]]);
    expect(job!.projection).toEqual({ falseEasting: 150000.013, falseNorthing: 5400088.438 });
  });

  it("names the points outside NGI's grid, and gives them no place", () => {
    const { job } = openJob(buildJob(survey())).job!.read((longitude, latitude, height) => (Math.abs(latitude - 50.8) < 1e-9 ? place(longitude, latitude, height) : null));
    expect(job!.points.map((point) => point.number)).toEqual(['1']);
    expect(job!.without).toEqual(['2']);
  });
});

describe('readJobGps', () => {
  it('takes the points of a job from its base, its vectors and its antenna', () => {
    const { job, refusal } = readJobGps(buildJob(survey()));
    expect(refusal).toBeUndefined();
    expect(job!.points.map((p) => [p.record, p.number, p.code, p.codeCertain])).toEqual([
      [110, '1', 'ml e', true],
      [120, '2', 'bd', true],
    ]);
    // A vector of nothing leaves the point on the base's own place; the antenna's height is taken off the height.
    const [first, second] = job!.points;
    expect(first.latitude).toBeCloseTo(50.8, 9);
    expect(first.longitude).toBeCloseTo(4.35, 9);
    expect(first.height).toBeCloseTo(60 - 1.612, 9);
    expect(first.quality).toEqual({ fixed: null, horizontal: 0.012, vertical: 0.02 });
    // The second is the base plus its vector: in earth-centred coordinates that is the base's plus 30, -20 and 40 m.
    const base = ecef(...BASE);
    const second3 = ecef(second.latitude * RAD, second.longitude * RAD, second.height + 1.612);
    expect(second3.map((v, i) => v - [30, -20, 40][i] - base[i]).every((d) => Math.abs(d) < 1e-6)).toBe(true);
    expect(job!.references).toHaveLength(1);
    expect([job!.references[0].number, job!.references[0].height, job!.deleted, job!.withoutPosition]).toEqual(['B1', 60, 0, []]);
    expect(job!.projection).toEqual({ falseEasting: 150000.013, falseNorthing: 5400088.438 });
  });

  it('leaves out a point that was deleted in the field, and counts it', () => {
    const { job } = readJobGps(buildJob(survey([{ type: 0xcd, seq: 140, owner: 120, body: [0, 0] }])));
    expect(job!.points.map((p) => p.number)).toEqual(['1']);
    expect(job!.deleted).toBe(1);
  });

  it("follows an antenna that was changed afterwards: the last change counts, and the JobXML's grid heights follow it", () => {
    const changed = [...antennaFrames(82, 83, 2, 0.112), { type: 0xce, seq: 150, owner: 110, body: [0, 83, 0, 0, 0] }];
    const { job } = readJobGps(buildJob(survey(changed)));
    expect(job!.points[0].height).toBeCloseTo(60 - 2.112, 9);
  });

  it('takes the last version of a record that was stored again: an antenna height typed in again counts for the points before it', () => {
    // Two real jobs held a point 136 and 410 mm off in height until this: the first version of the antenna was used (S11).
    const { job } = readJobGps(buildJob(survey(antennaFrames(80, 81, 2, 0.112))));
    expect(job!.points[0].height).toBeCloseTo(60 - 2.112, 9);
  });

  it('brings a deleted point back when the job says so', () => {
    const gone: BuiltFrame = { type: 0xcd, seq: 140, owner: 120, body: [0, 0] };
    const back: BuiltFrame = { type: 0xcd, seq: 141, owner: 120, body: [0, 1] };
    expect(readJobGps(buildJob(survey([gone, back]))).job!.points.map((p) => p.number)).toEqual(['1', '2']);
    // A deletion record of another shape than the two real ones is not understood.
    expect(readJobGps(buildJob(survey([{ ...gone, body: [0, 0, 0, 0] }]))).refusal).toEqual({ reason: 'broken', found: 'deleted' });
  });

  it('does not trust the code of a point whose feature was changed afterwards', () => {
    const features = (owner: number): BuiltFrame => ({ type: 0xd1, seq: 160 + owner, owner, body: [0, 1, 0, 0, 0, 0] });
    const { job } = readJobGps(buildJob(survey([features(110), features(110), features(110)])));
    expect(job!.points.map((p) => p.codeCertain)).toEqual([false, true]);
  });

  it('refuses a job that has not got the checked version, or is not a job', () => {
    expect(readJobGps(buildJob(survey(), [4, 19, 8])).refusal).toEqual({ reason: 'version', found: '4.19.8' });
    expect(readJobGps(new Uint8Array(20)).refusal?.reason).toBe('notJob');
    expect(readJobGps(Uint8Array.from(text('<JOBFile>'.repeat(10)))).refusal?.reason).toBe('notJob');
    expect(isJobFile(buildJob(survey()))).toBe(true);
  });

  it('refuses a frame whose checksum fails, which is how a wrongly split or damaged file shows', () => {
    expect(readJobGps(buildJob(survey(), [4, 19, 7], { frame: 8, byte: 3 })).refusal?.reason).toBe('broken');
  });

  it('refuses a record that no real file has, and passes the points of a total station, which are not its work', () => {
    expect(readJobGps(buildJob(survey([{ type: 0x5d, seq: 170, body: [0, 1, 2, 3] }]))).refusal).toEqual({ reason: 'unknownRecord', found: '0x5d' });
    const reading: BuiltFrame = { type: 0x15, seq: 171, body: [0, ...f64(1), ...f64(1.5), ...f64(20)] };
    // The GPS points of a job that also has readings are read beside them (job-points.ts reads the readings).
    expect(readJobGps(buildJob(survey([reading]))).job?.points).toHaveLength(2);
  });

  it("refuses another coordinate system or height model than the checked one, naming what the job says", () => {
    const other = survey().map((frame) => (frame.type === 0x28 ? { ...frame, body: frame.body.map((byte, i) => (i === 10 ? byte ^ 1 : byte)) } : frame));
    expect(readJobGps(buildJob(other)).refusal?.reason).toBe('system');
    expect(readJobGps(buildJob(survey().filter((frame) => frame.type !== 0x26))).refusal?.reason).toBe('system');
  });

  it('names a point whose base has no position or whose antenna is measured in a way not known, and reads the others', () => {
    const named = (frames: readonly BuiltFrame[]): unknown[] => {
      const { job } = readJobGps(buildJob(frames));
      return [job!.points.map((p) => p.number), job!.withoutPosition.map((p) => p.number)];
    };
    const g3 = (reference: number, antenna: number, east = 1): BuiltFrame[] => gpsFrames(130, '3', ['ml'], [east, 1, 1], reference, antenna, [0.01, 0.01]);
    expect(named(survey(g3(999, 81)))).toEqual([['1', '2'], ['3']]);
    expect(named(survey([...antennaFrames(84, 85, 1.5, 0.112, [0x00, 0x07, 0x05]), ...g3(105, 85)]))).toEqual([['1', '2'], ['3']]);
    expect(named(survey(g3(105, 81, 1e308)))).toEqual([['1', '2'], ['3']]);
    // A point that was deleted is missed by nobody.
    expect(named(survey([...g3(999, 81), { type: 0xcd, seq: 140, owner: 130, body: [0, 0] }]))).toEqual([['1', '2'], []]);
  });

  it('keeps two live measurements of one name: the import gives one of them another', () => {
    expect(readJobGps(buildJob(survey(gpsFrames(130, '2', ['bd'], [1, 1, 1], 105, 81, [0.01, 0.01])))).job!.points.map((p) => p.number)).toEqual(['1', '2', '2']);
  });

  it('gives a point and a base their last names, and finds the base under the name it had', () => {
    const { job } = readJobGps(buildJob(survey([renamingFrame(400, 110, 'N1'), renamingFrame(401, 100, 'N2')])));
    expect([job!.points.map((p) => p.number), job!.references.map((p) => p.number), job!.withoutPosition]).toEqual([['N1', '2'], ['N2'], []]);
  });

  it('marks a point of a class no other real job has, because what it says is not known', () => {
    const { job } = openJob(buildJob(survey(gpsFrames(130, '3', ['ml'], [1, 1, 1], 105, 81, [0.01, 0.01], 2)))).job!.read((longitude, latitude, height) => ({ x: longitude, y: latitude, z: height }));
    expect(job!.points.map((p) => [p.number, p.doubts])).toEqual([['1', undefined], ['2', undefined], ['3', ['kind']]]);
  });
});

describe('readJobFrames', () => {
  it("never keeps the bytes of a correction service's login or of the job's properties", () => {
    const secret = text('LOGIN-SECRET');
    const read = readJobFrames(buildJob(survey([{ type: 0x97, seq: 180, body: [0, ...secret] }, { type: 0x80, seq: 181, body: [0, ...secret] }])));
    expect(read.refusal).toBeUndefined();
    const kept = read.frames!.filter((frame) => frame.type === 0x97 || frame.type === 0x80);
    expect(kept.map((frame) => frame.body.length)).toEqual([0, 0]);
  });

  it('accepts a damaged record 16 of type 0x33, which the software rewrites after the checksum', () => {
    const state: BuiltFrame = { type: 0x33, seq: 16, body: [0, 1, 2, 3, 4, 5] };
    const plain = buildJob([...survey(), state]);
    // The checksum of the last frame is its last two bytes: damage them.
    plain[plain.length - 1] ^= 0xff;
    expect(readJobFrames(plain).refusal).toBeUndefined();
  });
});
