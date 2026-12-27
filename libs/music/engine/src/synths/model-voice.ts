import type { ModelPatch, SynthModel } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import { Noise, Particles, Swarm } from '../models/clouds';
import { AnalogHat, AnalogKick, AnalogSnare, ElectronicHat, ElectronicKick, ElectronicSnare } from '../models/drums';
import { BLOCK, Leveller, LowPassGate } from '../models/dsp';
import { clamp } from '../models/maths';
import type { IModel, ModelInput } from '../models/model';
import { Modal, PluckedString } from '../models/struck';
import { Additive, Analog, Filtered, Folded, Formant, PhaseDistortion, Terrain, TwoOperators } from '../models/tones';
import { Adsr } from './adsr';
import { SynthNote } from './synth-note';

interface Kind {
  readonly make: (rate: number) => IModel;
  /** Plaits' own levels: below zero it is a push into something that holds the sound at one. */
  readonly level: number;
  /** It dies away by itself. */
  readonly isStruck?: true;
}

const KINDS: { readonly [K in SynthModel]: Kind } = {
  analog: { make: (rate) => new Analog(rate), level: 0.8 },
  filtered: { make: (rate) => new Filtered(rate), level: 1 },
  phase: { make: (rate) => new PhaseDistortion(rate), level: 0.7 },
  folded: { make: (rate) => new Folded(rate), level: 0.7 },
  fm: { make: (rate) => new TwoOperators(rate), level: 0.6 },
  formant: { make: (rate) => new Formant(rate), level: 0.7 },
  additive: { make: (rate) => new Additive(rate), level: 0.8 },
  terrain: { make: (rate) => new Terrain(rate), level: 0.7 },
  swarm: { make: (rate) => new Swarm(rate), level: -3 },
  noise: { make: (rate) => new Noise(rate), level: -1 },
  particles: { make: (rate) => new Particles(rate), level: -2 },
  string: { make: (rate) => new PluckedString(rate), level: -1, isStruck: true },
  modal: { make: (rate) => new Modal(rate), level: -1, isStruck: true },
  'kick-analog': { make: (rate) => new AnalogKick(rate), level: 0.8, isStruck: true },
  'kick-electronic': { make: (rate) => new ElectronicKick(rate), level: 0.8, isStruck: true },
  'snare-analog': { make: (rate) => new AnalogSnare(rate), level: 0.8, isStruck: true },
  'snare-electronic': { make: (rate) => new ElectronicSnare(rate), level: 0.8, isStruck: true },
  'hat-analog': { make: (rate) => new AnalogHat(rate), level: 0.8, isStruck: true },
  'hat-electronic': { make: (rate) => new ElectronicHat(rate), level: 0.8, isStruck: true },
};

/** What was struck has ended when it was this quiet for this many seconds. */
const QUIET = 1e-5;
const QUIET_TIME = 0.25;

/** One note of a model (docs/mintbeats_PRD.md D73). The models are made when a patch is loaded, so that a note allocates nothing. */
export class ModelVoice extends SynthNote<ModelPatch> {
  private readonly models = new Map<SynthModel, IModel>();
  private readonly block = new Float32Array(BLOCK);
  private readonly input: ModelInput = { note: 60, harmonics: 0, timbre: 0, morph: 0, accent: 0, isStruck: false };
  private readonly amp = new Adsr();
  private readonly gate: LowPassGate;
  private readonly leveller = new Leveller();
  private patch: ModelPatch | undefined;
  private model: IModel | undefined;
  private place = BLOCK;
  private velocity = 0;
  private movement = 0;
  private quiet = 0;

  constructor(private readonly rate: number) {
    super();
    this.gate = new LowPassGate(rate);
  }

  override prepare(patch: ModelPatch): void {
    if (!this.models.has(patch.model)) this.models.set(patch.model, KINDS[patch.model].make(this.rate));
  }

  protected begin(patch: ModelPatch, velocity: number): void {
    this.velocity = velocity;
    this.amp.start(patch.amp, this.rate);
    this.gate.reset();
    this.strike(patch);
  }

  change(patch: ModelPatch): void {
    const isOther = patch.model !== this.patch?.model;
    this.patch = patch;
    this.amp.change(patch.amp, this.rate);
    if (isOther) this.strike(patch);
  }

  private strike(patch: ModelPatch): void {
    this.patch = patch;
    this.prepare(patch);
    this.model = this.models.get(patch.model);
    // Every key its own chance, and every time the same one.
    this.model?.reset(0x2545f491 ^ (this.key * 7919));
    this.leveller.reset();
    this.input.isStruck = true;
    this.movement = 1;
    this.quiet = 0;
    this.place = BLOCK;
  }

  protected letGo(): void {
    this.amp.release();
  }

  render([left, right]: StereoOutput, offset: number, count: number): void {
    for (let done = 0; done < count; ) {
      if (this.place === BLOCK) {
        this.next();
        if (!this.active) return;
      }
      const many = Math.min(count - done, BLOCK - this.place);
      for (let i = 0; i < many; i++) {
        const sample = this.block[this.place + i];
        left[offset + done + i] += sample;
        right[offset + done + i] += sample;
      }
      this.place += many;
      done += many;
    }
  }

  private next(): void {
    const { patch, model, input, block } = this;
    if (patch === undefined || model === undefined || this.amp.done) return this.stop();
    const { envelope } = patch;
    const moved = (from: number, by: number): number => clamp(from + by * this.movement, 0, 1);
    input.note = this.key + 12 * Math.log2(this.pitch) + 48 * envelope.pitch * this.movement * this.movement;
    input.harmonics = patch.harmonics;
    input.timbre = moved(patch.timbre, envelope.timbre);
    input.morph = moved(patch.morph, envelope.morph);
    input.accent = this.velocity;
    this.movement *= Math.exp((-4.6 * BLOCK) / Math.max(BLOCK, envelope.decay * this.rate));
    model.render(input, block);
    input.isStruck = false;

    const { level, isStruck } = KINDS[patch.model];
    if (level < 0) this.leveller.process(-level, block);
    this.gate.process(this.amp.skip(BLOCK), patch.gate, block);
    const gain = patch.gain * this.velocity ** 1.6 * (level < 0 ? 1 : level);
    let peak = 0;
    for (let i = 0; i < BLOCK; i++) {
      peak = Math.max(peak, Math.abs(block[i]));
      block[i] *= gain;
    }
    this.place = 0;
    this.quiet = peak < QUIET ? this.quiet + BLOCK : 0;
    if (isStruck && this.quiet > QUIET_TIME * this.rate) this.stop();
  }
}
