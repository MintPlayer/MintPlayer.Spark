import { BLOCK, Chance, Glide, OnePole, settled, StateFilter } from './dsp';
import { clamp, ratio, sine, softClip } from './maths';
import type { IModel, ModelInput } from './model';
import { frequencyOf } from './model';
import { PlainOscillator } from './oscillators';

// The drums of Plaits by Emilie Gillet (MIT; see NOTICE.md): of each one after a circuit, and one made of simple waves.

const diode = (x: number): number => (x >= 0 ? x : (1.4 * x) / (1 + Math.abs(2 * x)));

/** A knock on a filter that rings, as in the drum machines of 1980. */
export class AnalogKick implements IModel {
  private readonly ring = new StateFilter();
  private readonly pushes = { before: new Glide(), after: new Glide() };
  private pulseLeft = 0;
  private bendLeft = 0;
  private pulse = 0;
  private height = 0;
  private pulseLow = 0;
  private bendLow = 0;
  private again = 0;
  private low = 0;
  private tone = 0;

  constructor(private readonly rate: number) {}

  reset(): void {
    this.ring.reset();
    this.pushes.before.reset();
    this.pushes.after.reset();
    this.pulseLeft = 0;
    this.bendLeft = 0;
    this.pulse = 0;
    this.height = 0;
    this.pulseLow = 0;
    this.bendLow = 0;
    this.again = 0;
    this.low = 0;
    this.tone = 0;
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const { rate } = this;
    const f0 = frequencyOf(note, rate);
    const attack = Math.min(harmonics * 4, 1);
    const own = clamp(harmonics * 4 - 1, 0, 1);
    const q = 1500 * ratio(morph * 80);
    const toneStep = Math.min(4 * f0 * ratio(timbre * 108), 1);
    const leak = 0.08 * (timbre + 0.25);
    const scale = 0.001 / f0;
    const smooth = Math.min(1, 1 / (0.0001 * rate));
    if (isStruck) {
      this.pulseLeft = Math.floor(0.001 * rate);
      this.bendLeft = Math.floor(0.006 * rate);
      this.height = 3 + 7 * accent;
      this.low = 0;
    }
    for (let i = 0; i < BLOCK; i++) {
      if (this.pulseLeft > 0) this.pulse = --this.pulseLeft > 0 ? this.height : this.height - 1;
      else this.pulse *= 1 - 1 / (0.0002 * rate);
      this.pulseLow += smooth * (this.pulse - this.pulseLow);
      const pulse = diode(this.pulse - this.pulseLow + this.pulse * 0.044);
      let bend = 0;
      if (this.bendLeft > 0) {
        this.again = --this.bendLeft > 0 ? 0 : -0.8;
        bend = 1;
      } else this.again *= 1 - 1 / (0.05 * rate);
      this.bendLow += smooth * (bend - this.bendLow);
      const punch = 0.7 + diode(10 * this.low - 1);
      const f = clamp(f0 * (1 + this.bendLow * 1.7 * attack + punch * 0.08 * own), 0, 0.4);
      this.ring.set(f, 1 + q * f);
      this.ring.next((pulse - this.again * 0.2) * scale);
      this.low = this.ring.low;
      this.tone += toneStep * (pulse * leak + this.ring.band - this.tone);
      out[i] = this.tone;
    }
    this.pulse = settled(this.pulse);
    this.pulseLow = settled(this.pulseLow);
    this.bendLow = settled(this.bendLow);
    this.tone = settled(this.tone);
    this.ring.settle();
    this.drive(0.5 + 0.5 * Math.max(harmonics * 2 - 1, 0) * Math.max(1 - 16 * f0, 0), out);
  }

  private drive(amount: number, out: Float32Array): void {
    const square = amount * amount;
    const least = amount * 0.5;
    const before = least + (square * square * amount * 24 - least) * square;
    this.pushes.before.to(before);
    this.pushes.after.to(1 / softClip(0.33 + amount * (2 - amount) * (before - 0.33)));
    for (let i = 0; i < BLOCK; i++) out[i] = softClip(this.pushes.before.next() * out[i]) * this.pushes.after.next();
  }
}

