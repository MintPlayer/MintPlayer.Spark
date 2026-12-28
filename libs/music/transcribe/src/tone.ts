import { spectra } from './fourier';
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

/** The power at each frequency, over the louder half of the pieces: what is between the notes says nothing about the music. Null for silence. */
function powerOf(sound: Float32Array): Float64Array | null {
  const pieces = spectra(sound, SIZE, STEP, PIECES).map((power) => ({ power, all: power.reduce((a, b) => a + b, 0) }));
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
