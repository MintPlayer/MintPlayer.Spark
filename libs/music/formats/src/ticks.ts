import type { Fraction } from '@mintplayer/music-model';
import { fraction } from '@mintplayer/music-model';

// The readers count time in whole ticks, so that hostile divisions cannot make fractions that overflow. A whole note holds 128ths, triplets,
// quintuplets, septuplets and nonuplets exactly; anything finer is rounded.

export const WHOLE = 40_320;
export const QUARTER = WHOLE / 4;

export const ticksOf = (time: Fraction): number => Math.round((time[0] * WHOLE) / time[1]);
export const fromTicks = (ticks: number): Fraction => fraction(ticks, WHOLE);

export interface MeterShape {
  readonly beats: number;
  readonly unit: number;
}

export const meterTicks = (meter: MeterShape): number => Math.round((meter.beats * WHOLE) / meter.unit);

/** The meter of a bar that holds this much, in quarters when it can: a pickup of one quarter is 1/4. */
export function meterOfLength(ticks: number): MeterShape {
  let beats = Math.max(1, Math.ceil(ticks / (WHOLE / 64)));
  let unit = 64;
  while (unit > 4 && beats % 2 === 0) {
    beats /= 2;
    unit /= 2;
  }
  return { beats, unit };
}

/** A length that one note has, with one dot at most: a tuplet of this length is full. */
export function isPlain(ticks: number): boolean {
  let rest = WHOLE / 128;
  if (ticks % rest !== 0) return false;
  rest = ticks / rest;
  while (rest % 2 === 0 && rest > 0) rest /= 2;
  return rest === 1 || rest === 3;
}