/** A sine that falls in pitch, with a click and a breath of noise. */
export class ElectronicKick implements IModel {
  private readonly steps = new Glide();
  private readonly click = new StateFilter();
  private readonly chance = new Chance();
  private phase = 0;
  private wander = 0;
  private bend = 0;
  private bendLow = 0;
  private body = 0;
  private bodyLow = 0;
  private knock = 0;
  private knockLow = 0;
  private bodyLeft = 0;
  private bendLeft = 0;
  private tone = 0;
  private clickLow = 0;
  private clickHigh = 0;
  private noiseLow = 0;
  private noiseHigh = 0;

  constructor(private readonly rate: number) {}

  reset(seed: number): void {
    this.chance.seed(seed);
    this.steps.reset();
    this.click.reset();
    this.click.set(5000 / this.rate, 2);
    this.phase = 0;
    this.wander = 0;
    this.bend = 0;
    this.bendLow = 0;
    this.body = 0;
    this.bodyLow = 0;
    this.knock = 0;
    this.knockLow = 0;
    this.bodyLeft = 0;
    this.bendLeft = 0;
    this.tone = 0;
    this.clickLow = 0;
    this.clickHigh = 0;
    this.noiseLow = 0;
    this.noiseHigh = 0;
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const { rate } = this;
    const f0 = frequencyOf(note, rate);
    const dirt = (0.4 - 0.25 * morph * morph) * Math.max(1 - 8 * f0, 0);
    const amount = Math.min(harmonics * 2, 1);
    const length = Math.max(harmonics * 2 - 1, 0) ** 2;
    const bendDecay = 1 - 1 / (0.008 * (1 + length * 4) * rate);
    const bodyDecay = 1 - ratio(-morph * morph * 60) / (0.02 * rate);
    const knockDecay = 1 - 1 / (0.005 * rate);
    const toneStep = Math.min(4 * f0 * ratio(timbre * 108), 1);
    if (isStruck) {
      this.bend = 1;
      this.body = this.knock = 0.3 + 0.7 * accent;
      this.bodyLeft = Math.floor(rate * 0.001);
      this.bendLeft = Math.floor(rate * 0.0013);
    }
    this.steps.to(f0);
    for (let i = 0; i < BLOCK; i++) {
      this.wander += 0.002 * (this.chance.next() - 0.5 - this.wander);
      if (this.bendLeft > 0) {
        this.bendLeft--;
        this.phase = 0.25;
      } else {
        this.bend *= bendDecay;
        this.phase += Math.min(this.steps.next() * (1 + amount * 3.5 * this.bendLow), 0.5);
        if (this.phase >= 1) this.phase -= 1;
      }
      if (this.bodyLeft > 0) this.bodyLeft--;
      else {
        this.body *= bodyDecay;
        this.knock *= knockDecay;
      }
      this.bodyLow += 0.1 * (this.body - this.bodyLow);
      this.knockLow += 0.1 * (this.knock - this.knockLow);
      this.bendLow += 0.1 * (this.bend - this.bendLow);

      // An amplifier of one transistor.
      const s = (dirtySine(this.phase + this.wander * dirt, dirt) - 0.6) * this.bodyLow;
      const body = (3 * s) / (2 + Math.abs(s)) + this.bodyLow * 0.3;
      const mix = -body - (this.clicking(this.bodyLeft > 0 ? 0 : 1) + this.breath()) * this.knockLow * timbre;
      this.tone += toneStep * (mix - this.tone);
      out[i] = this.tone;
    }
  }

  private clicking(input: number): number {
    const error = input - this.clickLow;
    this.clickLow += (error > 0 ? 0.5 : 0.1) * error;
    this.clickHigh += 0.04 * (this.clickLow - this.clickHigh);
    this.click.next(this.clickLow - this.clickHigh);
    return this.click.low;
  }

