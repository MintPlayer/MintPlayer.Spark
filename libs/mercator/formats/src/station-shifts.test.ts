import { describe, expect, it } from 'vitest';
import { isJobCorrection, stationShifts } from './job-corrections';
import type { StationPlace } from './job-total-station';

// What a drawing keeps of a job's corrections is read back only when it is one (docs/mercator_field_scans_PRD.md D34), and the scans of the job's
// cloud move by how the corrections move their stations (D23).

const station = (record: number, place: StationPlace['place'], { instrumentHeight = 1.5, turn = 0 } = {}): StationPlace => ({
  record,
  name: `S${record}`,
  kind: 'nail',
  place,
  state: place === null ? 'nowhere' : 'confirmed',
  isDoubtful: false,
  miss: null,
  instrumentHeight,
  refraction: 0.13,
  ppm: 0,
  onlyScans: false,
  precision: null,
  bearingBack: null,
  aim: null,
  turn,
});

describe('isJobCorrection', () => {
  it('takes each kind the reader knows', () => {
    for (const correction of [
      { kind: 'instrumentHeight', station: 34, height: 1.56 },
      { kind: 'targetHeight', readings: [40, 41], height: 1.3 },
      { kind: 'nail', station: 34, name: 'N2' },
      { kind: 'nailPlace', name: 'N2', place: { x: 150000.5, y: 170000.25, z: null } },
      { kind: 'bearingBack', station: 34, turn: -0.0001 },
      { kind: 'station', station: 34, shift: { x: 0.012, y: -0.003, z: 0.02 }, turn: 0.0002 },
    ]) {
      expect(isJobCorrection(correction)).toBe(true);
    }
  });

  it('leaves out what another program could have made of one', () => {
    for (const value of [
      null,
      'instrumentHeight',
      { kind: 'scale', station: 34, factor: 1 },
      { kind: 'instrumentHeight', station: -1, height: 1.56 },
      { kind: 'instrumentHeight', station: 34, height: '1.56' },
      { kind: 'targetHeight', readings: [], height: 1.3 },
      { kind: 'targetHeight', readings: [40.5], height: 1.3 },
      { kind: 'nail', station: 34, name: '' },
      { kind: 'nailPlace', name: 'N2', place: { x: 150000.5, y: null, z: 20 } },
      { kind: 'nailPlace', name: 'N2', place: null },
      { kind: 'bearingBack', station: 34, turn: null },
      { kind: 'station', station: 34, shift: { x: 0.012, y: -0.003 }, turn: 0 },
      { kind: 'station', station: 34, shift: null, turn: 0 },
      { kind: 'station', station: 34, shift: { x: 0, y: 0, z: 0 } },
    ]) {
      expect(isJobCorrection(value)).toBe(false);
    }
  });
});

describe('stationShifts', () => {
  it('gives the shift of the nail, the rise of the axis and the turn, against the job itself', () => {
    const own = [station(1, { x: 150000, y: 170000, z: 20 }), station(2, { x: 150100, y: 170000, z: 21 })];
    const now = [station(1, { x: 150000, y: 170000, z: 20 }, { instrumentHeight: 1.55 }), station(2, { x: 150100.01, y: 169999.98, z: 21.004 }, { turn: 0.0002 })];
    const shifts = stationShifts(own, now);
    expect(shifts.map(({ record, x, y }) => [record, x, y])).toEqual([
      [1, 150000, 170000],
      [2, 150100, 170000],
    ]);
    expect(shifts[0]).toMatchObject({ dx: 0, dy: 0, turn: 0 });
    expect(shifts[0].dz).toBeCloseTo(0.05, 12);
    expect(shifts[1].dx).toBeCloseTo(0.01, 9);
    expect(shifts[1].dy).toBeCloseTo(-0.02, 9);
    expect(shifts[1].dz).toBeCloseTo(0.004, 9);
    expect(shifts[1].turn).toBe(0.0002);
  });

  it('leaves out a station that stays, and one whose scans stand nowhere either way', () => {
    const own = [station(1, { x: 150000, y: 170000, z: 20 }), station(2, { x: 150100, y: 170000, z: null }), station(3, null), station(4, { x: 150200, y: 170000, z: 20 })];
    const now = [station(1, { x: 150000, y: 170000, z: 20 }), station(2, { x: 150101, y: 170000, z: 20 }), station(3, { x: 150300, y: 170000, z: 20 }), station(4, null)];
    expect(stationShifts(own, now)).toEqual([]);
  });
});
