import type { Envelope, SynthPatch, Wave } from '@mintplayer/music-model';
import { MAX_OSCILLATORS } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';

// One note of a synth. Everything it needs is made when it is made, so that nothing is allocated on the audio thread.

/** Filter, envelopes' slow parts and LFOs move in steps of this many samples; nobody hears a step of 0.3 ms. */
const CONTROL = 16;
/** A release has ended when it is this quiet. */
const SILENT = 1e-4;
/** No modulator or harmonic is asked for above this: what is above half the sample rate folds back as noise. */
const TOP_HZ = 16_000;
const TWO_PI = 2 * Math.PI;

const enum Stage {
  Attack,
  Decay,
  Release,
}

class Adsr {
  level = 0;
  private stage = Stage.Attack;
  private attackStep = 0;
  private decayRate = 0;
  private releaseRate = 0;
  private sustain = 0;

  start(envelope: Envelope, rate: number): void {
    this.level = 0;
    this.stage = Stage.Attack;
    this.change(envelope, rate);
  }

  /** Other times, from the level where it is. */
  change(envelope: Envelope, rate: number): void {
    this.attackStep = 1 / Math.max(1, envelope.attack * rate);
    // Exponential, to within 1% of the target after the given time.
    this.decayRate = Math.exp(-4.6 / Math.max(1, envelope.decay * rate));
    this.releaseRate = Math.exp(-6.9 / Math.max(1, envelope.release * rate));
    this.sustain = envelope.sustain;
  }

  release(): void {
    this.stage = Stage.Release;
  }

  next(): number {
    if (this.stage === Stage.Attack) {
      this.level += this.attackStep;
      if (this.level >= 1) {
        this.level = 1;
        this.stage = Stage.Decay;
      }
    } else if (this.stage === Stage.Decay) {
      this.level = this.sustain + (this.level - this.sustain) * this.decayRate;
    } else {
      this.level *= this.releaseRate;
    }
    return this.level;
  }

  /** The same, `count` samples at once. */
  skip(count: number): number {
    for (let i = 0; i < count; i++) this.next();
    return this.level;
  }

  get done(): boolean {
    return this.stage === Stage.Release && this.level < SILENT;
  }
}

/** A step of one sample around a jump, smoothed, so that saw and square do not alias (polyBLEP). */
function blep(phase: number, step: number): number {
  if (phase < step) {
    const t = phase / step;
    return t + t - t * t - 1;
  }
  if (phase > 1 - step) {
    const t = (phase - 1) / step;
    return t * t + t + t + 1;
  }
  return 0;
}

function wave(shape: Wave, phase: number, step: number): number {
  switch (shape) {
    case 'sine':
      return Math.sin(TWO_PI * phase);
    case 'saw':
      return 2 * phase - 1 - blep(phase, step);
    case 'square':
      return (phase < 0.5 ? 1 : -1) + blep(phase, step) - blep((phase + 0.5) % 1, step);
    case 'triangle':
      // Its harmonics fall away fast enough to be left as it is.
      return 1 - 4 * Math.abs(phase - 0.5);
  }
}

/** A state variable low-pass (topology preserving), which stays stable while its cutoff moves. */
class LowPass {
  private s1 = 0;
  private s2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;

  reset(): void {
    this.s1 = 0;
    this.s2 = 0;
  }

