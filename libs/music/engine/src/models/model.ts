import { clamp, ratio } from './maths';

/** What a model gets for one block. */
export interface ModelInput {
  /** The key; between two keys while it is bent. */
  note: number;
  /** 0 to 1; what each of them does is up to the model. */
  harmonics: number;
  timbre: number;
  morph: number;
  /** How hard the key was struck, 0 to 1. */
  accent: number;
  /** The first block of a note. */
  isStruck: boolean;
}

/** One way of making a sound (docs/mintbeats_PRD.md D73). */
export interface IModel {
  /** Silent, and as it was made: the next note may not sound of the one before. */
  reset(seed: number): void;
  render(input: ModelInput, out: Float32Array): void;
}

/** The frequency of a key, as a part of the sample rate. */
export const frequencyOf = (note: number, rate: number): number => (440 * ratio(clamp(note, -119, 136) - 69)) / rate;
