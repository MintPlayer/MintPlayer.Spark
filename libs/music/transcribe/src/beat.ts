import type { HeardNote } from './notes';

export interface Beat {
  /** Quarter notes in a minute. */
  readonly bpm: number;
  /** The second of a beat: the last one at or before the first note. */
  readonly first: number;
  /** How many quarter notes a bar has, when that is sure enough. `first` then begins a bar. */
  readonly inBar?: number;
}

const [SLOWEST, FASTEST] = [60, 200];
/** What music without another hint is most often near. */
const USUAL = 115;
/** Notes also begin between the beats: at halves and quarters of one. */
const PARTS = [[1, 1], [2, 0.8], [4, 0.5]] as const;
/** So many seconds are enough to find about how fast it is; the rest only makes it more precise. */
const STRETCH = 45;
/** Below this key a note is more often on the beat: a bass. */
const LOW = 52;
/** How much the first note counts beside all of them, to say where the beat is. */
const FIRST = 0.2;
/** Seconds: a note that is longer says no more about the beat. */
const LONG = 1;

/** How much a note says about where the beats are: long and low ones the most. */
const weightOf = (n: HeardNote, longest: number): number => n.level * Math.min(n.to - n.from, longest) * (n.key < LOW ? 3 : 1);

export interface Weighed {
  readonly at: number;
  readonly weight: number;
}

/** How well beginnings agree on a time that comes back so often in a second, and where in it they are, from 0 to 1. */
export function agree(notes: readonly Weighed[], rate: number): { readonly strength: number; readonly phase: number } {
  let x = 0;
  let y = 0;
  let all = 0;
  for (const { at, weight } of notes) {
    const angle = 2 * Math.PI * rate * at;
    x += weight * Math.cos(angle);
    y += weight * Math.sin(angle);
    all += weight;
  }
  return { strength: Math.hypot(x, y) / all, phase: Math.atan2(y, x) / (2 * Math.PI) };
}

function fit(notes: readonly Weighed[], bpm: number): number {
  const octaves = Math.log2(bpm / USUAL);
  return PARTS.reduce((sum, [part, weight]) => sum + weight * agree(notes, (bpm / 60) * part).strength, 0) * Math.exp(-0.5 * (octaves / 0.8) ** 2);
}

function fastest(notes: readonly Weighed[], from: number, to: number): number {
  // Steps so small that the last note is at most a tenth of a quarter of a beat off.
  const step = Math.min(0.5, 1.5 / (notes[notes.length - 1].at - notes[0].at));
  let best = { bpm: from, fit: -1 };
  for (let bpm = from; bpm <= to; bpm += step) {
    const now = fit(notes, bpm);
    if (now > best.fit) best = { bpm, fit: now };
  }
  return best.bpm;
}

/**
 * The steady beat that the beginnings of the notes fit best, for music that keeps its tempo. Null for too little to say anything.
 * It is a guess that somebody can correct: twice or half as fast fits nearly as well.
 */
export function beatOf(notes: readonly HeardNote[]): Beat | null {
  if (notes.length < 8 || notes[notes.length - 1].from - notes[0].from < 2) return null;
  const all = notes.map((n): Weighed => ({ at: n.from, weight: weightOf(n, LONG) }));
  const middle = all[all.length >> 1].at;
  const part = all.filter((n) => Math.abs(n.at - middle) < STRETCH / 2);
  const stretch = part.length < 8 || part[part.length - 1].at - part[0].at < 2 ? all : part;
  const about = fastest(stretch, SLOWEST, FASTEST);
  const exact = fastest(all, about - 0.6, about + 0.6);
  // Nearly all music that was made on a computer has a whole number.
  const whole = Math.round(exact);
  const bpm = fit(all, whole) > 0.9 * fit(all, exact) ? whole : Math.round(exact * 10) / 10;

  // Where the beat is: first the grid of quarters of a beat that the notes lie on, then which of its lines has the most. The long notes and the low
  // ones say more about that than the many between them.
  const beat = 60 / bpm;
  const quarter = beat / 4;
  const grid = agree(notes.map((n): Weighed => ({ at: n.from, weight: n.level })), 1 / quarter).phase * quarter;
  const lineOf = (n: HeardNote): number => (((Math.round((n.from - grid) / quarter) % 4) + 4) % 4);
  const sums = [0, 0, 0, 0];
  for (const n of notes) sums[lineOf(n)] += weightOf(n, 2 * beat);
  // Most music begins on a beat.
  sums[lineOf(notes[0])] += FIRST * sums.reduce((sum, s) => sum + s, 0);
  const phase = grid + sums.indexOf(Math.max(...sums)) * quarter;
  // A first note that is a little early still is on its beat.
  return { bpm, first: phase + Math.floor((notes[0].from - phase) / beat + 0.2) * beat };
}
