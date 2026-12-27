import { BLOCK, Glide, OnePole, Quarter, read, readCurve, StateFilter } from './dsp';
import { clamp, ratio, sine, softClip } from './maths';
import type { IModel, ModelInput } from './model';
import { frequencyOf } from './model';
import { Grainlet, HarmonicOscillator, PlainOscillator, ShapedOscillator } from './oscillators';
import { BENDS, FM_INTERVALS, FOLD } from './tables';

// The models that hold a tone, after the engines of Plaits by Emilie Gillet (MIT; see NOTICE.md).

/** Two oscillators, each from triangle over saw to a narrow pulse, up to two octaves from each other. */
export class Analog implements IModel {
  private readonly first = new ShapedOscillator();
  private readonly second = new ShapedOscillator();
  private readonly buffer = new Float32Array(BLOCK);

  constructor(private readonly rate: number) {}

  reset(): void {
    this.first.reset();
    this.second.reset(0.25);
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    this.first.render(frequencyOf(note, this.rate), width(timbre), clamp(timbre * 1.5, 0, 1), this.buffer);
    this.second.render(frequencyOf(note + detuning(harmonics), this.rate), width(morph), clamp(morph * 1.5, 0, 1), out);
    for (let i = 0; i < BLOCK; i++) out[i] = (out[i] + this.buffer[i]) * 0.5;
  }
}

const width = (place: number): number => clamp(0.5 + (place - 0.66) * 1.4, 0.5, 0.99);
const INTERVALS = [0, 7.01, 12.01, 19.01, 24.01];
const ease = (x: number): number => x * x * (3 - 2 * x);

/** Stays on unison, a fifth, an octave and so on for a while, and passes quickly from one to the next. */
function detuning(place: number): number {
  const from = clamp(2.05 * place - 1.025, -1, 1);
  const at = Math.abs(from) * 3.9999;
  const i = Math.floor(at);
  return Math.sign(from) * (INTERVALS[i] + (INTERVALS[i + 1] - INTERVALS[i]) * ease(ease(at - i)));
}

/** One oscillator with another an octave lower, through a filter that is driven. */
export class Filtered implements IModel {
  private readonly main = new ShapedOscillator();
  private readonly sub = new ShapedOscillator();
  private readonly filters = [new StateFilter(), new StateFilter()];
  private readonly glides = { sub: new Glide(), cutoff: new Glide(), second: new Glide(), q: new Glide(), gain: new Glide() };
  private readonly buffer = new Float32Array(BLOCK);

  constructor(private readonly rate: number) {}

  reset(): void {
    this.main.reset();
    this.sub.reset();
    for (const part of [...this.filters, ...Object.values(this.glides)]) part.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    this.main.render(f0, clamp(morph > 0.75 ? 2.5 - morph * 2 : (morph - 0.5) * 2 + 0.5, 0.5, 0.98), clamp((morph - 0.25) * 2 + 0.5, 0.5, 1), out);
    this.sub.render(f0 * 0.501, 0.5, 1, this.buffer);
    const resonance = (2.667 * Math.max(Math.abs(harmonics - 0.5) - 0.125, 0)) ** 2;
    const { sub, cutoff, second, q, gain } = this.glides;
    sub.to(Math.max(Math.abs(morph - 0.5) - 0.3, 0) * 5);
    cutoff.to(f0 * ratio((timbre - 0.2) * 120));
    second.to(clamp(1 - (harmonics - 0.4) * 4, 0, 1));
    q.to(resonance * resonance * 48);
    gain.to(clamp(harmonics + 0.15, 0.7 - resonance * 0.3, 1));
    const [steep, soft] = this.filters;
    for (let i = 0; i < BLOCK; i++) {
      const at = Math.min(cutoff.next(), 0.25);
      const ring = q.next();
      const drive = gain.next();
      steep.set(at, 0.5 + ring);
      soft.set(at, 0.5 + 0.025 * ring);
      steep.next(softClip((out[i] + this.buffer[i] * sub.next()) * drive));
      const low = softClip(steep.low * drive);
      soft.next(low);
      out[i] = low + second.next() * (softClip(soft.low) - low);
    }
  }
}

/** A sine whose phase is pushed by a second wave that starts again with it. */
export class PhaseDistortion implements IModel {
  private readonly shaper = new ShapedOscillator();
  private readonly phases = new Float32Array(BLOCK * 2);

  constructor(private readonly rate: number) {}

