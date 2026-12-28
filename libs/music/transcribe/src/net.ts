// Basic Pitch by Spotify (Apache 2.0, see NOTICE.md) without TensorFlow: which of a piano's 88 keys sound, and which begin, in a window of about two
// seconds. It gives the numbers of the original to within 0.00001 (docs/mintbeats_PRD.md, S21).

import { gainAt } from './tone';

/** The sound that it hears has one channel and this many samples in a second. */
export const RATE = 22_050;
/** Samples from one frame to the next. */
export const HOP = 256;
export const WINDOW = 2 * RATE - HOP;
/** Frames in one window. */
export const FRAMES = 172;
export const KEYS = 88;

const TONES = 309;
/** The tones that the notes are read from: three for each key. */
const BINS = 264;
const KERNEL = 256;
const PER_OCTAVE = 36;
const OCTAVES = 9;
/** The lowest tone of the highest octave, in Hz: the filters are made for that octave. */
const FILTERS_FROM = 27.5 * 2 ** ((TONES - PER_OCTAVE) / PER_OCTAVE);
/** Where a tone's harmonics are, in thirds of a semitone. */
const HARMONICS = [-36, 0, 36, 57, 72, 84, 93, 101];

/** A convolution over time and pitch; its output is as high as its input, or a third of it. */
interface Layer {
  readonly times: number;
  readonly pitches: number;
  readonly inputs: number;
  readonly outputs: number;
  readonly stride: 1 | 3;
  readonly kernel: Float32Array;
  readonly bias: Float32Array;
}

/** For each frame and key, at `frame * KEYS + key`, from 0 to 1. */
export interface Activations {
  readonly notes: Float32Array;
  readonly onsets: Float32Array;
}

export class PitchNet {
  private readonly real: readonly Float32Array[];
  private readonly imaginary: readonly Float32Array[];
  private readonly lowpass: Float32Array;
  private readonly scale: Float32Array;
  private readonly gain: number;
  private readonly offset: number;
  private readonly layers: readonly Layer[];
  /** What is added to the level of each tone, in dB. */
  private readonly added: Float32Array;

  /** `weights` is `assets/basic-pitch.bin`; `tone` and `cents` are what `toneOf` and `tuningOf` say of the whole recording. */
  constructor(weights: Float32Array, tone: Float32Array | null = null, cents = 0) {
    this.added = Float32Array.from({ length: TONES }, (_, t) => (tone === null ? 0 : gainAt(tone, t / PER_OCTAVE)));
    let at = 0;
    const take = (count: number): Float32Array => weights.subarray(at, (at += count));
    const columns = (all: Float32Array): Float32Array[] => Array.from({ length: PER_OCTAVE }, (_, c) => Float32Array.from({ length: KERNEL }, (_, i) => all[i * PER_OCTAVE + c]));
    this.real = columns(take(KERNEL * PER_OCTAVE));
    this.imaginary = columns(take(KERNEL * PER_OCTAVE));
    this.tune(cents);
    this.lowpass = take(KERNEL);
    this.scale = take(TONES);
    [this.gain, this.offset] = take(2);
    const layer = (times: number, pitches: number, inputs: number, outputs: number, stride: 1 | 3): Layer => ({
      times, pitches, inputs, outputs, stride, kernel: take(times * pitches * inputs * outputs), bias: take(outputs),
    });
    this.layers = [layer(3, 39, 8, 8, 1), layer(5, 5, 8, 1, 1), layer(7, 7, 1, 32, 3), layer(7, 3, 32, 1, 1), layer(5, 5, 8, 32, 3), layer(3, 3, 33, 1, 1)];
    if (at !== weights.length) throw new Error('These are not the weights of this network.');
  }

  /** `sound` has WINDOW samples. */
  run(sound: Float32Array): Activations {
    const [contourA, contourB, noteA, noteB, onsetA, onsetB] = this.layers;
    const stack = harmonics(this.tones(sound));
    const contour = sigmoid(convolve(contourB, relu(convolve(contourA, stack, BINS)), BINS));
    const notes = sigmoid(convolve(noteB, relu(convolve(noteA, contour, BINS)), KEYS));
    const beginnings = relu(convolve(onsetA, stack, BINS));
    const both = new Float32Array(notes.length + beginnings.length);
    both.set(notes);
    both.set(beginnings, notes.length);
    return { notes, onsets: sigmoid(convolve(onsetB, both, KEYS)) };
  }

  /** Moves every filter by so many cents, so that the keys are where the recording has them. */
  private tune(cents: number): void {
    if (cents === 0) return;
    for (let c = 0; c < PER_OCTAVE; c++) {
      const hz = FILTERS_FROM * 2 ** (c / PER_OCTAVE);
      const turn = (2 * Math.PI * hz * (2 ** (cents / 1200) - 1)) / RATE;
      // The imaginary part of these filters turns one way or the other; it has to turn further the same way.
      const way = Math.sign(this.real[c].reduce((sum, v, i) => sum + v * (this.imaginary[c][i + 1] ?? 0) - (this.real[c][i + 1] ?? 0) * this.imaginary[c][i], 0));
      for (let i = 0; i < KERNEL; i++) {
        const angle = way * turn * (i - KERNEL / 2);
        const [a, b] = [this.real[c][i], this.imaginary[c][i]];
        this.real[c][i] = a * Math.cos(angle) - b * Math.sin(angle);
        this.imaginary[c][i] = a * Math.sin(angle) + b * Math.cos(angle);
      }
    }
  }