  set(cutoff: number, resonance: number, rate: number): void {
    const g = Math.tan(Math.PI * Math.min(cutoff, rate * 0.45) / rate);
    const k = 1 / resonance;
    this.a1 = 1 / (1 + g * (g + k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  next(input: number): number {
    const v3 = input - this.s2;
    const v1 = this.a1 * this.s1 + this.a2 * v3;
    const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    return v2;
  }
}

export class SynthVoice {
  active = false;
  held = false;
  output = 0;
  key = 0;
  id = '';
  /** Counts up with every note, so that the oldest one can be taken. */
  age = 0;
  /** What a bend makes of its frequency. */
  pitch = 1;

  private patch: SynthPatch | undefined;
  private readonly amp = new Adsr();
  private readonly filterEnv = new Adsr();
  private readonly left = new LowPass();
  private readonly right = new LowPass();
  private readonly phases = new Float64Array(MAX_OSCILLATORS);
  private readonly steps = new Float64Array(MAX_OSCILLATORS);
  private readonly panLeft = new Float64Array(MAX_OSCILLATORS);
  private readonly panRight = new Float64Array(MAX_OSCILLATORS);
  private modPhase = 0;
  private modStep = 0;
  private index = 0;
  private indexRest = 0;
  private indexRate = 0;
  private frequency = 0;
  private velocity = 0;
  private gain = 0;
  private time = 0;
  private control = 0;
  private bend = 1;
  private noise = 1;

  start(patch: SynthPatch, key: number, velocity: number, rate: number): void {
    this.active = true;
    this.held = true;
    this.key = key;
    this.frequency = 440 * 2 ** ((key - 69) / 12);
    this.velocity = velocity / 127;
    this.time = 0;
    this.control = 0;
    this.pitch = 1;
    this.bend = 1;
    this.noise = 0x2545f491 ^ key;
    this.amp.start(patch.amp, rate);
    this.filterEnv.start(patch.filterEnvelope, rate);
    this.left.reset();
    this.right.reset();
    // Different starting phases, or unison starts with a click and a comb.
    for (let i = 0; i < MAX_OSCILLATORS; i++) this.phases[i] = (i * 0.37) % 1;
    this.modPhase = 0;
    this.shape(patch, rate);
    const fm = patch.fm;
    this.index = fm === undefined ? 0 : Math.min(fm.index * (0.5 + 0.5 * this.velocity), this.mostIndex(fm.ratio));
  }

  /** Another sound for the note that sounds: it goes on where it is. */
  change(patch: SynthPatch, rate: number): void {
    this.amp.change(patch.amp, rate);
    this.filterEnv.change(patch.filterEnvelope, rate);
    if (patch.vibrato === undefined) this.bend = 1;
    this.shape(patch, rate);
  }

  private shape(patch: SynthPatch, rate: number): void {
    this.patch = patch;
    // The same curve as a SoundFont's velocity, more or less: half the velocity is a quarter of the level.
    this.gain = patch.gain * this.velocity ** 1.6;
    for (let i = 0; i < patch.oscillators.length && i < MAX_OSCILLATORS; i++) {
      const o = patch.oscillators[i];
      this.steps[i] = (this.frequency * 2 ** ((o.semitones + o.detune / 100) / 12)) / rate;
      this.panLeft[i] = Math.cos(((o.pan + 1) * Math.PI) / 4) * o.level * Math.SQRT2;
      this.panRight[i] = Math.sin(((o.pan + 1) * Math.PI) / 4) * o.level * Math.SQRT2;
    }
    const fm = patch.fm;
    if (fm !== undefined) {
      this.modStep = (this.frequency * fm.ratio) / rate;
      this.indexRest = Math.min(fm.sustainIndex, this.mostIndex(fm.ratio));
      this.index = Math.min(this.index, this.mostIndex(fm.ratio));
      this.indexRate = Math.exp((-4.6 * CONTROL) / Math.max(1, fm.decay * rate));
    } else {
      this.index = 0;
      this.indexRest = 0;
      this.modStep = 0;
    }
  }

  /** Carson's rule: the sidebands reach about (index + 1) times the modulator above the carrier. High keys get less. */
  private mostIndex(ratio: number): number {
    return Math.max(0, (TOP_HZ - this.frequency) / (this.frequency * ratio) - 1);
  }

  release(): void {
    this.held = false;
    this.amp.release();
    this.filterEnv.release();
  }

  stop(): void {
    this.active = false;
    this.held = false;
  }

  /** Adds `count` samples from `offset`. */
  render(out: StereoOutput, offset: number, count: number, rate: number): void {
    const patch = this.patch;
    if (patch === undefined) return;
    const [outLeft, outRight] = out;
    const bend = this.pitch;
    const oscillators = Math.min(patch.oscillators.length, MAX_OSCILLATORS);
    for (let done = 0; done < count; done++) {
      if (this.control === 0) this.update(patch, rate);
      if (--this.control < 0) this.control = 0;
      let l = 0;
      let r = 0;
      let modulation = 0;
      if (this.modStep > 0) {
        modulation = (this.index * Math.sin(TWO_PI * this.modPhase)) / TWO_PI;
        this.modPhase = (this.modPhase + this.modStep * this.bend * bend) % 1;
      }
      for (let i = 0; i < oscillators; i++) {
        const shape = patch.oscillators[i].wave;
        const step = this.steps[i] * this.bend * bend;
        let phase = this.phases[i];
        // Only sines are modulated: a jump of a saw would move away from where its smoothing is.
        const read = shape === 'sine' && modulation !== 0 ? (((phase + modulation) % 1) + 1) % 1 : phase;
        // Above this the wave is nothing but its own aliases.
        const value = step < 0.45 ? wave(shape, read, step) : 0;
        phase += step;
        this.phases[i] = phase - Math.floor(phase);
        l += value * this.panLeft[i];
        r += value * this.panRight[i];
      }
      if (patch.noise > 0) {
        let x = this.noise;
        x ^= x << 13;
        x ^= x >>> 17;
        x ^= x << 5;
        this.noise = x;
        const n = (x / 0x80000000) * patch.noise;
        l += n;
        r += n;
      }
      const level = this.amp.next() * this.gain;
      outLeft[offset + done] += this.left.next(l) * level;
      outRight[offset + done] += this.right.next(r) * level;
    }
    if (this.amp.done) this.stop();
  }

  /** The slow parts, once per control step. */
  private update(patch: SynthPatch, rate: number): void {
    this.control = CONTROL;
    this.time += CONTROL / rate;
    const envelope = this.filterEnv.skip(CONTROL);
    const f = patch.filter;
    let octaves = f.envelope * envelope * (0.6 + 0.4 * this.velocity) + f.keyTrack * ((this.key - 60) / 12);
    if (patch.sweep !== undefined) octaves += patch.sweep.octaves * Math.sin(TWO_PI * patch.sweep.rate * this.time);
    const cutoff = f.cutoff * 2 ** octaves;
    this.left.set(cutoff, f.resonance, rate);
    this.right.set(cutoff, f.resonance, rate);
    const vibrato = patch.vibrato;
    if (vibrato !== undefined && this.time > vibrato.delay) {
      const depth = Math.min(1, (this.time - vibrato.delay) * 2) * vibrato.cents;
      this.bend = 2 ** ((depth * Math.sin(TWO_PI * vibrato.rate * this.time)) / 1200);
    }
    if (this.modStep > 0) this.index = this.indexRest + (this.index - this.indexRest) * this.indexRate;
  }
}