  reset(): void {
    this.shaper.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    // Two samples for each one that is heard.
    const f0 = 0.5 * frequencyOf(note, this.rate);
    const other = Math.min(0.25, f0 * ratio(read(FM_INTERVALS, harmonics * 128)));
    this.shaper.renderPhase(f0, other, 0.5 + morph * 0.49, 8 * timbre * timbre * (1 - other * 3.8), this.phases, BLOCK * 2);
    for (let i = 0; i < BLOCK; i++) out[i] = 0.5 * (sine(this.phases[2 * i] + 0.25) + sine(this.phases[2 * i + 1] + 0.25));
  }
}

/** A slope that is bent into another wave and then folded back on itself. */
export class Folded implements IModel {
  private readonly slope = new PlainOscillator('slope');
  private readonly shapes = new Glide();
  private readonly folds = new Glide();

  constructor(private readonly rate: number) {}

  reset(): void {
    this.slope.reset();
    this.shapes.reset();
    this.folds.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    this.slope.render(f0, morph * 0.45 + 0.5, out);
    const steepness = 3 + Math.abs(morph - 0.5) * 5;
    const bending = tame(f0, steepness, 16);
    const folding = tame(f0, steepness * (3 + Math.abs(harmonics - 0.5) * 2 * bending * 5), 12);
    this.shapes.to(0.5 + (harmonics - 0.5) * bending);
    this.folds.to(0.03 + 0.46 * timbre * folding);
    for (let i = 0; i < BLOCK; i++) {
      const shape = clamp(this.shapes.next(), 0, 1) * 3.9999;
      const table = Math.floor(shape);
      const place = 127 * out[i] + 128;
      const bent = read(BENDS[table], place);
      const mix = bent + (read(BENDS[table + 1], place) - bent) * (shape - table);
      out[i] = readCurve(FOLD, (mix * this.folds.next() + 0.5) * 512 + 1);
    }
  }
}

/** Less of what makes harmonics that would be above half the sample rate. */
function tame(f0: number, harmonics: number, order: number): number {
  const most = 0.5 / order;
  return clamp(1 - (f0 * harmonics - most) / (0.5 - most), 0, 1) ** 3;
}

/** Two sines, one pushing the phase of the other, and back. */
export class TwoOperators implements IModel {
  private carrier = 0;
  private modulator = 0;
  private last = 0;
  private readonly quarter = new Quarter();
  private readonly glides = { carrier: new Glide(), modulator: new Glide(), amount: new Glide(), feedback: new Glide() };

  constructor(private readonly rate: number) {}

  reset(): void {
    this.carrier = 0;
    this.modulator = 0;
    this.last = 0;
    this.quarter.reset();
    for (const glide of Object.values(this.glides)) glide.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    // Two octaves lower, because four samples are made for each one.
    const low = note - 24;
    const other = low + read(FM_INTERVALS, harmonics * 128);
    const { carrier, modulator, amount, feedback } = this.glides;
    carrier.to(frequencyOf(low, this.rate));
    modulator.to(Math.min(frequencyOf(other, this.rate), 0.5));
    amount.to(2 * timbre * timbre * clamp(1 - (other - 72) * 0.025, 0, 1) ** 2);
    feedback.to(2 * morph - 1);
    for (let i = 0; i < BLOCK; i++) {
      const push = amount.next();
      const back = feedback.next();
      const inPitch = back < 0 ? 0.5 * back * back : 0;
      const inPhase = back > 0 ? 0.25 * back * back : 0;
      const step = carrier.next();
      const otherStep = modulator.next();
      for (let j = 0; j < 4; j++) {
        this.modulator = (this.modulator + otherStep * (1 + this.last * inPitch)) % 1;
        this.carrier = (this.carrier + step) % 1;
        const sample = sine(this.carrier + push * sine(this.modulator + inPhase * this.last));
        this.last += 0.05 * (sample - this.last);
        this.quarter.add(j, sample);
      }
      out[i] = this.quarter.read();
    }
  }
}

/** Two rings inside each period of the note, as the vowels of a voice. */
export class Formant implements IModel {
  private readonly grains = [new Grainlet(), new Grainlet()];
  private readonly blocker = new OnePole();
  private readonly buffer = new Float32Array(BLOCK);

  constructor(private readonly rate: number) {}

