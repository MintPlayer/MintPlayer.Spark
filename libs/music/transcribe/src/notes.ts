import type { Hearing } from './listen';
import { timeOf } from './listen';
import { KEYS } from './net';

// From what the network heard to notes, the way Basic Pitch does it (Apache 2.0, see NOTICE.md).

export interface HeardNote {
  /** The MIDI key. */
  readonly key: number;
  /** In seconds. */
  readonly from: number;
  readonly to: number;
  /** How sure it is, 0 to 1. */
  readonly level: number;
}

export interface NoteOptions {
  /** How sure a beginning must be, 0 to 1. */
  readonly onset: number;
  /** How sure it must be that a key still sounds. */
  readonly frame: number;
  /** Notes of this many frames or fewer are left out. */
  readonly shortest: number;
}

/** From many notes with more wrong ones to few that are nearly all right. */
export const STRICTNESS: readonly NoteOptions[] = [
  { onset: 0.4, frame: 0.4, shortest: 3 },
  { onset: 0.5, frame: 0.5, shortest: 3 },
  { onset: 0.6, frame: 0.5, shortest: 5 },
  { onset: 0.7, frame: 0.5, shortest: 5 },
  { onset: 0.7, frame: 0.6, shortest: 7 },
];

/** A key that sounds without a clear beginning must be at least this sure somewhere: below it, most of such notes are wrong (D83). */
const UNSTRUCK = 0.6;

const LOWEST_KEY = 21;
/** So many frames may a key be too soft before its note ends. */
const PATIENCE = 11;

/** What the network says begins, and also each key that gets much stronger at once. */
function beginningsIn({ notes, onsets, frames }: Hearing): Float32Array {
  const rise = new Float32Array(frames * KEYS);
  let most = 0;
  let top = 0;
  for (let i = 0; i < rise.length; i++) {
    if (i >= 2 * KEYS) rise[i] = Math.max(0, notes[i] - Math.max(notes[i - KEYS], notes[i - 2 * KEYS]));
    if (rise[i] > most) most = rise[i];
    if (onsets[i] > top) top = onsets[i];
  }
  for (let i = 0; i < rise.length; i++) rise[i] = Math.max(onsets[i], most === 0 ? 0 : (rise[i] * top) / most);
  return rise;
}

export function notesOf(hearing: Hearing, { onset, frame, shortest }: NoteOptions): readonly HeardNote[] {
  const { frames } = hearing;
  const starts = beginningsIn(hearing);
  const left = hearing.notes.slice(0, frames * KEYS);
  const found: HeardNote[] = [];

  const clear = (f: number, k: number): void => {
    left[f * KEYS + k] = 0;
    // What sounds a semitone beside it is the same tone.
    if (k > 0) left[f * KEYS + k - 1] = 0;
    if (k < KEYS - 1) left[f * KEYS + k + 1] = 0;
  };
  const keep = (k: number, from: number, to: number): void => {
    if (to - from <= shortest) return;
    let sum = 0;
    for (let f = from; f < to; f++) sum += hearing.notes[f * KEYS + k];
    found.push({ key: LOWEST_KEY + k, from: timeOf(from), to: timeOf(to), level: sum / (to - from) });
  };

  // From the end, so that a note stops where the next one of its key begins.
  for (let f = frames - 2; f >= 0; f--) {
    for (let k = KEYS - 1; k >= 0; k--) {
      const at = f * KEYS + k;
      if (starts[at] <= onset || (f > 0 && starts[at] <= starts[at - KEYS]) || starts[at] <= starts[at + KEYS]) continue;
      let end = f + 1;
      let soft = 0;
      for (; end < frames - 1 && soft < PATIENCE; end++) soft = left[end * KEYS + k] < frame ? soft + 1 : 0;
      end -= soft;
      if (end - f <= shortest) continue;
      for (let i = f; i < end; i++) clear(i, k);
      keep(k, f, end);
    }
  }

  // Keys that sound without a clear beginning, the surest first.
  const sure = Math.max(frame, UNSTRUCK);
  const rest: number[] = [];
  for (let i = 0; i < left.length; i++) if (left[i] > sure) rest.push(i);
  rest.sort((a, b) => left[b] - left[a]);
  const reach = (from: number, k: number, by: 1 | -1): number => {
    let f = from + by;
    let soft = 0;
    for (; f > 0 && f < frames - 1 && soft < PATIENCE; f += by) {
      soft = left[f * KEYS + k] < frame ? soft + 1 : 0;
      clear(f, k);
    }
    return f - by * (soft + 1);
  };
  for (const top of [...rest]) {
    if (left[top] <= sure) continue;
    const k = top % KEYS;
    const middle = (top - k) / KEYS;
    left[top] = 0;
    const last = reach(middle, k, 1);
    keep(k, reach(middle, k, -1), last);
  }
  return found.sort((a, b) => a.from - b.from || a.key - b.key);
}
