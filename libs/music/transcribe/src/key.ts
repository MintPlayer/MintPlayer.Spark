import type { HeardNote } from './notes';

/** A key as a song has it: `fifths` counts its sharps, or its flats when negative. */
export interface HeardKey {
  readonly fifths: number;
  readonly mode: 'major' | 'minor';
}

/** How well each semitone above the first note of a key fits in it (Krumhansl and Kessler, 1982). */
const PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
} as const;
const FEWEST = 8;

/** How alike two rows of numbers go up and down, from -1 to 1. */
function alike(a: readonly number[], b: readonly number[]): number {
  const mean = (row: readonly number[]): number => row.reduce((sum, v) => sum + v, 0) / row.length;
  const [middleA, middleB] = [mean(a), mean(b)];
  let [both, ownA, ownB] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i] - middleA, b[i] - middleB];
    both += x * y;
    ownA += x * x;
    ownB += y * y;
  }
  return both / Math.sqrt(ownA * ownB);
}

/** The signature of the major key on a semitone above C: six flats rather than six sharps. */
function fifthsOf(tonic: number): number {
  const sharps = (tonic * 7) % 12;
  return sharps > 5 ? sharps - 12 : sharps;
}

/**
 * The one key that the notes fit best (docs/mintbeats_notes_and_tracks_PRD.md D85). Null for too little to say anything. It is a guess that somebody can
 * correct: a key and its neighbours share all notes but one.
 */
export function keyOf(notes: readonly HeardNote[]): HeardKey | null {
  if (notes.length < FEWEST) return null;
  const sounds = Array.from({ length: 12 }, () => 0);
  for (const { key, from, to, level } of notes) sounds[key % 12] += (to - from) * level;
  if (sounds.every((s) => s === sounds[0])) return null;
  let best: { readonly key: HeardKey; readonly fit: number } | null = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    const above = sounds.map((_, i) => sounds[(tonic + i) % 12]);
    for (const mode of ['major', 'minor'] as const) {
      const fit = alike(above, PROFILES[mode]);
      // A minor key has the signature of the major one that lies three semitones above it.
      if (best === null || fit > best.fit) best = { key: { fifths: fifthsOf(mode === 'major' ? tonic : (tonic + 3) % 12), mode }, fit };
    }
  }
  return best === null ? null : best.key;
}
