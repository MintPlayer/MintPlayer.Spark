import type { KeptCorrection } from '@mintplayer/mercator-cad';
import type { AdjustedMisfit, JobAdjustment, JobCorrection, StationCorrection } from '@mintplayer/mercator-formats';
import { describe, expect, it } from 'vitest';
import { correctionKey } from './job-corrections-preview';
import { nailName, proposalsOf, proposedCorrection, restsOnOff, shownMisfits, type StationProposal } from './job-corrections-scans';

// What the window makes of the adjustment of a job's stations (docs/mercator_field_scans_PRD.md D25, D36, D37), on made-up numbers.

const NONE = { plan: false, height: false, turn: false };
const ALL = { plan: true, height: true, turn: true };

/** East, north, up and the turn, each with this variance, and nothing between them. */
const diagonal = (...variances: readonly number[]): number[] => Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? variances[i / 5] : 0));

const station = (record: number, proposes: StationCorrection['proposes'], shift: readonly [number, number, number] = [0, 0, 0], turn = 0): StationCorrection => ({
  record,
  shift,
  turn,
  covariance: diagonal(4e-6, 9e-6, 1e-6, 1e-8),
  fixes: ALL,
  proposes,
});

const misfit = (kind: AdjustedMisfit['kind'], isLeftOut = false): AdjustedMisfit => ({ kind, station: 21, other: 7, plan: 0.004, height: 0.001, test: 1.2, isLeftOut, isConflict: false });

const adjustment = (stations: readonly StationCorrection[], misfits: readonly AdjustedMisfit[] = []): JobAdjustment => ({ stations, misfits, varianceFactor: 1.1, redundancy: 12 });

const entriesOf = (...kept: readonly KeptCorrection<JobCorrection>[]): Map<string, KeptCorrection<JobCorrection>> => new Map(kept.map((one) => [correctionKey(one.correction), one]));

describe('proposalsOf', () => {
  it('proposes the stations whose correction is beyond chance, each part it proposes with its σ, the turn clockwise as the correction has it', () => {
    const proposals = proposalsOf(adjustment([station(21, { plan: true, height: false, turn: true }, [0.012, -0.005, 0.003], 0.0004), station(22, NONE, [0.001, 0, 0])]));
    expect(proposals).toHaveLength(1);
    const [proposal] = proposals;
    expect(proposal.station).toBe(21);
    expect(proposal.plan).toEqual({ x: 0.012, y: -0.005, sigma: expect.closeTo(Math.sqrt(6.5e-6), 12) });
    expect(proposal.height).toBeNull();
    expect(proposal.turn).toEqual({ turn: -0.0004, sigma: expect.closeTo(1e-4, 12) });
  });
});

describe('proposedCorrection', () => {
  const proposal: StationProposal = { station: 21, plan: { x: 0.002, y: -0.001, sigma: 0.001 }, height: null, turn: { turn: 0.0005, sigma: 0.0001 } };
  const height: KeptCorrection<JobCorrection> = { correction: { kind: 'instrumentHeight', station: 22, height: 1.61 }, on: true };
  const nail: KeptCorrection<JobCorrection> = { correction: { kind: 'nail', station: 23, name: 'K7' }, on: false };

  it('adds what it proposes to the correction the station has in the list, and rests on the others that are on (D36)', () => {
    const had: KeptCorrection<JobCorrection> = { correction: { kind: 'station', station: 21, shift: { x: 0.01, y: 0, z: 0.02 }, turn: 0.001 }, on: true };
    const kept = proposedCorrection(proposal, entriesOf(had, height, nail));
    expect(kept.on).toBe(true);
    expect(kept.correction).toEqual({ kind: 'station', station: 21, shift: { x: expect.closeTo(0.012, 12), y: -0.001, z: 0.02 }, turn: expect.closeTo(0.0015, 12) });
    expect(kept.basis).toEqual([height.correction]);
  });

  it('starts from nothing when the station has no correction on: the adjustment was made without it', () => {
    const off: KeptCorrection<JobCorrection> = { correction: { kind: 'station', station: 21, shift: { x: 0.01, y: 0, z: 0.02 }, turn: 0.001 }, on: false };
    expect(proposedCorrection(proposal, entriesOf(off)).correction).toEqual({ kind: 'station', station: 21, shift: { x: 0.002, y: -0.001, z: 0 }, turn: 0.0005 });
    expect(proposedCorrection(proposal, new Map()).basis).toEqual([]);
  });
});

describe('restsOnOff', () => {
  const height: JobCorrection = { kind: 'instrumentHeight', station: 22, height: 1.61 };
  const proposed: KeptCorrection<JobCorrection> = { correction: { kind: 'station', station: 21, shift: { x: 0.002, y: 0, z: 0 }, turn: 0 }, on: true, basis: [height] };

  it('marks a proposed correction once one it rests on is off, changed or gone, and not before', () => {
    expect(restsOnOff(proposed, entriesOf(proposed, { correction: height, on: true }))).toBe(false);
    expect(restsOnOff(proposed, entriesOf(proposed, { correction: height, on: false }))).toBe(true);
    expect(restsOnOff(proposed, entriesOf(proposed, { correction: { ...height, height: 1.62 }, on: true }))).toBe(true);
    expect(restsOnOff(proposed, entriesOf(proposed))).toBe(true);
    // A correction typed in rests on nothing.
    expect(restsOnOff({ correction: height, on: true }, new Map())).toBe(false);
  });
});

describe('shownMisfits', () => {
  it('names every overlap of two scans, and of the ties to the nails only those left out (D25)', () => {
    const overlap = misfit('overlap');
    const leftOut = misfit('shot', true);
    expect(shownMisfits(adjustment([], [misfit('on'), overlap, misfit('shot'), leftOut, misfit('aim')]))).toEqual([overlap, leftOut]);
  });
});

describe('nailName', () => {
  it("names a nail by its point in the job, and by its record when the job lists no point of it", () => {
    const job = { records: [5, 7], points: [{ number: 'S1' }, { number: 'K7' }] } as unknown as Parameters<typeof nailName>[0];
    expect(nailName(job, 7)).toBe('K7');
    expect(nailName(job, 9)).toBe('#9');
  });
});