  private breath(): number {
    this.noiseLow += 0.05 * (this.chance.next() - this.noiseLow);
    this.noiseHigh += 0.005 * (this.noiseLow - this.noiseHigh);
    return this.noiseLow - this.noiseHigh;
  }
}

function dirtySine(at: number, dirt: number): number {
  // Towards zero, as the original does: just below zero it stays there.
  const phase = at - Math.trunc(at);
  const triangle = (phase < 0.5 ? phase : 1 - phase) * 4 - 1;
  const dirty = (2 * triangle) / (1 + Math.abs(triangle));
  return dirty + (1 - dirt) * (sine(phase + 0.75) - dirty);
}

const MODES = [1, 2, 3.18, 4.16, 5.62];

/** Five filters that ring, and noise for the snares. */
export class AnalogSnare implements IModel {
  private readonly rings = MODES.map(() => new StateFilter());
  private readonly gains = MODES.map(() => 0);
  private readonly snares = new StateFilter();
  private readonly chance = new Chance();
  private pulseLeft = 0;
  private pulse = 0;
  private height = 0;
  private pulseLow = 0;
  private rattle = 0;

  constructor(private readonly rate: number) {}

  reset(seed: number): void {
    this.chance.seed(seed);
    for (const filter of [...this.rings, this.snares]) filter.reset();
    this.pulseLeft = 0;
    this.pulse = 0;
    this.height = 0;
    this.pulseLow = 0;
    this.rattle = 0;
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const { rate, gains, rings } = this;
    const f0 = frequencyOf(note, rate);
    const q = 2000 * ratio(morph * (1 + morph * (morph - 1)) * 84);
    const rattleDecay = 1 - ((0.0017 * 48_000) / rate) * ratio(-morph * (50 + harmonics * 10));
    const leak = harmonics * (2 - harmonics) * 0.1;
    const snappy = clamp(harmonics * 1.1 - 0.05, 0, 1);
    if (isStruck) {
      this.pulseLeft = Math.floor(0.001 * rate);
      this.height = 3 + 7 * accent;
      this.rattle = 2;
    }
    for (let m = 0; m < MODES.length; m++) {
      const f = Math.min(f0 * MODES[m], 0.499);
      rings[m].set(f, 1 + f * (m === 0 ? q : q * 0.25));
    }
    if (timbre < 2 / 3) {
      const tone = timbre * 1.5;
      gains.fill(0);
      gains[0] = 1.5 + (1 - tone) ** 2 * 4.5;
      gains[1] = 2 * tone + 0.15;
    } else {
      const tone = timbre * 3 - 2;
      gains[0] = 1.5 - tone * 0.5;
      gains[1] = 2.15 - tone * 0.7;
      for (let m = 2; m < MODES.length; m++) gains[m] = tone ** (2 ** (m - 2));
    }
    const wires = clamp(f0 * 16, 0, 0.499);
    this.snares.set(wires, 1 + wires * 1.5);
    for (let i = 0; i < BLOCK; i++) {
      if (this.pulseLeft > 0) this.pulse = --this.pulseLeft > 0 ? this.height : this.height - 1;
      else this.pulse *= 1 - 1 / (0.0001 * rate);
      this.pulseLow += 0.75 * (this.pulse - this.pulseLow);
      let shell = 0;
      for (let m = 0; m < MODES.length; m++) {
        const push = m === 0 ? this.pulse - this.pulseLow + 0.006 * this.pulse : 0.026 * this.pulse;
        rings[m].next(push);
        shell += gains[m] * (rings[m].band + push * leak);
      }
      this.rattle *= rattleDecay;
      this.snares.next(Math.max(0, 2 * this.chance.next() - 1) * this.rattle * snappy * 2);
      out[i] = this.snares.band + softClip(shell) * (1 - snappy);
    }
    this.pulse = settled(this.pulse);
    this.pulseLow = settled(this.pulseLow);
    this.rattle = settled(this.rattle);
    this.snares.settle();
    for (const ring of rings) ring.settle();
  }
}

