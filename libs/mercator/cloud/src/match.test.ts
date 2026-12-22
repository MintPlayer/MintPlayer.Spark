import { describe, expect, it } from 'vitest';
import { eigen3, matchScans, planesOf, type Vec3 } from './match';
import { BASE, moved, room } from './testing';

// Two scans matched where they overlap (docs/mercator_field_scans_PRD.md D25, S16), on a made-up room in Lambert-sized coordinates: a floor, four
// walls and a pillar, scanned from two stations; the second scan with an error put in, which the match has to find back.

describe('matching two scans (S16)', () => {
  const a = room(0.05, 0, 1);
  const b = room(0.05, 0.025, 2);
  const stationA: Vec3 = [BASE[0] + 3, BASE[1] + 4, BASE[2] + 1.5];
  const stationB: Vec3 = [BASE[0] + 8, BASE[1] + 5, BASE[2] + 1.5];
  const planes = planesOf(a, stationA);

  it('finds the flat pieces of a scan, each with the normal of its surface', () => {
    expect(planes.count).toBeGreaterThan(1000);
    const floor = [...Array(planes.count).keys()].filter((i) => Math.abs(planes.normal[i * 3 + 2]) > 0.999);
    expect(floor.length).toBeGreaterThan(900);
  });

  it('says that two scans placed right lie on each other, and need no move', () => {
    const found = matchScans(planes, b, stationB)!;
    expect(found.after).toBeLessThan(0.001);
    expect(Math.hypot(...found.shift)).toBeLessThan(0.0005);
    expect(Math.abs(found.turn)).toBeLessThan(1e-5);
    expect(found.fixesPlan).toBeGreaterThan(0.05);
    expect(found.fixesHeight).toBeGreaterThan(0.1);
  });

  it('finds back an error put in: 30 mm in plan, 20 mm up and 0.1° about the station, with how certain that is', () => {
    const turn = (0.1 * Math.PI) / 180;
    const error: Vec3 = [0.024, -0.018, 0.02];
    const found = matchScans(planes, moved(b, stationB, turn, error), stationB)!;
    // The move that takes the error back: the turn back, and the shift turned back with it.
    const back: Vec3 = [-(Math.cos(turn) * error[0] + Math.sin(turn) * error[1]), -(-Math.sin(turn) * error[0] + Math.cos(turn) * error[1]), -error[2]];
    expect(found.before).toBeGreaterThan(0.005);
    expect(Math.abs(found.shift[0] - back[0])).toBeLessThan(0.0005);
    expect(Math.abs(found.shift[1] - back[1])).toBeLessThan(0.0005);
    expect(Math.abs(found.shift[2] - back[2])).toBeLessThan(0.0005);
    expect(Math.abs(found.turn + turn)).toBeLessThan(1e-5);
    expect(found.after).toBeLessThan(0.001);
    const sigmas = [0, 5, 10, 15].map((i) => Math.sqrt(found.covariance[i]));
    expect(sigmas.every((sigma) => Number.isFinite(sigma) && sigma > 0)).toBe(true);
    expect(sigmas[0]).toBeLessThan(0.001);
  });

  it('says that a floor alone fixes the height and nothing in plan', () => {
    const floor = planesOf(room(0.05, 0, 3, true), stationA);
    const found = matchScans(floor, room(0.05, 0.025, 4, true), stationB)!;
    expect(found.fixesHeight).toBeGreaterThan(0.99);
    expect(found.fixesPlan).toBeLessThan(0.01);
  });

  it('gives nothing for scans that share too little', () => {
    const elsewhere = moved(b, stationB, 0, [100, 0, 0]);
    expect(matchScans(planes, elsewhere, stationB)).toBeNull();
  });
});

describe('eigen3', () => {
  it('gives the eigenvalues least first and the normal of a tilted plane', () => {
    // Points of the plane z = 0.5·x spread along it: the least direction is its normal.
    const n = [-0.5, 0, 1].map((v) => v / Math.hypot(0.5, 1));
    const spread = eigen3(1, 0, 0.5, 2, 0, 0.25);
    expect(spread.values[0]).toBeCloseTo(0, 12);
    expect(spread.values[1]).toBeCloseTo(1.25, 12);
    expect(spread.values[2]).toBeCloseTo(2, 12);
    expect(Math.abs(spread.least[0] * n[0] + spread.least[1] * n[1] + spread.least[2] * n[2])).toBeCloseTo(1, 12);
  });
});
