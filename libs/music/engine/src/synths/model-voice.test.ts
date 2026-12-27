import type { ModelPatch, SynthModel } from '@mintplayer/music-model';
import { SYNTH_MODELS } from '@mintplayer/music-model';
import { MODEL_PATCHES } from './model-patches';
import { SYNTH_PATCHES } from './patches';
import { SynthSource } from './synth-source';

const RATE = 48_000;

interface Playing {
  readonly key?: number;
  readonly velocity?: number;
  readonly seconds?: number;
  /** Samples in one step. */
  readonly quantum?: number;
  readonly rate?: number;
  readonly source?: SynthSource;
}

/** One note that is held. */
function note(patch: ModelPatch, { key = 60, velocity = 102, seconds = 0.3, quantum = 128, rate = RATE, source = new SynthSource(rate) }: Playing = {}): Float32Array {
  source.load('x', { kind: 'synth', patch });
  const [left, right] = [new Float32Array(Math.round(seconds * rate)), new Float32Array(Math.round(seconds * rate))];
  source.noteOn(0, 'x', key, velocity);
  for (let at = 0; at < left.length; at += quantum) source.render([[left, right]], at, Math.min(quantum, left.length - at));
  expect(right).toEqual(left);
  return left;
}

const loudness = (samples: Float32Array): number => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
const decibel = (value: number): number => 20 * Math.log10(value + 1e-9);

/** The level of three bands, in dB: under 700 Hz, up to 3 kHz, and above. */
function bands(samples: Float32Array): number[] {
  const n = 8192;
  const re = Float64Array.from(samples.subarray(480, 480 + n));
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let size = 2; size <= n; size *= 2) {
    for (let k = 0; k < size / 2; k++) {
      const [c, s] = [Math.cos((-2 * Math.PI * k) / size), Math.sin((-2 * Math.PI * k) / size)];
      for (let a = k; a < n; a += size) {
        const b = a + size / 2;
        const [x, y] = [re[b] * c - im[b] * s, re[b] * s + im[b] * c];
        [re[b], im[b]] = [re[a] - x, im[a] - y];
        [re[a], im[a]] = [re[a] + x, im[a] + y];
      }
    }
  }
  const power = (from: number, to: number): number => {
    let sum = 0;
    for (let i = Math.ceil((from * n) / RATE); i < (to * n) / RATE; i++) sum += re[i] ** 2 + im[i] ** 2;
    return 10 * Math.log10((2 * sum) / n ** 2 + 1e-12);
  };
  return [power(20, 700), power(700, 3000), power(3000, 20_000)];
}

/**
 * What Plaits itself gives (compiled from its C++) for middle C with harmonics 0.3, timbre 0.4, morph 0.5 and accent 0.8, before its output stage.
 * Its `analog` was compiled as variant 0, which is the one that ours is after, and the slide of `modal`'s structure at the start is off.
 */
const ORIGINAL: { readonly [K in Exclude<SynthModel, 'terrain' | 'additive'>]: readonly [number, number, number] } = {
  analog: [-6.7, -15.8, -22.7],
  filtered: [-10.1, -24.6, -49.2],
  phase: [-6.2, -5.4, -30],
  folded: [-21.5, -7, -20],
  fm: [-3.7, -11.4, -39.3],
  formant: [-10.5, -24.8, -42.9],
  swarm: [-17.8, -25.5, -32.4],
  noise: [-17, -47.8, -59.5],
  particles: [-34.3, -48.1, -55.2],
  string: [-28.1, -39.5, -62.9],
  modal: [-24.6, -13, -46.4],
  'kick-analog': [-17.5, -48.1, -54.6],
  'kick-electronic': [-13.3, -36.6, -50.1],
  'snare-analog': [-20.7, -33.8, -25.2],
  'snare-electronic': [-18.9, -34.8, -25.2],
  'hat-analog': [-26.9, -18.7, -28.5],
  'hat-electronic': [-46.4, -31.8, -22.9],
};
/** Of these the output stage only multiplies, so that it can be taken off again. */
const PLAIN: Partial<Record<SynthModel, number>> = {
  analog: 0.8, filtered: 1, phase: 0.7, folded: 0.7, fm: 0.6, formant: 0.7,
  'kick-analog': 0.8, 'kick-electronic': 0.8, 'snare-analog': 0.8, 'snare-electronic': 0.8, 'hat-analog': 0.8, 'hat-electronic': 0.8,
};
const OPEN = { envelope: { pitch: 0, timbre: 0, morph: 0, decay: 1 }, amp: { attack: 0, decay: 1, sustain: 1, release: 0.01 }, gate: 1 };

