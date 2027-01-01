import { RATE } from './filters';
import { transform } from './fourier';
import type { HeardNote } from './notes';

// Whose a note is (docs/mintbeats_notes_and_tracks_PRD.md D82): the mix says that it is there, and the parts of a splitter say which of them plays it.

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

/** For each note the index of the part that has the most sound at its key. Each part has one channel at RATE. */
export function ownersOf(notes: readonly HeardNote[], parts: readonly Float32Array[]): readonly number[] {
  let at = Number.NaN;
  let there: Float64Array[] = [];
  return notes.map((note) => {
    // Notes that begin together look at the same sound.
    if (note.from !== at) {
      at = note.from;
      there = [];
      for (let p = 0; p < parts.length; p += 2) there.push(...powers(parts[p], parts[p + 1] ?? new Float32Array(0), at));
    }
    let owner = 0;
    let most = -1;
    for (let p = 0; p < parts.length; p++) {
      const loud = loudness(there[p], note.key);
      if (loud > most) [most, owner] = [loud, p];
    }
    return owner;
  });
}
