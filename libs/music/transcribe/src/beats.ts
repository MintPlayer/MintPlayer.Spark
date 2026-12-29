import type { Beat } from './beat';
import { agree } from './beat';
import { RATE } from './filters';
import { transform } from './fourier';

// Where the beats of a recording are (docs/mintbeats_notes_and_tracks_PRD.md D86): what comes before and after the network Beat This! (MIT, see
// NOTICE.md), after its own code.

const SIZE = 1024;
const STEP = 441;
/** Frames in a second. */
const PACE = RATE / STEP;
export const BANDS = 128;
/** The frames that the network hears at once: 30 seconds. */
export const SPAN = 1500;
/** It says nothing good about its first and last frames. */
const EDGE = 6;
const [LOWEST, HIGHEST] = [30, 11_000];
/** A beat is the most likely one of so many frames on either side: 70 ms. */
const NEAR = 3;

/** The mel scale of Slaney: straight up to 1000 Hz, and a logarithm above it. */
const toMel = (hz: number): number => (hz < 1000 ? (hz * 3) / 200 : 15 + (27 * Math.log(hz / 1000)) / Math.log(6.4));
const toHz = (mel: number): number => (mel < 15 ? (mel * 200) / 3 : 1000 * 6.4 ** ((mel - 15) / 27));

interface Band {
  readonly from: number;
  readonly weights: readonly number[];
}

function bands(): readonly Band[] {
  const [low, high] = [toMel(LOWEST), toMel(HIGHEST)];
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => toHz(low + ((high - low) * i) / (BANDS + 1)));
  return Array.from({ length: BANDS }, (_, b): Band => {
    const [left, middle, right] = [edges[b], edges[b + 1], edges[b + 2]];
    const from = Math.ceil((left * SIZE) / RATE);
    const weights: number[] = [];
    for (let i = from; (i * RATE) / SIZE < right; i++) {
      const hz = (i * RATE) / SIZE;
      weights.push(Math.max(0, Math.min((hz - left) / (middle - left), (right - hz) / (right - middle))));
    }
    return { from, weights };
  });
}

/** How loud each band is, 50 times a second: at `frame * BANDS + band`. */
export function bandsOf(sound: Float32Array): Float32Array {
  if (sound.length <= SIZE / 2) return new Float32Array(0);
  const frames = 1 + Math.floor(sound.length / STEP);
  const all = bands();
  const hann = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const [real, imaginary] = [new Float64Array(SIZE), new Float64Array(SIZE)];
  const out = new Float32Array(frames * BANDS);
  const last = sound.length - 1;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < SIZE; i++) {
      // Before its start and after its end the sound is mirrored.
      const at = Math.abs(f * STEP + i - SIZE / 2);
      real[i] = sound[at > last ? 2 * last - at : at] * hann[i];
    }
    imaginary.fill(0);
    transform(real, imaginary);
    for (let b = 0; b < BANDS; b++) {
      const { from, weights } = all[b];
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i] * Math.hypot(real[from + i], imaginary[from + i]);
      out[f * BANDS + b] = Math.log1p((1000 * sum) / Math.sqrt(SIZE));
    }
  }
  return out;
}

/** Where the stretches begin that the network hears one by one. The first one begins before the sound. */
export function stretchesOf(frames: number): readonly number[] {
  const starts: number[] = [];
  for (let start = -EDGE; start < frames - EDGE; start += SPAN - 2 * EDGE) starts.push(start);
  if (frames > SPAN - 2 * EDGE) starts[starts.length - 1] = frames - (SPAN - EDGE);
  return starts;
}

/** The bands of a stretch, with silence where there is no sound. */
export function stretchAt(picture: Float32Array, start: number): Float32Array {
  const out = new Float32Array(SPAN * BANDS);
  const from = Math.max(0, start);
  out.set(picture.subarray(from * BANDS, (start + SPAN) * BANDS), (from - start) * BANDS);
  return out;
}

/** For each frame of the recording, above 0 when it is more likely than not. */
export class BeatHearing {
  private readonly beat: Float32Array;
  private readonly down: Float32Array;

  constructor(private readonly frames: number) {
    this.beat = new Float32Array(frames).fill(-1000);
    this.down = new Float32Array(frames).fill(-1000);
  }

  add(start: number, beat: Float32Array, down: Float32Array): void {
    for (let i = EDGE; i < SPAN - EDGE; i++) {
      const f = start + i;
      // Where two stretches overlap, the first one that came counts.
      if (f < 0 || f >= this.frames || this.beat[f] !== -1000) continue;
      this.beat[f] = beat[i];
      this.down[f] = down[i];
    }
  }