describe('the models of the synth', () => {
  it.each(Object.keys(ORIGINAL) as (keyof typeof ORIGINAL)[])('%s sounds as the original', (model) => {
    const velocity = 0.8 * 127;
    const heard = bands(note({ kind: 'model', model, gain: 1, harmonics: 0.3, timbre: 0.4, morph: 0.5, ...OPEN }, { velocity }));
    const level = PLAIN[model];
    const played = Math.round(velocity) / 127;
    // Where something holds the level, only the colour can be compared: each band against the loudest.
    const loudest = ORIGINAL[model].indexOf(Math.max(...ORIGINAL[model]));
    const off = level === undefined ? heard[loudest] - ORIGINAL[model][loudest] : decibel(level * played ** 1.6);
    // The original has another chance than ours: these can only be alike. A string begins with one burst of noise.
    const [within, tolerance] = model === 'swarm' || model === 'noise' || model === 'particles' ? [10, 4] : model === 'string' ? [20, 3] : [20, 2];
    ORIGINAL[model].forEach((expected, band) => {
      if (expected > ORIGINAL[model][loudest] - within) expect(Math.abs(heard[band] - off - expected), `band ${band}: ${heard[band] - off} and ${expected}`).toBeLessThan(tolerance);
    });
  });

  it.each(SYNTH_MODELS)('%s is as loud as the others, and the same every time and in every step', (model) => {
    const patch = MODEL_PATCHES[model];
    const first = note(patch);
    expect(decibel(loudness(first))).toBeGreaterThan(-48);
    expect(decibel(loudness(first))).toBeLessThan(-18);
    expect(note(patch, { quantum: 37 })).toEqual(first);
    // Also when the voice played something else before.
    const source = new SynthSource(RATE, 1);
    note(patch, { key: 47, source });
    expect(note(patch, { source })).toEqual(first);
  });

  it.each(SYNTH_MODELS)('%s stays a number at the ends of every slider', (model) => {
    for (const rate of [44_100, RATE]) {
      for (const key of [12, 120]) {
        for (let set = 0; set < 16; set++) {
          const at = (bit: number): number => (set >> bit) & 1;
          const push = at(3) * 2 - 1;
          const patch: ModelPatch = {
            kind: 'model', model, gain: 1, harmonics: at(0), timbre: at(1), morph: at(2), envelope: { pitch: push, timbre: push, morph: -push, decay: at(3) }, amp: MODEL_PATCHES[model].amp, gate: at(3),
          };
          const sound = note(patch, { key, rate, seconds: 0.05 });
          expect(sound.every((x) => Number.isFinite(x) && Math.abs(x) < 4), `set ${set}, key ${key}`).toBe(true);
        }
      }
    }
  });

  it('lets a drum die away by itself, and a tone sound until the key is let go', () => {
    const source = new SynthSource(RATE);
    note({ ...MODEL_PATCHES['kick-electronic'], morph: 0 }, { seconds: 1.5, source });
    expect(source.voiceCount).toBe(0);
    note(MODEL_PATCHES.fm, { seconds: 1.5, source });
    expect(source.voiceCount).toBe(1);
    source.noteOff(0, 60);
    source.render([[new Float32Array(RATE), new Float32Array(RATE)]], 0, RATE);
    expect(source.voiceCount).toBe(0);
  });

  it('begins higher when its pitch does', () => {
    const crossings = (x: Float32Array): number => x.reduce((count, v, i) => count + (i > 0 && v >= 0 && x[i - 1] < 0 ? 1 : 0), 0);
    const plain: ModelPatch = { ...MODEL_PATCHES.fm, timbre: 0, envelope: OPEN.envelope };
    const zap: ModelPatch = { ...plain, envelope: { ...OPEN.envelope, pitch: 0.5, decay: 0.2 } };
    expect(crossings(note(zap, { seconds: 0.05 }))).toBeGreaterThan(1.5 * crossings(note(plain, { seconds: 0.05 })));
  });

  it('goes on in another model, and to the other kind only with the next note', () => {
    const source = new SynthSource(RATE);
    const next = (): number => {
      const left = new Float32Array(4800);
      source.render([[left, new Float32Array(4800)]], 0, 4800);
      return loudness(left);
    };
    note(MODEL_PATCHES.additive, { source });
    source.load('x', { kind: 'synth', patch: MODEL_PATCHES.folded });
    expect(next()).toBeGreaterThan(0.001);
    source.load('x', { kind: 'synth', patch: SYNTH_PATCHES['pad-newage'] });
    expect(source.voiceCount).toBe(0);
    source.noteOn(0, 'x', 60, 100);
    next();
    expect(next()).toBeGreaterThan(0.001);
  });
});
