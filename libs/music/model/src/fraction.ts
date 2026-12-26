/** An exact number of whole notes, as [numerator, denominator] in lowest terms: a quarter is [1, 4]. The denominator is positive. */
export type Fraction = readonly [number, number];

export const ZERO: Fraction = [0, 1];

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

export function fraction(n: number, d = 1): Fraction {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d) || d === 0) throw new RangeError(`Not an exact fraction: ${n}/${d}`);
  if (n === 0) return ZERO;
  const by = gcd(Math.abs(n), Math.abs(d)) * Math.sign(d);
  return [n / by, d / by];
}

export const add = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
export const subtract = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
export const multiply = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[0], a[1] * b[1]);
export const divide = (a: Fraction, b: Fraction): Fraction => fraction(a[0] * b[1], a[1] * b[0]);

/** Negative when a comes first, 0 when they are equal. */
export const compare = (a: Fraction, b: Fraction): number => a[0] * b[1] - b[0] * a[1];
export const equals = (a: Fraction, b: Fraction): boolean => a[0] === b[0] && a[1] === b[1];
export const earliest = (a: Fraction, b: Fraction): Fraction => (compare(a, b) <= 0 ? a : b);
export const latest = (a: Fraction, b: Fraction): Fraction => (compare(a, b) >= 0 ? a : b);

export const toNumber = (a: Fraction): number => a[0] / a[1];

/** How many times b fits in a, rounded down. */
export const timesIn = (a: Fraction, b: Fraction): number => Math.floor((a[0] * b[1]) / (a[1] * b[0]));

export const isMultiple = (a: Fraction, of: Fraction): boolean => (a[0] * of[1]) % (a[1] * of[0]) === 0;

/** The multiple of `grid` that is nearest to a number of whole notes. */
export const nearest = (value: number, grid: Fraction): Fraction => fraction(Math.round((value * grid[1]) / grid[0]) * grid[0], grid[1]);
