import type { Envelope, ModelPatch, SynthModel } from '@mintplayer/music-model';

// What each model begins with when it is chosen (docs/mintbeats_PRD.md D73). The gains are measured: as loud as the other instruments.

const env = (attack: number, decay: number, sustain: number, release: number): Envelope => ({ attack, decay, sustain, release });
const HELD = env(0.005, 0.6, 0.7, 0.2);
const SLOW = env(0.3, 1, 0.85, 0.6);
/** The model dies away by itself, and a key that is let go damps it. */
const DAMPED = env(0.001, 1, 1, 0.4);
/** Nobody holds a drum. */
const LEFT = env(0.001, 1, 1, 4);

type Moving = readonly [pitch: number, timbre: number, morph: number, decay: number];
const STILL: Moving = [0, 0, 0, 0.3];

function sound(model: SynthModel, gain: number, [harmonics, timbre, morph]: readonly [number, number, number], amp: Envelope, gate = 1, [pitch, brighter, other, decay] = STILL): ModelPatch {
  return { kind: 'model', model, gain, harmonics, timbre, morph, envelope: { pitch, timbre: brighter, morph: other, decay }, amp, gate };
}

export const MODEL_PATCHES: { readonly [K in SynthModel]: ModelPatch } = {
  analog: sound('analog', 0.097, [0.53, 0.65, 0.65], HELD, 0.6),
  filtered: sound('filtered', 0.232, [0.3, 0.35, 0.3], HELD, 1, [0, 0.3, 0, 0.4]),
  phase: sound('phase', 0.092, [0.5, 0.35, 0.3], HELD, 0.8, [0, 0.3, 0, 0.5]),
  folded: sound('folded', 0.132, [0.5, 0.35, 0.4], HELD, 0.8, [0, 0.25, 0, 0.5]),
  fm: sound('fm', 0.109, [0.36, 0.35, 0.5], HELD, 1, [0, 0.35, 0, 0.6]),
  formant: sound('formant', 0.257, [0.6, 0.5, 0.35], HELD),
  additive: sound('additive', 0.091, [0.2, 0.15, 0.6], HELD, 1, [0, 0.15, 0, 0.5]),
  terrain: sound('terrain', 0.103, [0.3, 0.5, 0.5], HELD),
  swarm: sound('swarm', 0.14, [0.3, 0.45, 0.8], SLOW),
  noise: sound('noise', 0.24, [0.5, 1, 0.7], HELD),
  particles: sound('particles', 0.57, [0.4, 0.5, 0.75], SLOW),
  string: sound('string', 0.461, [0.25, 0.6, 0.7], DAMPED),
  modal: sound('modal', 0.226, [0.3, 0.4, 0.6], DAMPED),
  'kick-analog': sound('kick-analog', 0.27, [0.4, 0.4, 0.5], LEFT),
  'kick-electronic': sound('kick-electronic', 0.205, [0.5, 0.4, 0.6], LEFT),
  'snare-analog': sound('snare-analog', 0.408, [0.6, 0.5, 0.4], LEFT),
  'snare-electronic': sound('snare-electronic', 0.406, [0.6, 0.4, 0.4], LEFT),
  'hat-analog': sound('hat-analog', 0.681, [0.3, 0.6, 0.3], LEFT),
  'hat-electronic': sound('hat-electronic', 0.203, [0.3, 0.7, 0.4], LEFT),
};
