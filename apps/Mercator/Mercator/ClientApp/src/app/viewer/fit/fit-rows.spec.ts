import { describe, expect, it } from 'vitest';
import { fitOf, modelOf, rowsOf, worstOf, type FitPair } from './fit-rows';

// The table of pairs (surveying PRD D21): one row per pair, the distance each is left at, and the pair to leave out first.

const pairs: readonly FitPair[] = [
  { key: '#1', label: '1', from: [0, 0], to: [150000, 170000] },
  { key: '#2', label: '2', from: [10, 0], to: [150010, 170000] },
  { key: '#3', label: '3', from: [0, 10], to: [150000, 170010] },
  { key: '#4', label: '4', from: [10, 10], to: [150010, 170010.05] },
];

describe('the pairs of a fit', () => {
  it('lists a row per pair, with what the fit leaves at it', () => {
    const fit = fitOf(pairs, new Set(), modelOf('helmert', null), 0.02);
    const rows = rowsOf(pairs, new Set(), fit);
    expect(rows.map((row) => row.key)).toEqual(['#1', '#2', '#3', '#4']);
    expect(rows.every((row) => row.length !== null)).toBe(true);
    // The pair that is 5 cm off is the one outside a tolerance of 2 cm, and the one to leave out first.
    expect(rows.filter((row) => row.outside).map((row) => row.key)).toEqual(['#4']);
    expect(rows.filter((row) => row.suggested).map((row) => row.key)).toEqual(['#4']);
  });

  it('computes again without a pair that is left out, and still shows its distance', () => {
    const unused = new Set(['#4']);
    const fit = fitOf(pairs, unused, modelOf('helmert', null), 0.01)!;
    if (!fit.ok) throw new Error('refused');
    expect(worstOf(fit)).toBeLessThan(1e-9);
    const rows = rowsOf(pairs, unused, fit);
    expect(rows[3]).toMatchObject({ used: false, outside: true });
    expect(rows[3].length).toBeCloseTo(0.05, 6);
  });

  it('has no model for a given scale that is no number, and refuses what it cannot fit', () => {
    expect(modelOf('helmertGiven', null)).toBeNull();
    expect(fitOf(pairs, new Set(), modelOf('helmertGiven', null), null)).toBeNull();
    expect(modelOf('helmertGiven', 1.5)).toEqual({ kind: 'helmert', scale: 1.5 });
    const one = fitOf(pairs.slice(0, 1), new Set(), modelOf('helmert', null), null)!;
    expect(one.ok).toBe(false);
    expect(rowsOf(pairs.slice(0, 1), new Set(), one)[0].length).toBeNull();
  });
});
