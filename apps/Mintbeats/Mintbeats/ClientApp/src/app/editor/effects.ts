import type { Compressor, Equalizer, SongMix, TrackEffects } from '@mintplayer/music-model';

// The sliders of the effects (docs/mintbeats_PRD.md D63 to D65): what each one turns, and how it shows it.

/** A slider: its key is that of its label, `app.effects.<key>`. */
export interface Knob<T> {
  readonly key: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly read: (from: T) => number;
  readonly turn: (from: T, value: number) => T;
  readonly text: (value: number) => string;
}

const decibels = (value: number): string => `${value > 0 ? '+' : ''}${value} dB`;
const percent = (value: number): string => `${value}%`;
const milliseconds = (value: number): string => `${value} ms`;
const share = (value: number): number => Math.round(value * 100);

/** Pitch is heard in steps that multiply, so the slider goes from 100 Hz to 10 kHz in equal steps of that kind. */
export const toHertz = (place: number): number => Number((100 * Math.pow(100, place / 100)).toPrecision(2));
export const fromHertz = (hertz: number): number => Math.round((100 * Math.log(hertz / 100)) / Math.log(100));

const band = (key: 'low' | 'mid' | 'high'): Knob<Equalizer> => ({
  key, min: -18, max: 18, step: 1, read: (e) => e[key], turn: (e, value) => ({ ...e, [key]: value }), text: decibels,
});

export const EQUALIZER_KNOBS: readonly Knob<Equalizer>[] = [
  band('low'),
  band('mid'),
  { key: 'midHz', min: 0, max: 100, step: 1, read: (e) => fromHertz(e.midHz), turn: (e, value) => ({ ...e, midHz: toHertz(value) }), text: (value) => `${toHertz(value)} Hz` },
  band('high'),
];

export const COMPRESSOR_KNOBS: readonly Knob<Compressor>[] = [
  { key: 'threshold', min: -60, max: 0, step: 1, read: (c) => c.threshold, turn: (c, threshold) => ({ ...c, threshold }), text: decibels },
  { key: 'ratio', min: 1, max: 20, step: 0.5, read: (c) => c.ratio, turn: (c, ratio) => ({ ...c, ratio }), text: (value) => `${value} : 1` },
  { key: 'attack', min: 1, max: 100, step: 1, read: (c) => c.attack, turn: (c, attack) => ({ ...c, attack }), text: milliseconds },
  { key: 'release', min: 10, max: 1000, step: 10, read: (c) => c.release, turn: (c, release) => ({ ...c, release }), text: milliseconds },
  { key: 'gain', min: 0, max: 24, step: 1, read: (c) => c.gain, turn: (c, gain) => ({ ...c, gain }), text: decibels },
];

export const SEND_KNOBS: readonly Knob<TrackEffects>[] = [
  { key: 'reverb', min: 0, max: 100, step: 1, read: (e) => share(e.reverb), turn: (e, value) => ({ ...e, reverb: value / 100 }), text: percent },
  { key: 'delay', min: 0, max: 100, step: 1, read: (e) => share(e.delay), turn: (e, value) => ({ ...e, delay: value / 100 }), text: percent },
];

export const SONG_KNOBS: readonly Knob<SongMix>[] = [
  { key: 'reverbSeconds', min: 0.2, max: 8, step: 0.1, read: (m) => m.reverb.seconds, turn: (m, seconds) => ({ ...m, reverb: { ...m.reverb, seconds } }), text: (value) => `${value} s` },
  { key: 'reverbVolume', min: 0, max: 100, step: 1, read: (m) => share(m.reverb.volume), turn: (m, value) => ({ ...m, reverb: { ...m.reverb, volume: value / 100 } }), text: percent },
  { key: 'delayFeedback', min: 0, max: 90, step: 1, read: (m) => share(m.delay.feedback), turn: (m, value) => ({ ...m, delay: { ...m.delay, feedback: value / 100 } }), text: percent },
  { key: 'delayVolume', min: 0, max: 100, step: 1, read: (m) => share(m.delay.volume), turn: (m, value) => ({ ...m, delay: { ...m.delay, volume: value / 100 } }), text: percent },
];

/** The times between two echoes that can be chosen, in quarter notes. */
export const ECHOES: readonly { readonly quarters: number; readonly text: string }[] = [
  { quarters: 0.25, text: '1/16' },
  { quarters: 0.5, text: '1/8' },
  { quarters: 0.75, text: '3/16' },
  { quarters: 1, text: '1/4' },
  { quarters: 1.5, text: '3/8' },
  { quarters: 2, text: '1/2' },
];

export const hasEffects = ({ equalizer, compressor, reverb, delay }: TrackEffects): boolean =>
  equalizer !== null || compressor !== null || reverb > 0 || delay > 0;
