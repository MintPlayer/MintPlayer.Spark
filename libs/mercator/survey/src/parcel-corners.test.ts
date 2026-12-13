import { describe, expect, it } from 'vitest';
import { letterName, nameCorners } from './parcel-corners';

// Invented coordinates at the size of Lambert 72 ones.
const X = 150_000;
const Y = 170_000;
const at = (x: number, y: number): [number, number] => [X + x, Y + y];

describe('letters for corners without a point (surveying PRD D24)', () => {
  it('counts a to z, then aa, ab', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(letterName)).toEqual(['a', 'b', 'z', 'aa', 'ab', 'az', 'ba', 'zz', 'aaa']);
  });
});

describe('the names of the corners (surveying PRD D24)', () => {
  it('calls a corner after the point on it, within a millimetre, and the rest a, b, c over all parcels', () => {
    const left = [at(0, 0), at(10, 0), at(10, 10), at(0, 10)];
    const right = [at(10, 0), at(20, 0), at(20, 10), at(10, 10)];
    const points = [
      { number: '12', x: X, y: Y },
      { number: '13', x: X + 10.0004, y: Y - 0.0003 },
      { number: '99', x: X + 20.01, y: Y },
    ];
    const names = nameCorners([left, right], points, 0.001);
    // The corner at (10, 10) is lettered once and keeps its letter in the second parcel; (20, 0) is 1 cm off its point.
    expect(names).toEqual([
      ['12', '13', 'a', 'b'],
      ['13', 'c', 'd', 'a'],
    ]);
  });

  it('takes the nearest of two points on a corner, and the lower number when they are as near', () => {
    const corners = [at(0, 0)];
    expect(nameCorners([corners], [{ number: '5', x: X + 0.0008, y: Y }, { number: '7', x: X + 0.0002, y: Y }], 0.001)).toEqual([['7']]);
    expect(nameCorners([corners], [{ number: '8', x: X + 0.0005, y: Y }, { number: '3', x: X - 0.0005, y: Y }], 0.001)).toEqual([['3']]);
  });

  it('does not give a letter that is the number of a point on a corner', () => {
    const names = nameCorners([[at(0, 0), at(5, 0), at(5, 5)]], [{ number: 'a', x: X + 5, y: Y }], 0.001);
    expect(names).toEqual([['b', 'a', 'c']]);
  });
});