/** Two bent sines and filtered noise. */
export class ElectronicSnare implements IModel {
  private readonly shell = new OnePole();
  private readonly high = new OnePole();
  private readonly low = new StateFilter();
  private readonly chance = new Chance();
  private first = 0;
  private second = 0;
  private drum = 0;
  private snare = 0;
  private bend = 0;
  private hold = 0;

  constructor(private readonly rate: number) {}

  reset(seed: number): void {
    this.chance.seed(seed);
    for (const filter of [this.shell, this.high, this.low]) filter.reset();
    this.first = 0;
    this.second = 0;
    this.drum = 0;
    this.snare = 0;
    this.bend = 0;
    this.hold = 0;
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const { rate } = this;
    const f0 = frequencyOf(note, rate);
    const amount = timbre * timbre;
    const drumDecay = 1 - ratio(-morph * (1 + morph * (morph - 1)) * 72 - amount * 12 + harmonics * 7) / (0.015 * rate);
    const snareDecay = 1 - ratio(-morph * 60 - harmonics * 7) / (0.01 * rate);
    const bendDecay = 1 - 1 / (0.007 * rate);
    const snappy = clamp(harmonics * 1.1 - 0.05, 0, 1);
    const drumLevel = Math.sqrt(1 - snappy);
    const snareLevel = Math.sqrt(snappy);
    this.high.set(Math.min(10 * f0, 0.5));
    this.low.set(Math.min(35 * f0, 0.5), 0.5 + 2 * snappy);
    this.shell.set(3 * f0);
    if (isStruck) {
      this.snare = this.drum = 0.3 + 0.7 * accent;
      this.bend = 1;
      this.first = 0;
      this.second = 0;
      this.hold = Math.floor((0.04 + morph * 0.03) * rate);
    }
    // Low drums start their waves again a little early or late, which makes them rattle.
    const unrest = clamp((0.125 - f0) * 8, 0, 1) ** 2 * amount;
    const turn = (phase: number, early: number): number => (unrest > 0.1 ? (phase >= 1 + early ? 1 - phase : phase) : phase >= 1 ? phase - 1 : phase);
    for (let i = 0; i < BLOCK; i++) {
      if (this.drum > 0.03 || i % 2 === 1) this.drum *= drumDecay;
      if (this.hold > 0) this.hold--;
      else this.snare *= snareDecay;
      this.bend *= bendDecay;
      const early = ((this.first > 0.5 ? -1 : 1) + (this.second > 0.5 ? -1 : 1)) * unrest * 0.025;
      const f = f0 * (1 + amount * 4 * this.bend);
      this.first = turn(this.first + f, early);
      this.second = turn(this.second + f * 1.47, early);
      const drum = this.shell.low((bentSine(this.first) * 0.6 + bentSine(this.second) * 0.25 - 0.1) * this.drum * drumLevel);
      this.low.next(this.chance.next());
      out[i] = drum + (this.high.high(this.low.low) + 0.1) * (this.snare + this.bend) * snareLevel;
    }
  }
}

function bentSine(phase: number): number {
  const triangle = (phase < 0.5 ? phase : 1 - phase) * 4 - 1.3;
  return (2 * triangle) / (1 + Math.abs(triangle));
}

/** Six squares that are not in tune with each other. */
const SQUARES = [1, 1.304, 1.466, 1.787, 1.932, 2.536];
/** Hz of three squares and the saws that they switch. */
const PAIRS = [[200, 7530], [510, 8075], [730, 10500]] as const;

abstract class HiHat implements IModel {
  protected readonly colour = new StateFilter();
  private readonly high = new StateFilter();
  private readonly chance = new Chance();
  private level = 0;
  private clock = 0;
  private held = 0;