  /** The level of each third of a semitone, in dB, between the softest and the loudest of the window. */
  private tones(sound: Float32Array): Float32Array {
    const levels = new Float32Array(FRAMES * TONES);
    let part = sound;
    for (let octave = 0; octave < OCTAVES; octave++) {
      // Each octave down is the same filter on half the samples.
      if (octave > 0) part = this.half(part);
      const padded = reflect(part, KERNEL / 2);
      const hop = HOP >> octave;
      const first = TONES - (octave + 1) * PER_OCTAVE;
      for (let c = Math.max(0, -first); c < PER_OCTAVE; c++) {
        const [real, imaginary, scale] = [this.real[c], this.imaginary[c], this.scale[first + c]];
        for (let f = 0; f < FRAMES; f++) {
          let a = 0;
          let b = 0;
          for (let i = 0, at = f * hop; i < KERNEL; i++, at++) {
            a += real[i] * padded[at];
            b += imaginary[i] * padded[at];
          }
          levels[f * TONES + first + c] = (a * a + b * b) * scale * scale;
        }
      }
    }
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < levels.length; i++) {
      const level = 10 * Math.log10(levels[i] + 1e-10) + this.added[i % TONES];
      levels[i] = level;
      if (level < low) low = level;
      if (level > high) high = level;
    }
    const range = high - low;
    for (let i = 0; i < levels.length; i++) levels[i] = (range === 0 ? 0 : (levels[i] - low) / range) * this.gain + this.offset;
    return levels;
  }

  private half(sound: Float32Array): Float32Array {
    const pad = KERNEL / 2 - 1;
    const padded = new Float32Array(sound.length + 2 * pad);
    padded.set(sound, pad);
    const out = new Float32Array(((padded.length - KERNEL) >> 1) + 1);
    for (let n = 0; n < out.length; n++) {
      let sum = 0;
      for (let i = 0, at = 2 * n; i < KERNEL; i++, at++) sum += this.lowpass[i] * padded[at];
      out[n] = sum;
    }
    return out;
  }
}

/** The same levels eight times, each moved so that a tone and its harmonics lie on top of each other. */
function harmonics(tones: Float32Array): Float32Array {
  const out = new Float32Array(HARMONICS.length * FRAMES * BINS);
  HARMONICS.forEach((shift, h) => {
    const from = Math.max(0, -shift);
    const to = Math.min(BINS, TONES - shift);
    for (let f = 0; f < FRAMES; f++) out.set(tones.subarray(f * TONES + shift + from, f * TONES + shift + to), (h * FRAMES + f) * BINS + from);
  });
  return out;
}

function reflect(sound: Float32Array, pad: number): Float32Array {
  const out = new Float32Array(sound.length + 2 * pad);
  out.set(sound, pad);
  for (let i = 1; i <= pad; i++) {
    out[pad - i] = sound[i];
    out[pad + sound.length - 1 + i] = sound[sound.length - 1 - i];
  }
  return out;
}

/** `input` and the answer are at [channel][frame][pitch] in one array. */
function convolve({ times, pitches, inputs, outputs, stride, kernel, bias }: Layer, input: Float32Array, height: number): Float32Array {
  const high = height / stride;
  const out = new Float32Array(outputs * FRAMES * high);
  const before = (times - 1) >> 1;
  const below = ((high - 1) * stride + pitches - height) >> 1;
  // Every row with room on both sides, so that no step has to look where the edge is.
  const wide = height + 2 * pitches;
  const rows = new Float32Array(inputs * FRAMES * wide);
  for (let r = 0; r < inputs * FRAMES; r++) rows.set(input.subarray(r * height, (r + 1) * height), r * wide + pitches);
  const step = inputs * outputs;
  const sums = new Float32Array(high);
  for (let o = 0; o < outputs; o++) {
    for (let f = 0; f < FRAMES; f++) {
      sums.fill(bias[o]);
      for (let c = 0; c < inputs; c++) {
        for (let t = Math.max(0, before - f); t < Math.min(times, FRAMES - f + before); t++) {
          const start = (c * FRAMES + f + t - before) * wide + pitches - below;
          let k = (t * pitches * inputs + c) * outputs + o;
          let p = 0;
          // Eight at a time: this loop is nearly all of the work.
          for (; p + 7 < pitches; p += 8, k += 8 * step) {
            const k0 = kernel[k];
            const k1 = kernel[k + step];
            const k2 = kernel[k + 2 * step];
            const k3 = kernel[k + 3 * step];
            const k4 = kernel[k + 4 * step];
            const k5 = kernel[k + 5 * step];
            const k6 = kernel[k + 6 * step];
            const k7 = kernel[k + 7 * step];
            for (let i = 0, at = start + p; i < high; i++, at += stride) {
              sums[i] += k0 * rows[at] + k1 * rows[at + 1] + k2 * rows[at + 2] + k3 * rows[at + 3] + k4 * rows[at + 4] + k5 * rows[at + 5] + k6 * rows[at + 6] + k7 * rows[at + 7];
            }
          }
          for (; p + 2 < pitches; p += 3, k += 3 * step) {
            const k0 = kernel[k];
            const k1 = kernel[k + step];
            const k2 = kernel[k + 2 * step];
            for (let i = 0, at = start + p; i < high; i++, at += stride) sums[i] += k0 * rows[at] + k1 * rows[at + 1] + k2 * rows[at + 2];
          }
          for (; p < pitches; p++, k += step) {
            const k0 = kernel[k];
            for (let i = 0, at = start + p; i < high; i++, at += stride) sums[i] += k0 * rows[at];
          }
        }
      }
      out.set(sums, (o * FRAMES + f) * high);
    }
  }
  return out;
}

function relu(values: Float32Array): Float32Array {
  for (let i = 0; i < values.length; i++) if (values[i] < 0) values[i] = 0;
  return values;
}

function sigmoid(values: Float32Array): Float32Array {
  for (let i = 0; i < values.length; i++) values[i] = 1 / (1 + Math.exp(-values[i]));
  return values;
}
