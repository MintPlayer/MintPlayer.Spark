import { describe, expect, it } from 'vitest';
import { pairByNumber } from './pair-points';

const p = (number: string, x: number, y: number) => ({ number, x, y });

describe('pairing points by number (D21)', () => {
  it('pairs the numbers both sides have, in the numbers\' order', () => {
    const { pairs, ambiguous, unmatched } = pairByNumber([p('10', 1, 1), p('2', 2, 2), p('9', 3, 3), p('', 4, 4)], [p('2', 150000, 170000), p('10', 150001, 170001)]);
    expect(pairs).toEqual([
      { number: '2', from: [2, 2], to: [150000, 170000] },
      { number: '10', from: [1, 1], to: [150001, 170001] },
    ]);
    expect(ambiguous).toEqual([]);
    expect(unmatched).toBe(1);
  });

  it('names a number that occurs twice on a side, and does not pair it', () => {
    const { pairs, ambiguous } = pairByNumber([p('1', 0, 0), p('1', 1, 1), p('2', 5, 5)], [p('1', 10, 10), p('2', 20, 20), p('2', 30, 30)]);
    expect(pairs).toEqual([]);
    expect(ambiguous).toEqual([
      { number: '1', side: 'from', count: 2 },
      { number: '2', side: 'to', count: 2 },
    ]);
  });
});
