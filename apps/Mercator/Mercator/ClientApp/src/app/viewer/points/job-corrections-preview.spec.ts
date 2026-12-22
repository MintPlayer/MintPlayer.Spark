import type { FilePoint, JobPoints, StationPlace } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { correctionKey, movesOf, turnTo, typedNumber } from './job-corrections-preview';

// What corrections do before they are made (docs/mercator_field_scans_PRD.md D33): the points compared by the record each was made from.

const point = (number: string, x: number, y: number, z: number | null): FilePoint => ({ line: 1, number, x, y, z, code: '', quality: null });
const job = (points: readonly [number, FilePoint][]): JobPoints => ({
  points: points.map(([, p]) => p),
  records: points.map(([record]) => record),
  references: [],
  without: [],
  projection: null,
  hasLogin: false,
  codeFile: null,
  stations: [],
  hasOlderHeights: false,
  scans: [],
  unreadableScans: 0,
  stationPlaces: [],
  prisms: [],
  given: [],
  ties: [],
});
const station = (bearingBack: number | null): StationPlace => ({
  record: 34,
  name: 'S1',
  kind: 'nail',
  place: null,
  state: 'confirmed',
  isDoubtful: false,
  miss: null,
  instrumentHeight: 1.6,
  refraction: 0.13,
  ppm: 0,
  onlyScans: false,
  precision: null,
  bearingBack,
  aim: null,
  turn: 0,
});

describe('movesOf', () => {
  it('names what loses or gets a place first, then the furthest moved, and leaves out what stays to the bit', () => {
    const before = job([
      [100, point('1', 0, 0, 10)],
      [110, point('2', 5, 5, 10)],
      [120, point('3', 9, 9, null)],
      [130, point('4', 1, 1, 1)],
    ]);
    const after = job([
      [100, point('1', 0, 0.01, 10)],
      [110, point('2', 5, 5, 10.5)],
      [130, point('4', 1, 1, 1)],
      [140, point('5', 2, 2, 2)],
    ]);
    expect(movesOf(before, after)).toEqual([
      { number: '3', kind: 'unplaced', plan: null, height: null },
      { number: '5', kind: 'placed', plan: null, height: null },
      { number: '2', kind: 'moved', plan: 0, height: 0.5 },
      { number: '1', kind: 'moved', plan: expect.closeTo(0.01, 12), height: 0 },
    ]);
  });

  it('moves a point that loses its height without a rise', () => {
    expect(movesOf(job([[100, point('1', 0, 0, 10)]]), job([[100, point('1', 0, 0, null)]]))).toEqual([{ number: '1', kind: 'moved', plan: 0, height: null }]);
  });
});

describe('turnTo', () => {
  it("gives the shortest turn from the station's own bearing back to the one typed in", () => {
    expect(turnTo(station(0.1), 0.3)).toBeCloseTo(0.2, 12);
    expect(turnTo(station(6.2), 0.1)).toBeCloseTo(0.1 + 2 * Math.PI - 6.2, 12);
    expect(turnTo(station(0.1), 6.2)).toBeCloseTo(6.2 - 0.1 - 2 * Math.PI, 12);
    expect(turnTo(station(null), 0.3)).toBeNull();
  });
});

describe('typedNumber', () => {
  it('reads a comma as a decimal point, an empty field as none, and text as no number', () => {
    expect(typedNumber(' 1,25 ')).toBe(1.25);
    expect(typedNumber('')).toBeNull();
    expect(typedNumber('high')).toBeNaN();
  });
});

describe('correctionKey', () => {
  it('keeps one correction of each kind for a station, a target or a nail', () => {
    expect(correctionKey({ kind: 'instrumentHeight', station: 34, height: 1.7 })).toBe('instrumentHeight:34');
    expect(correctionKey({ kind: 'targetHeight', readings: [120, 130], height: 1.4 })).toBe('targetHeight:120,130');
    expect(correctionKey({ kind: 'nailPlace', name: 'S1', place: { x: 1, y: 2, z: null } })).toBe('nailPlace:S1');
  });
});
