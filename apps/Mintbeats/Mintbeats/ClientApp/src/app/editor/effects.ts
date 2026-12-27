import type { Chorus, Distortion, Equalizer, Phaser, PreciseCompressor, SongMix, TrackEffects, WarmCompressor } from '@mintplayer/music-model';
import type { Knob } from './knob';
import { percent, share } from './knob';

// The sliders of the effects (docs/mintbeats_PRD.md D63 to D65 and D73): what each one turns, and how it shows it.

const decibels = (value: number): string => `${value > 0 ? '+' : ''}${value} dB`;
const milliseconds = (value: number): string => `${value} ms`;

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

/** A slider in percent, for a part of 0 to 1. */
const part = <K extends string, T extends { readonly [P in K]: number }>(key: K, name: string = key, max = 100): Knob<T> => ({
  key: name, min: 0, max, step: 1, read: (from) => share(from[key]), turn: (from, value) => ({ ...from, [key]: value / 100 }), text: percent,
});
const turns = <T extends { readonly rate: number }>(max: number): Knob<T> => ({
  key: 'rate', min: 0.05, max, step: 0.05, read: (from) => from.rate, turn: (from, rate) => ({ ...from, rate }), text: (value) => `${value} Hz`,
});

export const COMPRESSOR_KNOBS: readonly Knob<PreciseCompressor>[] = [
  { key: 'threshold', min: -60, max: 0, step: 1, read: (c) => c.threshold, turn: (c, threshold) => ({ ...c, threshold }), text: decibels },
  { key: 'ratio', min: 1, max: 20, step: 0.5, read: (c) => c.ratio, turn: (c, ratio) => ({ ...c, ratio }), text: (value) => `${value} : 1` },
  { key: 'attack', min: 1, max: 100, step: 1, read: (c) => c.attack, turn: (c, attack) => ({ ...c, attack }), text: milliseconds },
  { key: 'release', min: 10, max: 1000, step: 10, read: (c) => c.release, turn: (c, release) => ({ ...c, release }), text: milliseconds },
  { key: 'gain', min: 0, max: 24, step: 1, read: (c) => c.gain, turn: (c, gain) => ({ ...c, gain }), text: decibels },
];

export const WARM_KNOBS: readonly Knob<WarmCompressor>[] = [
  part('pressure'),
  part('speed'),
  { key: 'level', min: -24, max: 12, step: 1, read: (c) => c.gain, turn: (c, gain) => ({ ...c, gain }), text: decibels },
];

export const DISTORTION_KNOBS: readonly Knob<Distortion>[] = [
  part('drive'),
  part('lowCut'),
  { key: 'level', min: -36, max: 12, step: 1, read: (d) => d.level, turn: (d, level) => ({ ...d, level }), text: decibels },
  part('mix'),
];
export const CHORUS_KNOBS: readonly Knob<Chorus>[] = [turns(8), part('depth'), part('mix')];
export const PHASER_KNOBS: readonly Knob<Phaser>[] = [turns(8), part('feedback', 'sharpness', 95), part('mix')];

export const SEND_KNOBS: readonly Knob<TrackEffects>[] = [
  { key: 'reverb', min: 0, max: 100, step: 1, read: (e) => share(e.reverb), turn: (e, value) => ({ ...e, reverb: value / 100 }), text: percent },
  { key: 'delay', min: 0, max: 100, step: 1, read: (e) => share(e.delay), turn: (e, value) => ({ ...e, delay: value / 100 }), text: percent },
];

export const SONG_KNOBS: readonly Knob<SongMix>[] = [
  { key: 'reverbSeconds', min: 0.2, max: 15, step: 0.1, read: (m) => m.reverb.seconds, turn: (m, seconds) => ({ ...m, reverb: { ...m.reverb, seconds } }), text: (value) => `${value} s` },
  { key: 'reverbVolume', min: 0, max: 100, step: 1, read: (m) => share(m.reverb.volume), turn: (m, value) => ({ ...m, reverb: { ...m.reverb, volume: value / 100 } }), text: percent },
  { key: 'delayFeedback', min: 0, max: 90, step: 1, read: (m) => share(m.delay.feedback), turn: (m, value) => ({ ...m, delay: { ...m.delay, feedback: value / 100 } }), text: percent },
  { key: 'delayVolume', min: 0, max: 100, step: 1, read: (m) => share(m.delay.volume), turn: (m, value) => ({ ...m, delay: { ...m.delay, volume: value / 100 } }), text: percent },
];

/** Only for the delay on tape. */
export const TAPE_KNOBS: readonly Knob<SongMix>[] = [
  { key: 'tone', min: 0, max: 100, step: 1, read: (m) => share(m.delay.tone), turn: (m, value) => ({ ...m, delay: { ...m.delay, tone: value / 100 } }), text: percent },
  { key: 'flutter', min: 0, max: 100, step: 1, read: (m) => share(m.delay.flutter), turn: (m, value) => ({ ...m, delay: { ...m.delay, flutter: value / 100 } }), text: percent },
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

export const hasEffects = ({ reverb, delay, ...inserts }: TrackEffects): boolean => reverb > 0 || delay > 0 || Object.values(inserts).some((own) => own !== null);
