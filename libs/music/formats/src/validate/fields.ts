import type { BendPoint, Fraction, Pitch, Technique } from '@mintplayer/music-model';
import { fraction, MAX_BEND, MAX_BEND_POINTS, MAX_STRINGS, MIN_PART, SLIDES_IN, SLIDES_OUT, TAB_LINKS, toMidi, VIBRATOS } from '@mintplayer/music-model';
import { LIMITS } from '../limits';

// Checks of single values. Each one copies what it accepts, so that what comes out holds nothing that was not asked for.

export class Invalid extends Error {
  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`${path}: ${reason}`);
  }
}

export type Check<T> = (value: unknown, path: string) => T;

export function fail(path: string, reason: string): never {
  throw new Invalid(path, reason);
}

export function object(value: unknown, path: string): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'not an object');
  return value as Record<string, unknown>;
}

/** An object with a check for each of its fields; other fields are dropped. */
export function shape<T extends object>(checks: { readonly [K in keyof T]-?: Check<T[K]> }): Check<T> {
  return (value, path) => {
    const source = object(value, path);
    const result: Record<string, unknown> = {};
    for (const name of Object.keys(checks)) {
      const own = Object.hasOwn(source, name) ? source[name] : undefined;
      const checked = (checks as unknown as Record<string, Check<unknown>>)[name](own, `${path}.${name}`);
      if (checked !== undefined) result[name] = checked;
    }
    return result as T;
  };
}

export const list =
  <T>(check: Check<T>, most: number, least = 0): Check<readonly T[]> =>
  (value, path) => {
    if (!Array.isArray(value) || value.length > most || value.length < least) fail(path, `not a list of ${least} to ${most}`);
    return (value as unknown[]).map((item, i) => check(item, `${path}[${i}]`));
  };

export const optional =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value, path) =>
    value === undefined ? undefined : check(value, path);

/** For what songs did not have before: a song without it is as if it says `instead`. */
export const absent =
  <T>(check: Check<T>, instead: T): Check<T> =>
  (value, path) =>
    value === undefined ? instead : check(value, path);

export const nullable =
  <T>(check: Check<T>): Check<T | null> =>
  (value, path) =>
    value === null ? null : check(value, path);

export const number =
  (low: number, high: number): Check<number> =>
  (value, path) => {
    if (typeof value !== 'number' || !(value >= low && value <= high)) fail(path, `not a number from ${low} to ${high}`);
    return value as number;
  };

export const integer =
  (low: number, high: number): Check<number> =>
  (value, path) => {
    const result = number(low, high)(value, path);
    if (!Number.isInteger(result)) fail(path, 'not a whole number');
    return result;
  };

export const boolean: Check<boolean> = (value, path) => (typeof value === 'boolean' ? value : fail(path, 'not true or false'));

export const text =
  (most: number): Check<string> =>
  (value, path) =>
    typeof value === 'string' && value.length <= most ? value : fail(path, `not a text of at most ${most}`);

export const oneOf =
  <T extends string>(...values: readonly T[]): Check<T> =>
  (value, path) =>
    values.includes(value as T) ? (value as T) : fail(path, `not one of ${values.join(', ')}`);

/** Ids are keys of objects: a name that every object has, such as `constructor`, would reach into it. */
export const id: Check<string> = (value, path) =>
  typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(value) && !(value in {}) && value !== 'prototype' ? value : fail(path, 'not an id');

/** Every denominator divides this: 128ths and the tuplets up to thirteen. Others would make fractions that overflow when they are added. */
const DENOMINATORS = 128 * 9 * 5 * 7 * 11 * 13;
/** In whole notes: far past the longest song. */
const LONGEST = 1_000_000;

export const time: Check<Fraction> = (value, path) => {
  if (!Array.isArray(value) || value.length !== 2) fail(path, 'not a fraction');
  const [n, d] = value as unknown[];
  if (!Number.isInteger(n) || !Number.isInteger(d)) fail(path, 'not a fraction');
  const [top, bottom] = [n as number, d as number];
  if (bottom <= 0 || DENOMINATORS % bottom !== 0 || top < 0 || top / bottom > LONGEST) fail(path, 'not a time');
  return fraction(top, bottom);
};

export const length: Check<Fraction> = (value, path) => {
  const result = time(value, path);
  return result[0] > 0 ? result : fail(path, 'not a length');
};

const bendPoints = list(shape<BendPoint>({ at: number(0, 1), semitones: number(0, MAX_BEND) }), MAX_BEND_POINTS, 1);

const technique = shape<Technique>({
  link: optional(oneOf(...TAB_LINKS)),
  bend: optional((value, path) => {
    const points = bendPoints(value, path);
    return points.every((p, i) => i === 0 || p.at >= points[i - 1].at) ? points : fail(path, 'not in order');
  }),
  vibrato: optional(oneOf(...VIBRATOS)),
  mute: optional(boolean),
  slideIn: optional(oneOf(...SLIDES_IN)),
  slideOut: optional(oneOf(...SLIDES_OUT)),
});

const pitchShape = shape<Pitch>({
  step: integer(0, 6),
  alter: integer(-2, 2),
  octave: integer(-2, 10),
  string: optional(integer(1, MAX_STRINGS)),
  technique: optional(technique),
  part: optional(number(MIN_PART, 1)),
});

export const pitch: Check<Pitch> = (value, path) => {
  const result = pitchShape(value, path);
  const key = toMidi(result);
  return key >= 0 && key <= 127 ? result : fail(path, 'not a key from 0 to 127');
};

export const pitches: Check<readonly Pitch[]> = list(pitch, LIMITS.pitches, 1);
