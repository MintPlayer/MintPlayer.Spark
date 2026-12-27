// The sound of a synth, as numbers only (docs/mintbeats_PRD.md D68). The engine has the ones to start from.

export const WAVES = ['sine', 'saw', 'square', 'triangle'] as const;
export type Wave = (typeof WAVES)[number];

/** A sound has at least one. */
export const MAX_OSCILLATORS = 4;

export interface Oscillator {
  readonly wave: Wave;
  readonly level: number;
  /** Semitones from the played key. */
  readonly semitones: number;
  /** Cents on top of that; two oscillators that differ a little beat against each other. */
  readonly detune: number;
  /** -1 is left, 1 is right. */
  readonly pan: number;
}

export interface Envelope {
  /** Seconds. */
  readonly attack: number;
  /** Seconds to come most of the way down to `sustain`. */
  readonly decay: number;
  /** 0 to 1. */
  readonly sustain: number;
  /** Seconds. */
  readonly release: number;
}

export interface Filter {
  /** Hz at middle C. */
  readonly cutoff: number;
  /** 0 keeps the cutoff where it is, 1 moves it with the key. */
  readonly keyTrack: number;
  /** Octaves the filter envelope opens it. */
  readonly envelope: number;
  /** 0.5 is flat, higher rings. */
  readonly resonance: number;
}

export interface Fm {
  /** The modulator's frequency as a multiple of the note's. */
  readonly ratio: number;
  /** How far the modulator pushes, in radians, at the start. */
  readonly index: number;
  /** Seconds in which the index dies down to `sustainIndex`. */
  readonly decay: number;
  readonly sustainIndex: number;
}

export interface SynthPatch {
  /** Sets the loudness next to the recorded instruments; measured, not chosen by ear. */
  readonly gain: number;
  readonly oscillators: readonly Oscillator[];
  readonly noise: number;
  readonly fm?: Fm;
  readonly amp: Envelope;
  readonly filter: Filter;
  readonly filterEnvelope: Envelope;
  /** Hz and cents. */
  readonly vibrato?: { readonly rate: number; readonly cents: number; readonly delay: number };
  /** A slow movement of the cutoff: Hz and octaves. */
  readonly sweep?: { readonly rate: number; readonly octaves: number };
}
