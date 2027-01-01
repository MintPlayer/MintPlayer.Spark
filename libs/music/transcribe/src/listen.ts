import type { Activations } from './net';
import { FRAMES, HOP, KEYS, KINDS, RATE, WINDOW } from './net';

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

/** The frame that begins at a second, as `timeOf` gives it; or else a neighbour. */
export function frameAt(second: number): number {
  const window = Math.max(0, Math.floor((second * RATE + 0.5) / STEP));
  return window * KEPT + Math.min(KEPT - 1, Math.max(0, Math.round((second * RATE - window * STEP) / HOP)));
}

/** What was heard of a whole sound. */
export class Hearing {
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
  /** For each frame and key how surely a note of each of KINDS begins, from 0 to 255: ten minutes would take 100 MB as numbers of 32 bits. */
  readonly kinds: Uint8Array;
  /** Frames within the sound; the last window goes further. */
  readonly frames: number;

  constructor(samples: number) {
    const windows = windowsIn(samples);
    this.notes = new Float32Array(windows * KEPT * KEYS);
    this.onsets = new Float32Array(windows * KEPT * KEYS);
    this.kinds = new Uint8Array(windows * KEPT * KEYS * KINDS.length);
    let frames = windows * KEPT;
    while (frames > 0 && timeOf(frames - 1) >= samples / RATE) frames--;
    this.frames = frames;
  }

  add(index: number, { notes, onsets, kinds }: Activations): void {
    const at = index * KEPT * KEYS;
    for (let k = 0; k < KINDS.length; k++) {
      const from = (k * FRAMES + EDGE) * KEYS;
      for (let i = 0; i < KEPT * KEYS; i++) this.kinds[(at + i) * KINDS.length + k] = Math.round(kinds[from + i] * 255);
    }
    this.notes.set(notes.subarray(EDGE * KEYS, (EDGE + KEPT) * KEYS), index * KEPT * KEYS);
    this.onsets.set(onsets.subarray(EDGE * KEYS, (EDGE + KEPT) * KEYS), index * KEPT * KEYS);
  }
}
