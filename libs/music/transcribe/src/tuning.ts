import { spectra } from './fourier';
import { RATE } from './net';

// An old record, a tape or a guitar tuned by ear lies between the keys, and the network then hears two keys at once or none (docs/mintbeats_PRD.md D78).

const SIZE = 8192;
const STEP = 2048;
const PIECES = 200;
/** Where peaks are looked for: below, they are too close together to tell where between two keys they are. */
const [LOWEST, HIGHEST] = [100, 2000];
/** A peak softer than this part of the loudest one says nothing. */
const SOFTEST = 0.05;
/** A smaller difference costs the network nothing. */
const LEAST = 15;
/** 1 is every peak at the same distance from a key, 0 is any distance. Guitars have 0.56 and more, voices less than 0.3: they slide. */
const SURE = 0.45;

/** How many cents a recording is above concert pitch (440 Hz), from -50 to 50. 0 when it is close, or when that can't be said. */
export function tuningOf(sound: Float32Array): number {
  const pieces = spectra(sound, SIZE, STEP, PIECES);
  const loudest = Math.sqrt(pieces.reduce((most, piece) => piece.reduce((a, b) => Math.max(a, b), most), 0));
  if (loudest < 1e-3) return 0;
  let [x, y, all] = [0, 0, 0];
  for (const power of pieces) {
    for (let i = Math.ceil((LOWEST * SIZE) / RATE); i <= (HIGHEST * SIZE) / RATE; i++) {
      const level = Math.sqrt(power[i]);
      if (level < SOFTEST * loudest || power[i] <= power[i - 1] || power[i] < power[i + 1]) continue;
      // The top of the parabola through the three levels around the peak.
      const [a, b, c] = [i - 1, i, i + 1].map((k) => Math.log(power[k] + 1e-24));
      const hz = ((i + (0.5 * (a - c)) / (a - 2 * b + c)) * RATE) / SIZE;
      const angle = 2 * Math.PI * 12 * Math.log2(hz / 440);
      x += level * Math.cos(angle);
      y += level * Math.sin(angle);
      all += level;
    }
  }
  if (all === 0 || Math.hypot(x, y) / all < SURE) return 0;
  const cents = (Math.atan2(y, x) / (2 * Math.PI)) * 100;
  return Math.abs(cents) < LEAST ? 0 : cents;
}
