import { describe, expect, it } from 'vitest';
import type { FilePoint } from './file-points';
import { buildJob, keyedFrames, plainFrames, POINT_CLASS, readingFrames, stationFrame, targetFrame, weatherFrame, instrumentFrame, type BuiltFrame } from './job-builder.testing';
import type { JobCorrection } from './job-corrections';
import { openJob, type JobPoints } from './job-points';

// docs/mercator_field_scans_PRD.md D33, D35: a correction is applied when the points are computed again, and never changes the job. The jobs
// are built from invented values; the expected places are worked out here by the plain formulas, not by the code under test. The proof
// against the instrument's own results (S3) is a local script over real jobs that prints counts only.

const EARTH = 6371000;
const IDS = { station: 34, target: 32, backBearing: 33 };
/** The second prism, 2 m high. */
const HIGH = { ...IDS, target: 36 };

/** A station S1 on a known point (east 150000, north 170000, height 20), 1.6 m high, with a 1.5 m prism and a 2 m one. */
const tools = (name = 'S1'): BuiltFrame[] => [
  weatherFrame(30, 0, 0.13),
  instrumentFrame(31, 'SX10'),
  targetFrame(32, 1.5, 0),
  { type: 0x1b, seq: 33, body: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  stationFrame(34, name, 1.6, 1, 31, 30),
  targetFrame(36, 2, 0),
];

/**
 * Nails S1, B1 (100 m north and east of S1) and S2 (10 m east of S1); the station on `station`, with a shot back to B1 at `backSight` radians
 * (none for null); P1 to the east with the low prism, P2 to the north with the high one.
 */
const survey = ({ station = 'S1', backSight = Math.PI / 4 as number | null, turned = 0 } = {}): Uint8Array =>
  buildJob([
    ...plainFrames(),
    ...keyedFrames(100, 'S1', 170000, 150000, 20),
    ...keyedFrames(110, 'B1', 170100, 150100, 21),
    ...keyedFrames(115, 'S2', 170000, 150010, 20),
    ...tools(station),
    ...(backSight === null ? [] : readingFrames(120, 'B1', backSight, Math.PI / 2, Math.hypot(100, 100), IDS, POINT_CLASS.backSight)),
    ...readingFrames(130, 'P1', Math.PI / 2 - turned, Math.PI / 2, 50, IDS),
    ...readingFrames(140, 'P2', 0 - turned, (80 * Math.PI) / 180, 30, HIGH),
  ]);

const read = (bytes: Uint8Array, corrections?: readonly JobCorrection[]): JobPoints => {
  const opened = openJob(bytes);
  if (opened.refusal !== undefined) throw new Error(opened.refusal.reason);
  const { job, refusal } = opened.job.read(() => null, corrections);
  if (refusal !== undefined) throw new Error(refusal.reason);
  return job;
};
const named = (job: JobPoints, number: string): FilePoint => job.points.find((point) => point.number === number)!;

/** A reading's place from a station at (east, north, height) 1.6 m high: the plain formulas, with the target height `target`. */
const expected = (from: { x: number; y: number; z: number }, circle: number, zenith: number, distance: number, target: number, instrument = 1.6) => {
  const flat = distance * Math.sin(zenith);
  return { x: from.x + flat * Math.sin(circle), y: from.y + flat * Math.cos(circle), z: from.z + instrument + distance * Math.cos(zenith) + (0.87 * flat * flat) / (2 * EARTH) - target };
};
const S1 = { x: 150000, y: 170000, z: 20 };

describe('a job computed again with its corrections (field scans PRD D33, D35)', () => {
  it('gives the same numbers without a correction as the first time, to the bit (S20)', () => {
    const bytes = survey();
    const first = read(bytes);
    const again = read(bytes, []);
    expect(again).toEqual(first);
    for (const [i, point] of first.points.entries()) {
      expect([Object.is(point.x, again.points[i].x), Object.is(point.y, again.points[i].y), Object.is(point.z, again.points[i].z)]).toEqual([true, true, true]);
    }
  });

  it("says each point's record, the prisms with their readings, and the station's bearing back", () => {
    const job = read(survey());
    expect(job.points.map(({ number }) => number)).toEqual(['S1', 'B1', 'S2', 'P1', 'P2']);
    expect(job.records).toEqual([100, 110, 115, 130, 140]);
    expect(job.prisms).toEqual([
      { record: 32, name: 'T1', height: 1.5, readings: [120, 130] },
      { record: 36, name: 'T1', height: 2, readings: [140] },
    ]);
    expect(job.stationPlaces.map(({ record, bearingBack }) => [record, bearingBack])).toEqual([[34, Math.PI / 4]]);
  });

  it("raises every point of a station by its instrument height's correction, and moves none of them in plan", () => {
    const before = read(survey());
    const after = read(survey(), [{ kind: 'instrumentHeight', station: 34, height: 1.7 }]);
    for (const number of ['P1', 'P2']) {
      expect(named(after, number).z! - named(before, number).z!).toBeCloseTo(0.1, 9);
      expect([named(after, number).x, named(after, number).y]).toEqual([named(before, number).x, named(before, number).y]);
    }
    expect(after.stationPlaces[0].instrumentHeight).toBe(1.7);
    expect(named(after, 'S2')).toEqual(named(before, 'S2'));
  });

  it("lowers a reading's point by its target's correction: one reading, or every reading of a prism", () => {
    const one = read(survey(), [{ kind: 'targetHeight', readings: [130], height: 1.2 }]);
    expect(named(one, 'P1').z).toBeCloseTo(expected(S1, Math.PI / 2, Math.PI / 2, 50, 1.2).z, 9);
    expect(named(one, 'P2')).toEqual(named(read(survey()), 'P2'));

    const prism = read(survey()).prisms.find(({ record }) => record === 36)!;
    const all = read(survey(), [{ kind: 'targetHeight', readings: prism.readings, height: 2.5 }]);
    expect(named(all, 'P2').z).toBeCloseTo(expected(S1, 0, (80 * Math.PI) / 180, 30, 2.5).z, 9);
  });

  it('places a station typed on a name without a point on the nail its correction names', () => {
    const typo = survey({ station: 'S9', backSight: null });
    expect(read(typo).points.map(({ number }) => number)).toEqual(['S1', 'B1', 'S2']);
    const corrected = read(typo, [{ kind: 'nail', station: 34, name: 'S2' }]);
    const want = expected({ x: 150010, y: 170000, z: 20 }, Math.PI / 2, Math.PI / 2, 50, 1.5);
    expect([named(corrected, 'P1').x, named(corrected, 'P1').y, named(corrected, 'P1').z]).toEqual([expect.closeTo(want.x, 9), expect.closeTo(want.y, 9), expect.closeTo(want.z, 9)]);
    expect(corrected.stationPlaces[0].name).toBe('S2');
  });

  it("moves a nail, and what was measured from it, to its corrected coordinates", () => {
    const moved = (name: string, x: number, y: number, z: number): JobCorrection => ({ kind: 'nailPlace', name, place: { x, y, z } });
    // B1 moves with it, or the shot back would no longer fit and the station would have no place.
    expect(read(survey()).given.map(({ name }) => name)).toEqual(['S1', 'B1', 'S2']);
    const after = read(survey(), [moved('S1', 150001, 170002, 20.5), moved('B1', 150101, 170102, 21.5)]);
    expect(named(after, 'S1')).toMatchObject({ x: 150001, y: 170002, z: 20.5 });
    expect(after.given[0]).toEqual({ name: 'S1', place: { x: 150001, y: 170002, z: 20.5 } });
    const want = expected({ x: 150001, y: 170002, z: 20.5 }, Math.PI / 2, Math.PI / 2, 50, 1.5);
    expect([named(after, 'P1').x, named(after, 'P1').y, named(after, 'P1').z]).toEqual([expect.closeTo(want.x, 9), expect.closeTo(want.y, 9), expect.closeTo(want.z, 9)]);
  });

  it('turns every direction of a station by the error of its bearing back, the shot back with them', () => {
    // The circle was set 1 mrad off: the shot back misses B1 by 14 cm, so the station has no place, and nor do its points.
    const off = survey({ backSight: Math.PI / 4 - 0.001, turned: 0.001 });
    expect(read(off).points.map(({ number }) => number)).toEqual(['S1', 'B1', 'S2']);
    const after = read(off, [{ kind: 'bearingBack', station: 34, turn: 0.001 }]);
    const want = expected(S1, Math.PI / 2, Math.PI / 2, 50, 1.5);
    expect([named(after, 'P1').x, named(after, 'P1').y]).toEqual([expect.closeTo(want.x, 9), expect.closeTo(want.y, 9)]);
    expect(after.stationPlaces[0]).toMatchObject({ state: 'confirmed', bearingBack: expect.closeTo(Math.PI / 4, 12) });
  });

  it('never changes the job: the same bytes give the same points again after a correction', () => {
    const bytes = survey();
    const copy = bytes.slice();
    read(bytes, [{ kind: 'instrumentHeight', station: 34, height: 2 }, { kind: 'nail', station: 34, name: 'S2' }]);
    expect(bytes).toEqual(copy);
    expect(read(bytes)).toEqual(read(copy));
  });
});
