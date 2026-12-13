import { describe, expect, it } from 'vitest';
import { plannedPaths, plannedTransform } from './planned-lines';

describe('plannedPaths (surveying PRD D17)', () => {
  it('makes one path of each kind, from the first point', () => {
    const at = (x: number, y: number): readonly [number, number, number] => [150_000 + x, 170_000 + y, 0];
    const paths = plannedPaths({ add: [{ vertices: [at(0, 0), at(10, 5.1234567)], closed: false }, { vertices: [at(1, 1), at(2, 1), at(2, 2)], closed: true }], remove: [], byHand: [{ vertices: [at(3, 3), at(4, 4)], closed: false }] });
    expect(paths).toEqual({ origin: [150_000, 170_000], add: 'M0 0L10 5.1235M1 1L2 1L2 2L1 1', remove: '', byHand: 'M3 3L4 4' });
  });

  it('bends an arc', () => {
    const [start, ...rest] = plannedPaths({ add: [], remove: [{ vertices: [[0, 0, 1], [2, 0, 0]], closed: false }], byHand: [] })!.remove.slice(1).split('L');
    expect(start).toBe('0 0');
    expect(rest.length).toBeGreaterThan(8);
    expect(rest.at(-1)).toBe('2 0');
  });

  it('is nothing when nothing would change', () => expect(plannedPaths({ add: [], remove: [], byHand: [] })).toBeNull());
});

describe('plannedTransform', () => {
  it('puts the paths where the view has them, turned as the view is', () => {
    // A view that is turned a quarter, 2 pixels a metre.
    const transform = plannedTransform([100, 50], ([x, y]) => [2 * y + 7, 2 * x + 9]);
    expect(transform).toBe('matrix(0 2 2 0 107 209)');
  });
});