  /** In seconds. The first beats of the bars are some of the beats. */
  times(): HeardBeats {
    const beats = peaksOf(this.beat);
    const downs = new Set<number>();
    for (const d of peaksOf(this.down)) {
      let best = 0;
      for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i] - d) < Math.abs(beats[best] - d)) best = i;
      if (beats.length > 0) downs.add(best);
    }
    return { beats: beats.map((f) => f / PACE), downs: [...downs].sort((a, b) => a - b) };
  }
}

/** Two peaks beside each other are one, between them. */
function peaksOf(level: Float32Array): readonly number[] {
  const peaks: number[] = [];
  let size = 0;
  for (let f = 0; f < level.length; f++) {
    if (level[f] <= 0) continue;
    let isTop = true;
    for (let i = Math.max(0, f - NEAR); i <= Math.min(level.length - 1, f + NEAR) && isTop; i++) isTop = level[i] <= level[f];
    if (!isTop) continue;
    const before = peaks.length - 1;
    if (before >= 0 && f - peaks[before] <= 1) {
      peaks[before] = (peaks[before] * size + f) / (size + 1);
      size++;
    } else {
      peaks.push(f);
      size = 1;
    }
  }
  return peaks;
}

export interface HeardBeats {
  readonly beats: readonly number[];
  /** Which of the beats are the first of a bar. */
  readonly downs: readonly number[];
}

const FEWEST = 8;
/** The bars that must have as many beats as most have, before that is taken for the meter: then it was right for 35 of 36 pieces (S26). */
const AGREED = 0.9;
/** The tempo is looked for this near the usual distance between two beats. */
const AROUND = 0.04;
/** Nearly all music that was made on a computer has a whole number: it is taken when it fits this well beside the best one. */
const WHOLE = 0.9;

/**
 * One steady beat through what was heard. Null for too few beats. `start` is the second of the first note: the bar that is given is the last one that begins
 * at or before it.
 */
export function steadyBeat({ beats, downs }: HeardBeats, start: number): Beat | null {
  if (beats.length < FEWEST) return null;
  const gaps = beats.slice(1).map((t, i) => t - beats[i]);
  const middle = [...gaps].sort((a, b) => a - b)[gaps.length >> 1];
  const near = gaps.filter((g) => Math.abs(g / middle - 1) < 0.1);
  const usual = (60 * near.length) / near.reduce((sum, g) => sum + g, 0);

  // All beats together say the tempo: here and there one is missing or is one too many, so they can't be counted from the first to the last.
  const all = beats.map((at) => ({ at, weight: 1 }));
  const fit = (bpm: number): number => agree(all, bpm / 60).strength;
  const step = Math.min(0.1, 3 / (beats[beats.length - 1] - beats[0]));
  let exact = usual;
  for (let bpm = usual * (1 - AROUND); bpm <= usual * (1 + AROUND); bpm += step) if (fit(bpm) > fit(exact)) exact = bpm;
  const whole = Math.round(exact);
  const bpm = fit(whole) > WHOLE * fit(exact) ? whole : Math.round(exact * 10) / 10;
  const beat = 60 / bpm;
  const origin = agree(all, 1 / beat).phase * beat;

  // How many beats most bars have, and on which of them a bar begins.
  const bars = new Map<number, number>();
  for (let i = 1; i < downs.length; i++) bars.set(downs[i] - downs[i - 1], (bars.get(downs[i] - downs[i - 1]) ?? 0) + 1);
  const [most, times] = [...bars].reduce((a, b) => (b[1] > a[1] ? b : a), [4, 0]);
  const inBar = most === 3 ? 3 : 4;
  const votes = Array.from({ length: inBar }, () => 0);
  for (const d of downs) {
    const place = Math.round((beats[d] - origin) / beat) % inBar;
    votes[place < 0 ? place + inBar : place]++;
  }
  const first = origin + votes.indexOf(Math.max(...votes)) * beat;
  const bar = inBar * beat;
  const isAgreed = most === inBar && downs.length > FEWEST / 2 && times >= AGREED * (downs.length - 1);
  return {
    bpm,
    // A first note that is a little early still is in its bar.
    first: first + Math.floor((start - first + beat / 5) / bar) * bar,
    ...(isAgreed ? { inBar } : {}),
  };
}
