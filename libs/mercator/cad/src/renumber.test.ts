import { describe, expect, it } from 'vitest';
import { cornersFrom, inNumberOrder, pointsOnCorners, renumber, type NumberedPoint, type RenumberRule } from './renumber';

// Renumber (docs/mercator_surveying_PRD.md D5).

const points = (...numbers: string[]): NumberedPoint[] => numbers.map((number, i) => ({ handle: String(i), number }));
const none = (): boolean => false;
const count = (first: string, step = 1, existing: 'skip' | 'use' = 'skip'): RenumberRule => ({ by: 'count', first, step, existing });
const offset = (by: number, existing: 'skip' | 'use' = 'skip'): RenumberRule => ({ by: 'offset', offset: by, existing });
const result = (of: readonly NumberedPoint[], rule: RenumberRule, taken: (number: string) => boolean = none) => {
  const { numbers, kept } = renumber(of, rule, taken);
  return { numbers: of.map((point) => numbers.get(point.handle) ?? `(${point.number})`), kept };
};

describe('renumber, counting', () => {
  it('counts on from the first number, by the step', () => {
    expect(result(points('7', '', 'x'), count('100'))).toEqual({ numbers: ['100', '101', '102'], kept: 0 });
    expect(result(points('1', '2', '3'), count('P08', 2))).toEqual({ numbers: ['P08', 'P10', 'P12'], kept: 0 });
    expect(result(points('1', '2', '3'), count('P'))).toEqual({ numbers: ['P', 'P1', 'P2'], kept: 0 });
  });

  it('leaves a point that has its number already out of the change', () => {
    expect(result(points('1', '3', '3'), count('1'))).toEqual({ numbers: ['(1)', '2', '(3)'], kept: 0 });
  });

  it('skips a number that exists, or uses it', () => {
    const taken = (number: string): boolean => ['2', '3'].includes(number);
    expect(result(points('a', 'b'), count('1'), taken).numbers).toEqual(['1', '4']);
    expect(result(points('a', 'b'), count('1', 1, 'use'), taken).numbers).toEqual(['1', '2']);
  });

  it('keeps the numbers of the points left when counting down ends at 0', () => {
    expect(result(points('a', 'b', 'c', 'd'), count('1', -1))).toEqual({ numbers: ['1', '0', '(c)', '(d)'], kept: 2 });
  });

  it('refuses a step of 0, which would never end', () => {
    expect(() => renumber(points('1'), count('1', 0), none)).toThrow(RangeError);
  });
});

describe('renumber, adding an amount', () => {
  it('adds it to each number, and keeps what cannot change', () => {
    expect(result(points('5', 'P09', 'nail', ''), offset(100))).toEqual({ numbers: ['105', 'P109', '(nail)', '()'], kept: 2 });
    expect(result(points('5', '20'), offset(-10))).toEqual({ numbers: ['(5)', '10'], kept: 1 });
  });

  it('lets the points take each other’s numbers', () => {
    expect(result(points('1', '2', '3'), offset(1))).toEqual({ numbers: ['2', '3', '4'], kept: 0 });
  });

  it('keeps a point whose new number exists, and so the ones that wanted its number', () => {
    const taken = (number: string): boolean => number === '4';
    expect(result(points('1', '2', '3', '7'), offset(1), taken)).toEqual({ numbers: ['(1)', '(2)', '(3)', '8'], kept: 3 });
    expect(result(points('1', '2', '3', '7'), offset(1, 'use'), taken)).toEqual({ numbers: ['2', '3', '4', '8'], kept: 0 });
  });
});

describe('inNumberOrder', () => {
  it('counts as people do, with the points without a number last', () => {
    expect(inNumberOrder(points('P10', '', 'p2', '10', '9')).map((point) => point.number)).toEqual(['9', '10', 'p2', 'P10', '']);
  });
});

describe('cornersFrom', () => {
  // Counter-clockwise, as drawn.
  const square: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]];

  it('goes around a closed shape from the corner nearest to the click, either way', () => {
    expect(cornersFrom(square, true, [9, 8], true)).toEqual([[10, 10], [10, 0], [0, 0], [0, 10]]);
    expect(cornersFrom(square, true, [9, 8], false)).toEqual([[10, 10], [0, 10], [0, 0], [10, 0]]);
  });

  it('counts a last corner on the first one once', () => {
    expect(cornersFrom([...square, [0, 0]], false, [0, 0], false)).toEqual(square);
  });

  it('follows an open line from the end nearest to the click', () => {
    expect(cornersFrom(square, false, [1, 9], true)).toEqual([[0, 10], [10, 10], [10, 0], [0, 0]]);
    expect(cornersFrom(square, false, [1, 1], true)).toEqual(square);
  });

  it('tells the direction at national coordinates', () => {
    const far = square.map(([x, y]): [number, number] => [x / 100 + 152345.678, y / 100 + 212345.678]);
    expect(cornersFrom(far, true, far[0], true)[1]).toEqual(far[3]);
  });
});

describe('pointsOnCorners', () => {
  it('takes the first point on each corner, in the corners’ order', () => {
    const at = (name: string, x: number, y: number) => ({ name, x, y });
    const { points: on, empty } = pointsOnCorners([[0, 0], [10, 0], [10, 10]], [at('c', 10, 10.0005), at('a', 0, 0), at('second', 0, 0), at('off', 5, 5)], 0.001);
    expect([on.map((point) => point.name), empty]).toEqual([['a', 'c'], 1]);
  });
});
