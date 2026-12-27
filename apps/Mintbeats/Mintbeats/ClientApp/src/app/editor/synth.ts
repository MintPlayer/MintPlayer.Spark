import { findInstrument } from '@mintplayer/music-bank';
import { SYNTH_PATCHES } from '@mintplayer/music-engine';
import type { Envelope, Filter, Fm, Oscillator, OscillatorPatch, SynthPatch, Track } from '@mintplayer/music-model';
import type { Knob } from './knob';
import { inside, percent, share } from './knob';

// The sliders of a synth's sound that is made of oscillators and a filter (docs/mintbeats_PRD.md D68). Those of the models are in `synth-models.ts`.

const signed = (value: number): string => `${value > 0 ? '+' : ''}${value}`;

/** A slider of 0 to 100 whose steps multiply, as pitch and time are heard. */
const growing = (low: number, high: number) => ({
  to: (place: number): number => Number((low * Math.pow(high / low, place / 100)).toPrecision(3)),
  from: (value: number): number => Math.min(100, Math.max(0, Math.round((100 * Math.log(value / low)) / Math.log(high / low)))),
});
const HERTZ = growing(40, 16_000);
export const SECONDS = growing(0.001, 10);
export const secondsText = (place: number): string => {
  const seconds = SECONDS.to(place);
  return seconds < 1 ? `${Number((seconds * 1000).toPrecision(2))} ms` : `${Number(seconds.toPrecision(2))} s`;
};

const time = <K extends 'attack' | 'decay' | 'release'>(key: K): Knob<Envelope> => ({
  key, min: 0, max: 100, step: 1, read: (e) => SECONDS.from(Math.max(0.001, e[key])), turn: (e, value) => ({ ...e, [key]: SECONDS.to(value) }), text: secondsText,
});
export const ENVELOPE: readonly Knob<Envelope>[] = [
  time('attack'),
  time('decay'),
  { key: 'sustain', min: 0, max: 100, step: 1, read: (e) => share(e.sustain), turn: (e, value) => ({ ...e, sustain: value / 100 }), text: percent },
  time('release'),
];

/** The loudest a sound can be set; the ones we ship are at about half of it. */
const MOST_GAIN = 0.2;

export const LEVEL_KNOBS: readonly Knob<OscillatorPatch>[] = [
  { key: 'gain', min: 0, max: 100, step: 1, read: (p) => share(p.gain / MOST_GAIN), turn: (p, value) => ({ ...p, gain: (value / 100) * MOST_GAIN }), text: percent },
  { key: 'noise', min: 0, max: 100, step: 1, read: (p) => share(p.noise), turn: (p, value) => ({ ...p, noise: value / 100 }), text: percent },
];

export const OSCILLATOR_KNOBS: readonly Knob<Oscillator>[] = [
  { key: 'level', min: 0, max: 100, step: 1, read: (o) => share(o.level), turn: (o, value) => ({ ...o, level: value / 100 }), text: percent },
  { key: 'semitones', min: -24, max: 24, step: 1, read: (o) => o.semitones, turn: (o, semitones) => ({ ...o, semitones }), text: signed },
  { key: 'detune', min: -50, max: 50, step: 1, read: (o) => o.detune, turn: (o, detune) => ({ ...o, detune }), text: signed },
  { key: 'pan', min: -100, max: 100, step: 1, read: (o) => share(o.pan), turn: (o, value) => ({ ...o, pan: value / 100 }), text: signed },
];

