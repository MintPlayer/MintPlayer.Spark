import type { Activations } from './net';
import { HOP, KEYS, RATE, WINDOW } from './net';

// A sound of any length in windows that overlap, and what was heard in them put together again. Windows don't depend on each other, so they can be
// heard in any order, and at the same time.

/** Frames at each end of a window that are left to its neighbour, because the network hears too little around them. */
const EDGE = 15;
/** Frames that are kept of each window. */
const KEPT = 142;
const STEP = WINDOW - 2 * EDGE * HOP;

export const windowsIn = (samples: number): number => Math.ceil(samples / STEP);

export function windowAt(sound: Float32Array, index: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(WINDOW);
  const from = index * STEP - EDGE * HOP;
  const start = Math.max(0, from);
  out.set(sound.subarray(start, Math.min(sound.length, from + WINDOW)), start - from);
  return out;
}

/** The second at which a frame begins. A window is not a whole number of frames further than the one before it. */
export const timeOf = (frame: number): number => (Math.floor(frame / KEPT) * STEP + (frame % KEPT) * HOP) / RATE;

/** What was heard of a whole sound. */
export class Hearing implements Activations {
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
  /** Frames within the sound; the last window goes further. */
  readonly frames: number;

  constructor(samples: number) {
    const windows = windowsIn(samples);
    this.notes = new Float32Array(windows * KEPT * KEYS);
    this.onsets = new Float32Array(windows * KEPT * KEYS);
    let frames = windows * KEPT;
    while (frames > 0 && timeOf(frames - 1) >= samples / RATE) frames--;
    this.frames = frames;
  }

  add(index: number, { notes, onsets }: Activations): void {
    this.notes.set(notes.subarray(EDGE * KEYS, (EDGE + KEPT) * KEYS), index * KEPT * KEYS);
    this.onsets.set(onsets.subarray(EDGE * KEYS, (EDGE + KEPT) * KEYS), index * KEPT * KEYS);
  }
}
