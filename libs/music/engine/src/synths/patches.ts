// The synths of our own (PRD D22), as numbers only. A song stores the instrument's id, and the bank says which of these that is; or it has a sound of its own (D68).

import type { Envelope, Filter, Oscillator, SynthPatch, Wave } from '@mintplayer/music-model';

const osc = (wave: Wave, level: number, semitones = 0, detune = 0, pan = 0): Oscillator => ({ wave, level, semitones, detune, pan });
const env = (attack: number, decay: number, sustain: number, release: number): Envelope => ({ attack, decay, sustain, release });
const filter = (cutoff: number, keyTrack: number, envelope: number, resonance: number): Filter => ({ cutoff, keyTrack, envelope, resonance });

export const SYNTH_PATCHES = {
  'bass-analog': {
    gain: 0.098,
    oscillators: [osc('saw', 0.8), osc('square', 0.25, -12)],
    noise: 0,
    amp: env(0.004, 0.6, 0.7, 0.08),
    filter: filter(260, 0.4, 3, 1.4),
    filterEnvelope: env(0.001, 0.25, 0.15, 0.1),
  },
  'bass-fm': {
    gain: 0.110,
    oscillators: [osc('sine', 1)],
    noise: 0,
    fm: { ratio: 1, index: 3, decay: 0.35, sustainIndex: 0.6 },
    amp: env(0.003, 0.9, 0.5, 0.1),
    filter: filter(2400, 0.5, 0, 0.7),
    filterEnvelope: env(0.001, 0.2, 0, 0.1),
  },
  'synth-strings': {
    gain: 0.104,
    oscillators: [osc('saw', 0.5, 0, -9, -0.6), osc('saw', 0.5, 0, 9, 0.6), osc('saw', 0.3, 12, 3, 0)],
    noise: 0,
    amp: env(0.18, 0.8, 0.85, 0.35),
    filter: filter(2600, 0.5, 0, 0.6),
    filterEnvelope: env(0.3, 1, 0.8, 0.3),
    vibrato: { rate: 5.2, cents: 7, delay: 0.3 },
  },
  'synth-strings-slow': {
    gain: 0.099,
    oscillators: [osc('saw', 0.5, 0, -7, -0.7), osc('saw', 0.5, 0, 7, 0.7), osc('triangle', 0.4, -12)],
    noise: 0,
    amp: env(0.6, 1.5, 0.85, 0.7),
    filter: filter(1500, 0.4, 0.8, 0.6),
    filterEnvelope: env(1.2, 1.5, 0.6, 0.6),
    vibrato: { rate: 4.6, cents: 6, delay: 0.6 },
  },
  'synth-brass': {
    gain: 0.089,
    oscillators: [osc('saw', 0.6, 0, -5, -0.25), osc('saw', 0.6, 0, 5, 0.25)],
    noise: 0,
    amp: env(0.025, 0.4, 0.85, 0.15),
    filter: filter(520, 0.5, 2.8, 0.9),
    filterEnvelope: env(0.07, 0.5, 0.55, 0.15),
  },
  'synth-brass-soft': {
    gain: 0.093,
    oscillators: [osc('saw', 0.6, 0, -4, -0.25), osc('square', 0.35, 0, 4, 0.25)],
    noise: 0,
    amp: env(0.07, 0.5, 0.85, 0.2),
    filter: filter(450, 0.5, 2.1, 0.7),
    filterEnvelope: env(0.14, 0.7, 0.5, 0.2),
  },
  'lead-square': {
    gain: 0.054,
    oscillators: [osc('square', 0.8), osc('square', 0.25, 0, 6)],
    noise: 0,
    amp: env(0.006, 0.3, 0.85, 0.08),
    filter: filter(3400, 0.5, 0.5, 0.8),
    filterEnvelope: env(0.001, 0.3, 0.5, 0.1),
    vibrato: { rate: 5.5, cents: 14, delay: 0.35 },
  },
  'lead-saw': {
    gain: 0.077,
    oscillators: [osc('saw', 0.7, 0, -6, -0.3), osc('saw', 0.7, 0, 6, 0.3)],
    noise: 0,
    amp: env(0.006, 0.4, 0.8, 0.1),
    filter: filter(3000, 0.5, 1, 1),
    filterEnvelope: env(0.001, 0.35, 0.35, 0.1),
    vibrato: { rate: 5.5, cents: 10, delay: 0.35 },
  },
  'lead-fifths': {
    gain: 0.088,
    oscillators: [osc('saw', 0.7, 0, -4, -0.4), osc('saw', 0.55, 7, 4, 0.4)],
    noise: 0,
    amp: env(0.008, 0.4, 0.8, 0.12),
    filter: filter(2400, 0.5, 1, 0.9),
    filterEnvelope: env(0.001, 0.4, 0.4, 0.1),
  },
  'lead-bass': {
    gain: 0.097,
    oscillators: [osc('saw', 0.6, 0, 3), osc('square', 0.4, -12), osc('saw', 0.3, -12, -5)],
    noise: 0,
    amp: env(0.004, 0.4, 0.75, 0.1),
    filter: filter(900, 0.5, 2.2, 1.2),
    filterEnvelope: env(0.001, 0.3, 0.3, 0.1),
  },
  'pad-newage': {
    gain: 0.057,
    oscillators: [osc('sine', 0.8, 0, -3, -0.4), osc('triangle', 0.5, 12, 3, 0.4), osc('sine', 0.4, 0, 5, 0.2)],
    noise: 0,
    fm: { ratio: 3, index: 2.2, decay: 1.2, sustainIndex: 0.15 },
    amp: env(0.02, 2.5, 0.55, 1),
    filter: filter(4000, 0.4, 0, 0.6),
    filterEnvelope: env(0.01, 1, 0.5, 0.5),
  },
  'pad-warm': {
    gain: 0.086,
    oscillators: [osc('triangle', 0.7, 0, -6, -0.6), osc('saw', 0.35, 0, 6, 0.6), osc('sine', 0.5, -12)],
    noise: 0,
    amp: env(0.45, 1.5, 0.85, 0.9),
    filter: filter(900, 0.35, 0.6, 0.6),
    filterEnvelope: env(0.9, 2, 0.6, 0.8),
  },
  'pad-poly': {
    gain: 0.098,
    oscillators: [osc('saw', 0.55, 0, -8, -0.5), osc('square', 0.35, 0, 8, 0.5)],
    noise: 0,
    amp: env(0.02, 0.9, 0.7, 0.4),
    filter: filter(1400, 0.5, 1.6, 0.9),
    filterEnvelope: env(0.005, 0.7, 0.35, 0.4),
  },
  'pad-sweep': {
    gain: 0.081,
    oscillators: [osc('saw', 0.5, 0, -10, -0.7), osc('saw', 0.5, 0, 10, 0.7)],
    noise: 0.015,
    amp: env(0.7, 1.5, 0.9, 1.1),
    filter: filter(700, 0.3, 0, 2.4),
    filterEnvelope: env(0.5, 1, 1, 1),
    sweep: { rate: 0.14, octaves: 1.8 },
  },
} satisfies Record<string, SynthPatch>;

export type SynthPatchName = keyof typeof SYNTH_PATCHES;