const FILTER: readonly Knob<Filter>[] = [
  { key: 'cutoff', min: 0, max: 100, step: 1, read: (f) => HERTZ.from(f.cutoff), turn: (f, value) => ({ ...f, cutoff: HERTZ.to(value) }), text: (value) => `${HERTZ.to(value)} Hz` },
  { key: 'resonance', min: 0.5, max: 12, step: 0.1, read: (f) => f.resonance, turn: (f, resonance) => ({ ...f, resonance }), text: String },
  { key: 'envelope', min: -5, max: 5, step: 0.1, read: (f) => f.envelope, turn: (f, envelope) => ({ ...f, envelope }), text: signed },
  { key: 'keyTrack', min: 0, max: 100, step: 1, read: (f) => share(f.keyTrack), turn: (f, value) => ({ ...f, keyTrack: value / 100 }), text: percent },
];
export const FILTER_KNOBS = inside<OscillatorPatch, 'filter'>('filter', FILTER);
export const FILTER_ENVELOPE_KNOBS = inside<OscillatorPatch, 'filterEnvelope'>('filterEnvelope', ENVELOPE);
export const AMP_KNOBS = inside<OscillatorPatch, 'amp'>('amp', ENVELOPE);

type Vibrato = NonNullable<OscillatorPatch['vibrato']>;
type Sweep = NonNullable<OscillatorPatch['sweep']>;

export const VIBRATO_KNOBS: readonly Knob<Vibrato>[] = [
  { key: 'rate', min: 0.1, max: 12, step: 0.1, read: (v) => v.rate, turn: (v, rate) => ({ ...v, rate }), text: (value) => `${value} Hz` },
  { key: 'cents', min: 0, max: 100, step: 1, read: (v) => v.cents, turn: (v, cents) => ({ ...v, cents }), text: String },
  { key: 'delay', min: 0, max: 3, step: 0.05, read: (v) => v.delay, turn: (v, delay) => ({ ...v, delay }), text: (value) => `${value} s` },
];
export const SWEEP_KNOBS: readonly Knob<Sweep>[] = [
  { key: 'rate', min: 0.01, max: 12, step: 0.01, read: (s) => s.rate, turn: (s, rate) => ({ ...s, rate }), text: (value) => `${value} Hz` },
  { key: 'octaves', min: 0, max: 4, step: 0.1, read: (s) => s.octaves, turn: (s, octaves) => ({ ...s, octaves }), text: String },
];
export const FM_KNOBS: readonly Knob<Fm>[] = [
  { key: 'ratio', min: 0.5, max: 12, step: 0.5, read: (f) => f.ratio, turn: (f, ratio) => ({ ...f, ratio }), text: (value) => `× ${value}` },
  { key: 'index', min: 0, max: 12, step: 0.1, read: (f) => f.index, turn: (f, index) => ({ ...f, index }), text: String },
  { key: 'fmDecay', min: 0, max: 100, step: 1, read: (f) => SECONDS.from(Math.max(0.001, f.decay)), turn: (f, value) => ({ ...f, decay: SECONDS.to(value) }), text: secondsText },
  { key: 'sustainIndex', min: 0, max: 12, step: 0.05, read: (f) => f.sustainIndex, turn: (f, sustainIndex) => ({ ...f, sustainIndex }), text: String },
];

/** What each one begins with when it is switched on. */
export const EXTRAS = {
  vibrato: { rate: 5.5, cents: 12, delay: 0.3 },
  sweep: { rate: 0.2, octaves: 1.5 },
  fm: { ratio: 2, index: 2, decay: 0.5, sustainIndex: 0.5 },
} satisfies Pick<OscillatorPatch, 'vibrato' | 'sweep' | 'fm'>;
export type Extra = keyof typeof EXTRAS;

export const NEW_OSCILLATOR: Oscillator = { wave: 'saw', level: 0.5, semitones: 0, detune: 0, pan: 0 };

/** The sound of a track that is played by a synth: its own, or that of the instrument. Null for a recorded instrument. */
export function patchOf({ synth, instrument }: Pick<Track, 'synth' | 'instrument'>): SynthPatch | null {
  if (synth !== null) return synth;
  const name = findInstrument(instrument)?.patch;
  return name !== undefined && Object.hasOwn(SYNTH_PATCHES, name) ? SYNTH_PATCHES[name as keyof typeof SYNTH_PATCHES] : null;
}
