import { MODEL_PATCHES } from '@mintplayer/music-engine';
import type { ModelPatch, SynthModel } from '@mintplayer/music-model';
import type { Knob } from './knob';
import { inside, percent, share } from './knob';
import { ENVELOPE, SECONDS, secondsText } from './synth';

// The sliders of the models (docs/mintbeats_PRD.md D73). Three of them do something else in each model, and are named after it.

/** The names of `harmonics`, `timbre` and `morph`, under the texts `app.synth.controls`. */
const CONTROLS: { readonly [K in SynthModel]: readonly [string, string, string] } = {
  analog: ['distance', 'firstWave', 'secondWave'],
  filtered: ['resonance', 'opening', 'wave'],
  phase: ['ratio', 'amount', 'asymmetry'],
  folded: ['wave', 'folding', 'asymmetry'],
  fm: ['ratio', 'amount', 'feedback'],
  formant: ['ratio', 'vowel', 'contour'],
  additive: ['hills', 'centre', 'narrowness'],
  terrain: ['landscape', 'circle', 'place'],
  swarm: ['spread', 'density', 'overlap'],
  noise: ['filterKind', 'fineness', 'resonance'],
  particles: ['spread', 'density', 'space'],
  string: ['material', 'brightness', 'ringing'],
  modal: ['material', 'brightness', 'ringing'],
  'kick-analog': ['punch', 'brightness', 'ringing'],
  'kick-electronic': ['punch', 'brightness', 'ringing'],
  'snare-analog': ['snares', 'tone', 'ringing'],
  'snare-electronic': ['snares', 'tone', 'ringing'],
  'hat-analog': ['noisiness', 'brightness', 'ringing'],
  'hat-electronic': ['noisiness', 'brightness', 'ringing'],
};

type Share = 'gain' | 'harmonics' | 'timbre' | 'morph' | 'gate';
const part = (key: string, of: Share): Knob<ModelPatch> => ({ key, min: 0, max: 100, step: 1, read: (p) => share(p[of]), turn: (p, value) => ({ ...p, [of]: value / 100 }), text: percent });

type Start = ModelPatch['envelope'];
const signed = (value: number): string => `${value > 0 ? '+' : ''}${value}`;
const push = (key: string, of: 'pitch' | 'timbre' | 'morph', most: number): Knob<Start> => ({
  key, min: -most, max: most, step: 1, read: (e) => Math.round(e[of] * most), turn: (e, value) => ({ ...e, [of]: value / most }), text: signed,
});

export const MODEL_AMP_KNOBS: readonly Knob<ModelPatch>[] = [...inside<ModelPatch, 'amp'>('amp', ENVELOPE), part('controls.gate', 'gate')];

export function soundKnobs(model: SynthModel): readonly Knob<ModelPatch>[] {
  const [harmonics, timbre, morph] = CONTROLS[model];
  return [part('gain', 'gain'), part(`controls.${harmonics}`, 'harmonics'), part(`controls.${timbre}`, 'timbre'), part(`controls.${morph}`, 'morph')];
}

/** How a note begins: away from the sliders above, and then to them. */
export function startKnobs(model: SynthModel): readonly Knob<ModelPatch>[] {
  const [, timbre, morph] = CONTROLS[model];
  return inside<ModelPatch, 'envelope'>('envelope', [
    push('controls.pitch', 'pitch', 48),
    push(`controls.${timbre}`, 'timbre', 100),
    push(`controls.${morph}`, 'morph', 100),
    { key: 'controls.within', min: 0, max: 100, step: 1, read: (e) => SECONDS.from(Math.max(0.001, e.decay)), turn: (e, value) => ({ ...e, decay: SECONDS.to(value) }), text: secondsText },
  ]);
}

/** What a model begins with when it is chosen. */
export const firstOf = (model: SynthModel): ModelPatch => MODEL_PATCHES[model];
