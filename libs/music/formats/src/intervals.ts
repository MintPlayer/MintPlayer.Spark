import type { Pitch } from '@mintplayer/music-model';
import { fromMidi, toDiatonic, toMidi } from '@mintplayer/music-model';

// Transposing instruments: an interval is semitones, and the staff steps they are written as.

const STEPS = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6] as const;

/** The usual spelling of an interval: two semitones are one step (a second), nine are five (a sixth). */
export const stepsOf = (semitones: number): number =>
  Math.sign(semitones) * (STEPS[Math.abs(semitones) % 12] + 7 * Math.floor(Math.abs(semitones) / 12)) || 0;

/** Moves a pitch by an interval, keeping the spelling that the interval gives. */
export function shift(pitch: Pitch, semitones: number, steps: number): Pitch {
  const diatonic = toDiatonic(pitch) + steps;
  const octave = Math.floor(diatonic / 7);
  const step = diatonic - octave * 7;
  const alter = toMidi(pitch) + semitones - toMidi({ step, alter: 0, octave });
  return Math.abs(alter) <= 2 ? { step, alter, octave } : fromMidi(toMidi(pitch) + semitones);
}

/** What an interval does to a key signature, brought back within seven sharps or flats. */
export function shiftFifths(fifths: number, semitones: number, steps: number): number {
  let next = fifths + 7 * semitones - 12 * steps;
  while (next > 7) next -= 12;
  while (next < -7) next += 12;
  return next || 0;
}
