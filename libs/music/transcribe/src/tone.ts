import { RATE } from './net';

// What a loudspeaker, a room and a microphone do to the tone of music is put right before the network hears it (docs/mintbeats_PRD.md D76). An ear
// fills in a bass that a phone can't play; the network does not.

/** The pitches at which the tone is weighed: a half octave apart, from 55 Hz. */
const HALF_OCTAVES = 15;
const LOWEST = 55;
/** The level of music there, in dB: the middle between guitars and voices that were recorded well. */
const USUAL = [-23, -14, -8, -2, 0, -2, -5, -8, -11, -15, -19, -23, -28, -31, -35];
/** How far around its pitch a level is weighed, in octaves. */
const WIDTH = 0.3;
/** More dB than this would only make noise louder. */
const MOST = 40;
const SIZE = 4096;
const STEP = 1024;
/** So many pieces are enough to know the tone of a long recording. */
const PIECES = 400;

/** The Fourier transform in place, of SIZE numbers. */
function transform(real: Float64Array, imaginary: Float64Array): void {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; (j & bit) !== 0; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }
  for (let size = 2; size <= SIZE; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const angle = (-2 * Math.PI * k) / size;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      for (let a = k; a < SIZE; a += size) {
        const b = a + half;
        const x = real[b] * c - imaginary[b] * s;
        const y = real[b] * s + imaginary[b] * c;
        real[b] = real[a] - x;
        imaginary[b] = imaginary[a] - y;
        real[a] += x;
        imaginary[a] += y;
      }
    }
  }
}

/** The power at each frequency, over the louder half of the pieces: what is between the notes says nothing about the music. Null for silence. */
function powerOf(sound: Float32Array): Float64Array | null {
  const count = Math.max(1, Math.ceil((sound.length - SIZE) / STEP) + 1);
  const every = Math.max(1, count / PIECES);
  const pieces: { readonly power: Float64Array; readonly all: number }[] = [];
  for (let p = 0; p < count; p += every) {
    const from = Math.floor(p) * STEP;
    const real = new Float64Array(SIZE);
    for (let i = 0; i < SIZE && from + i < sound.length; i++) real[i] = sound[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
    const imaginary = new Float64Array(SIZE);
    transform(real, imaginary);
    const power = new Float64Array(SIZE / 2 + 1);
    let all = 0;
    for (let i = 0; i < power.length; i++) all += power[i] = real[i] ** 2 + imaginary[i] ** 2;
    pieces.push({ power, all });
  }
  const louder = pieces.sort((a, b) => b.all - a.all).slice(0, Math.ceil(pieces.length / 2));
  if (louder[0].all < 1e-6) return null;
  const mean = new Float64Array(SIZE / 2 + 1);
  for (const { power } of louder) for (let i = 0; i < mean.length; i++) mean[i] += power[i] / louder.length;
  return mean;
}

/**
 * How many dB the tone of a recording is to be louder at each half octave, so that it is that of most music; null when that can't be said. Only the
 * differences between them matter: the network puts the loudest at 1 itself.
 */
export function toneOf(sound: Float32Array): Float32Array<ArrayBuffer> | null {
  const power = powerOf(sound);
  if (power === null) return null;
  const gains = USUAL.map((usual, h) => {
    let sum = 0;
    let all = 0;
    for (let i = 1; i < power.length; i++) {
      const away = Math.log2((i * RATE) / SIZE / LOWEST) - h / 2;
      const weight = Math.exp(-0.5 * (away / WIDTH) ** 2);
      sum += weight * power[i];
      all += weight;
    }
    return usual - 10 * Math.log10(sum / all + 1e-12);
  });
  const middle = [...gains].sort((a, b) => a - b)[HALF_OCTAVES >> 1];
  return Float32Array.from(gains, (gain) => Math.max(-MOST, Math.min(MOST, gain - middle)));
}

/** The gain at a pitch, that many octaves above 27.5 Hz: a straight line from one half octave to the next. */
export function gainAt(tone: Float32Array, octaves: number): number {
  const at = Math.max(0, Math.min(HALF_OCTAVES - 1, (octaves - 1) * 2));
  const below = Math.min(HALF_OCTAVES - 2, Math.floor(at));
  return tone[below] + (tone[below + 1] - tone[below]) * (at - below);
}
