import { KERNEL, PER_OCTAVE, TONES } from './filters';

// The picture of a sound that Basic Pitch looks at (Apache 2.0, see NOTICE.md): how loud each tone is, and its harmonics on top of it.

/** Samples from one frame to the next. */
export const HOP = 256;
/** Frames in one window. */
export const FRAMES = 172;
/** The tones that the notes are read from: three for each key. */
export const BINS = 264;
const OCTAVES = 9;
/** Where a tone's harmonics are, in thirds of a semitone. */
export const HARMONICS = [-36, 0, 36, 57, 72, 84, 93, 101];

export class Levels {
  private readonly real: readonly Float32Array[];
  private readonly imaginary: readonly Float32Array[];
  private readonly lowpass: Float32Array;
  private readonly scale: Float32Array;
  private readonly gain: number;
  private readonly offset: number;

  /** `filters` is `assets/filters.bin`, tuned to the recording; `added` is what each tone gets, in dB. */
  constructor(
    filters: Float32Array,
    private readonly added: readonly number[],
  ) {
    let at = 0;
    const take = (count: number): Float32Array => filters.subarray(at, (at += count));
    const columns = (all: Float32Array): Float32Array[] => Array.from({ length: PER_OCTAVE }, (_, c) => Float32Array.from({ length: KERNEL }, (_, i) => all[i * PER_OCTAVE + c]));
    this.real = columns(take(KERNEL * PER_OCTAVE));
    this.imaginary = columns(take(KERNEL * PER_OCTAVE));
    this.lowpass = take(KERNEL);
    this.scale = take(TONES);
    [this.gain, this.offset] = take(2);
    if (at !== filters.length) throw new Error('These are not the filters of this network.');
  }

  /** At [harmonic][frame][tone] in one array. */
  picture(sound: Float32Array): Float32Array {
    return harmonics(this.tones(sound));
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