  constructor(protected readonly rate: number) {}

  reset(seed: number): void {
    this.chance.seed(seed);
    this.colour.reset();
    this.high.reset();
    this.level = 0;
    this.clock = 0;
    this.held = 0;
  }

  protected abstract metal(f0: number, out: Float32Array): void;
  protected abstract resonance(tone: number): number;
  protected abstract amplify(sample: number, level: number): number;
  /** How fast it dies once it is half as loud. */
  protected abstract tail(slow: number, fast: number): number;

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const { rate } = this;
    const f0 = frequencyOf(note, rate);
    const slow = 1 - ((0.003 * 48_000) / rate) * ratio(-morph * 84);
    const tail = this.tail(slow, 1 - ((0.0025 * 48_000) / rate) * ratio(-morph * 36));
    if (isStruck) this.level = (1.5 + 0.5 * (1 - morph)) * (0.3 + 0.7 * accent);
    this.metal(2 * f0, out);
    const cutoff = clamp((150 / rate) * ratio(timbre * 72), 0, 16_000 / rate);
    this.colour.set(cutoff, this.resonance(timbre));
    this.high.set(cutoff, 0.5);
    const noisy = harmonics * harmonics;
    const step = clamp(f0 * (16 + 16 * (1 - noisy)), 0, 0.5);
    for (let i = 0; i < BLOCK; i++) {
      this.colour.next(out[i]);
      this.clock += step;
      if (this.clock >= 1) {
        this.clock -= 1;
        this.held = this.chance.next() - 0.5;
      }
      const mix = this.colour.band + noisy * (this.held - this.colour.band);
      this.level *= this.level > 0.5 ? slow : tail;
      this.high.next(this.amplify(mix, this.level));
      out[i] = this.high.high;
    }
  }
}

export class AnalogHat extends HiHat {
  private readonly phases = new Float64Array(SQUARES.length);

  override reset(seed: number): void {
    super.reset(seed);
    this.phases.fill(0);
  }

  protected metal(f0: number, out: Float32Array): void {
    for (let i = 0; i < BLOCK; i++) {
      let high = 0;
      for (let s = 0; s < SQUARES.length; s++) {
        this.phases[s] = (this.phases[s] + Math.min(f0 * SQUARES[s], 0.499)) % 1;
        if (this.phases[s] >= 0.5) high++;
      }
      out[i] = 0.33 * high - 1;
    }
  }

  protected resonance(tone: number): number {
    return 3 + 3 * tone;
  }

  protected amplify(sample: number, level: number): number {
    const s = sample * (sample > 0 ? 4 : 0.1);
    return (s / (1 + Math.abs(s)) + 0.1) * level;
  }

  protected tail(slow: number): number {
    return slow;
  }
}

export class ElectronicHat extends HiHat {
  private readonly pairs = PAIRS.map(([square, saw]) => ({ square, saw, squares: new PlainOscillator('square'), saws: new PlainOscillator('saw') }));
  private readonly a = new Float32Array(BLOCK);
  private readonly b = new Float32Array(BLOCK);

  override reset(seed: number): void {
    super.reset(seed);
    for (const { squares, saws } of this.pairs) {
      squares.reset();
      saws.reset();
    }
  }

  protected metal(f0: number, out: Float32Array): void {
    const scale = f0 / (0.01 + f0) / this.rate;
    out.fill(0);
    for (const { square, saw, squares, saws } of this.pairs) {
      squares.render(square * scale, 0.5, this.a);
      saws.render(saw * scale, 0.5, this.b);
      for (let i = 0; i < BLOCK; i++) out[i] += this.a[i] * this.b[i];
    }
  }

  protected resonance(): number {
    return 1;
  }

  protected amplify(sample: number, level: number): number {
    return sample * level;
  }

  protected tail(_slow: number, fast: number): number {
    return fast;
  }
}
