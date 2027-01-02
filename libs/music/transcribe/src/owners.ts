import { RATE } from './filters';
import { transform } from './fourier';
import type { HeardNote } from './notes';

// Which notes of a part of a splitter are its own (docs/mintbeats_notes_and_tracks_PRD.md D103). Each part is heard apart, and a little of the others is left in it.

const SIZE = 8192;
/** Seconds that are looked at, around the beginning of a note. */
const [BEFORE, AFTER] = [0.05, 0.3];
/** The tone itself and the first two above it. */
const HARMONICS = [1, 2, 3];
/** Half a semitone. */
const HALF = 2 ** (0.5 / 12);

const LENGTH = Math.round((BEFORE + AFTER) * RATE);
const FADE = Float64Array.from({ length: LENGTH }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / LENGTH));

/** The power of each frequency around `second`, for two sounds at once. */
function powers(a: Float32Array, b: Float32Array, second: number): readonly [Float64Array, Float64Array] {
  const [real, imaginary] = [new Float64Array(SIZE), new Float64Array(SIZE)];
  const start = Math.round((second - BEFORE) * RATE);
  for (let i = Math.max(0, -start); i < LENGTH; i++) {
    real[i] = (a[start + i] ?? 0) * FADE[i];
    imaginary[i] = (b[start + i] ?? 0) * FADE[i];
  }
  transform(real, imaginary);
  const [first, second_] = [new Float64Array(SIZE / 2), new Float64Array(SIZE / 2)];
  for (let i = 0; i < SIZE / 2; i++) {
    const m = (SIZE - i) % SIZE;
    first[i] = (real[i] + real[m]) ** 2 + (imaginary[i] - imaginary[m]) ** 2;
    second_[i] = (imaginary[i] + imaginary[m]) ** 2 + (real[i] - real[m]) ** 2;
  }
  return [first, second_];
}

/** How loud a key and its first harmonics are. */
function loudness(power: Float64Array, key: number): number {
  const tone = 440 * 2 ** ((key - 69) / 12);
  let sum = 0;
  for (const harmonic of HARMONICS) {
    const at = (tone * harmonic * SIZE) / RATE;
    const from = Math.round(at / HALF);
    const until = Math.max(from, Math.round(at * HALF));
    for (let i = from; i <= until && i < power.length; i++) sum += power[i];
  }
  return sum;
}

/** A note is a part's own when the part has at least so much of all the sound at its key. */
const OWN = 0.1;

/** The notes that each part plays itself, of those that were heard in it. `sounds` are the parts, in the same order, with one channel at RATE. */
export function ownNotesOf(heard: readonly (readonly HeardNote[])[], sounds: readonly Float32Array[]): readonly (readonly HeardNote[])[] {
  return heard.map((notes, part) => {
    let at = Number.NaN;
    let there: Float64Array[] = [];
    return notes.filter((note) => {
      // Notes that begin together look at the same sound.
      if (note.from !== at) {
        at = note.from;
        there = [];
        for (let p = 0; p < sounds.length; p += 2) there.push(...powers(sounds[p], sounds[p + 1] ?? new Float32Array(0), at));
      }
      const loud = sounds.map((_, p) => loudness(there[p], note.key));
      return loud[part] >= OWN * loud.reduce((sum, l) => sum + l, 0);
    });
  });
}