  reset(): void {
    for (const part of [...this.grains, this.blocker]) part.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    const f1 = frequencyOf(24 + 84 * timbre, this.rate);
    const bleed = harmonics < 0.5 ? 1 - 2 * harmonics : 0;
    const through = bleed * (2 - bleed);
    const shape = 0.33 + (morph - 0.33) * Math.max(1 - f0 * 24, 0);
    this.grains[0].render(f0, f1, shape, through, out);
    this.grains[1].render(f0, f1 * ratio(-24 + 48 * harmonics), shape, through, this.buffer);
    this.blocker.set(0.3 * f0);
    for (let i = 0; i < BLOCK; i++) out[i] = this.blocker.high(out[i] + this.buffer[i]);
  }
}

const HARMONICS = 24;

/** Twenty-four harmonics, of which a hill or a row of hills is heard. */
export class Additive implements IModel {
  private readonly oscillator = new HarmonicOscillator(HARMONICS);
  private readonly strengths = new Float64Array(HARMONICS);
  private isFresh = true;

  constructor(private readonly rate: number) {}

  reset(): void {
    this.oscillator.reset();
    this.strengths.fill(0);
    this.isFresh = true;
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const slope = 0.01 + 1.99 * ((1 - 0.6 * harmonics) * morph) ** 3;
    const bumps = 16 * harmonics * harmonics;
    const margin = (1 / slope - 1) / (1 + bumps);
    const centre = timbre * (HARMONICS - 1 + margin) - 0.5 * margin;
    let sum = 0.001;
    for (let i = 0; i < HARMONICS; i++) {
      const order = Math.abs(i - centre) * slope;
      const hill = 2 * Math.max(0, 1 - order);
      const gain = (hill * hill * (1 + sine(0.25 + order * bumps))) ** 4;
      // Slowly to where it goes, but a note begins with its own sound.
      this.strengths[i] += (this.isFresh ? 1 : 0.001) * (gain - this.strengths[i]);
      sum += this.strengths[i];
    }
    this.isFresh = false;
    for (let i = 0; i < HARMONICS; i++) this.strengths[i] /= sum;
    this.oscillator.render(frequencyOf(note, this.rate), this.strengths, out);
  }
}

const squash = (x: number, by: number): number => (x * by) / (1 + Math.abs(x * by));

/** Landscapes: the height at a place between -1 and 1. */
const TERRAINS: readonly ((x: number, y: number) => number)[] = [
  (x, y) => (squash(sine(x * 1.273), 2) - sine(y * (x + 1.571) * 0.637)) * 0.57,
  (x, y) => sine((sine((x + y) * 0.637) / (0.2 + (x * y) ** 2)) * 0.159),
  (x, y) => sine((sine(2.387 * x * y) / (0.35 + (x * y) ** 2)) * 0.159),
  (x, y) => sine(((x * y) / (2 + Math.abs(5 * (x - 0.25) * (y + 0.25)))) * 6.366),
  (x, y) => sine(0.159 / (0.17 + Math.abs(y - 0.25)) + 0.477 / (0.35 + Math.abs((x + 0.5) * (y + 1.5)))),
];

/** Walks in a circle over a landscape, and plays how high it is. */
export class Terrain implements IModel {
  private phase = 0;
  private readonly glides = { step: new Glide(), radius: new Glide(), offset: new Glide(), terrain: new Glide() };

  constructor(private readonly rate: number) {}

  reset(): void {
    this.phase = 0;
    for (const glide of Object.values(this.glides)) glide.reset();
  }

  render({ note, harmonics, timbre, morph }: ModelInput, out: Float32Array): void {
    const { step, radius, offset, terrain } = this.glides;
    const f0 = Math.min(frequencyOf(note, this.rate) * 0.5, 0.25);
    const room = Math.max(1 - 16 * f0, 0);
    step.to(f0);
    radius.to((0.1 + 0.9 * timbre * room * (2 - room)) * (1 - f0 * 4));
    offset.to(1.9 * morph - 1);
    terrain.to(Math.min(harmonics * 1.05, 1) * (TERRAINS.length - 1.0001));
    for (let i = 0; i < BLOCK; i++) {
      const x0 = offset.next();
      const place = clamp(terrain.next(), 0, TERRAINS.length - 1.0001);
      const f = step.next();
      const r = radius.next();
      const which = Math.floor(place);
      const part = place - which;
      let sum = 0;
      for (let j = 0; j < 2; j++) {
        this.phase = (this.phase + f) % 1;
        const x = r * sine(this.phase + 0.25) * (1 - Math.abs(x0)) + x0;
        const y = -r * sine(this.phase);
        const height = TERRAINS[which](x, y);
        sum += height + (TERRAINS[which + 1](x, y) - height) * part;
      }
      out[i] = sum * 0.5;
    }
  }
}
