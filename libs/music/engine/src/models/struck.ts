import { BLOCK, Chance, curve, Glide, read, StateFilter, warp } from './dsp';
import { clamp, ratio } from './maths';
import type { IModel, ModelInput } from './model';
import { frequencyOf } from './model';
import { STIFFNESS } from './tables';

// The models of something that is plucked or struck, after Plaits by Emilie Gillet (MIT; see NOTICE.md). They die away by themselves.

const LINE = 1024;
const STRETCH = 256;

/** A burst of noise in a loop that is as long as the note's period: a string, or with `harmonics` something stiffer or with a buzz. */
export class PluckedString implements IModel {
  private readonly line = new Float32Array(LINE);
  private readonly stretch = new Float32Array(STRETCH);
  private readonly burst = new Float32Array(BLOCK);
  private readonly pick = new StateFilter();
  private readonly damping = new StateFilter();
  private readonly delays = new Glide();
  private readonly chance = new Chance();
  private readonly blocking: number;
  private lineAt = 0;
  private stretchAt = 0;
  private burstLeft = 0;
  private blockIn = 0;
  private blockOut = 0;
  private wander = 0;
  private bridge = 0;
  private turn = 0;
  private newest = 0;
  private previous = 0;

  constructor(private readonly rate: number) {
    this.blocking = 1 - 20 / rate;
  }

  reset(seed: number): void {
    this.chance.seed(seed);
    for (const buffer of [this.line, this.stretch, this.burst]) buffer.fill(0);
    for (const part of [this.pick, this.damping, this.delays]) part.reset();
    this.lineAt = 0;
    this.stretchAt = 0;
    this.burstLeft = 0;
    this.blockIn = 0;
    this.blockOut = 0;
    this.wander = 0;
    this.bridge = 0;
    this.turn = 0;
    this.newest = 0;
    this.previous = 0;
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    const colour = timbre * timbre;
    const brightness = colour + 0.25 * accent * (1 - colour);
    const ringing = morph + 0.25 * accent * (1 - morph);
    if (isStruck) {
      // One period of noise.
      this.burstLeft = Math.floor(1 / f0);
      this.pick.set(Math.min(4 * f0 * ratio((brightness * (2 - brightness) - 0.5) * 72), 0.499), 0.5);
    }
    for (let i = 0; i < BLOCK; i++) {
      this.pick.next(this.burstLeft > 0 ? 2 * this.chance.next() - 1 : 0);
      if (this.burstLeft > 0) this.burstLeft--;
      this.burst[i] = this.pick.low;
    }
    const stiffness = harmonics < 0.24 ? (harmonics - 0.24) * 4.166 : harmonics > 0.26 ? (harmonics - 0.26) * 1.35135 : 0;
    this.swing(f0, stiffness, brightness, ringing, out);
  }

  private swing(f0: number, stiffness: number, brightness: number, ringing: number, out: Float32Array): void {
    const isStiff = stiffness > 0;
    const amount = Math.abs(stiffness);
    const delay = clamp(1 / f0, 4, LINE - 4);
    // A note too low for the line is played slower.
    let speed = delay * f0;
    if (speed >= 0.9999) {
      this.turn = 1;
      speed = 1;
    }
    let cutoff = Math.min(12 + ringing * ringing * 60 + brightness * 24, 84);
    let damping = Math.min(f0 * ratio(cutoff), 0.499);
    let bright = brightness;
    if (ringing >= 0.95) {
      const endless = 20 * (ringing - 0.95);
      bright += endless * (1 - bright);
      damping += endless * (0.4999 - damping);
      cutoff += endless * (128 - cutoff);
    }
    this.damping.set(damping, 0.5);
    // The filter delays too, by this much.
    this.delays.to(delay * (1 - Math.atan(ratio(-cutoff)) / Math.PI));

    const point = amount * (2 - amount) * 0.225;
    const correction = clamp((160 / this.rate) * delay, 1, 2.1);
    const noise = (amount > 0.75 ? 4 * (amount - 0.75) : 0) ** 2 * 0.1;
    const noiseFilter = 0.06 + 0.94 * bright * bright;
    const curving = amount * amount * 0.01;
    const gain = (-0.618 * amount) / (0.15 + amount);
    for (let i = 0; i < BLOCK; i++) {
      this.turn += speed;
      if (this.turn > 1) {
        this.turn -= 1;
        let at = this.delays.next();
        let s: number;
        if (isStiff) {
          this.wander += noiseFilter * (this.chance.next() - 0.5 - this.wander);
          at *= 1 + this.wander * noise;
          const through = at * point;
          const main = at - through * (0.408 - point * 0.308) * correction;
          s = through >= 4 && main >= 4 ? this.pass(this.between(main), Math.floor(through), gain) : this.curved(at);
        } else {
          s = this.curved(at * (1 - this.bridge * curving));
          const over = Math.abs(s) - 0.025;
          this.bridge = (Math.abs(over) + over) * (s > 0 ? 1 : -1.5);
        }
        s = clamp(s + this.burst[i], -20, 20);
        this.blockOut = this.blockOut * this.blocking + s - this.blockIn;
        this.blockIn = s;
        this.damping.next(this.blockOut);
        this.line[this.lineAt] = this.damping.low;
        this.lineAt = (this.lineAt - 1) & (LINE - 1);
        this.previous = this.newest;
        this.newest = this.damping.low;
      }
      out[i] = this.previous + (this.newest - this.previous) * this.turn;
    }
  }

  private at(delay: number): number {
    return this.line[(this.lineAt + delay) & (LINE - 1)];
  }

  private between(delay: number): number {
    const whole = Math.floor(delay);
    return this.at(whole) + (this.at(whole + 1) - this.at(whole)) * (delay - whole);
  }

  private curved(delay: number): number {
    const whole = Math.floor(delay);
    return curve(this.at(whole - 1), this.at(whole), this.at(whole + 1), this.at(whole + 2), delay - whole);
  }

  private pass(sample: number, delay: number, gain: number): number {
    const old = this.stretch[(this.stretchAt + delay) & (STRETCH - 1)];
    const kept = sample + gain * old;
    this.stretch[this.stretchAt] = kept;
    this.stretchAt = (this.stretchAt - 1) & (STRETCH - 1);
    return old - kept * gain;
  }
}

const MODES = 24;
/** A mode this soft is left out. */
const UNHEARD = 1e-8;
/** Struck near its end: how much of each mode that wakes. */
const STRENGTHS = Float64Array.from({ length: MODES }, (_, i) => 0.25 * (0.5 + 0.5 * Math.cos(2 * Math.PI * 0.015 * i)));

/** A knock on twenty-four tuned rings: a bar, a plate, a bell or a glass. */
export class Modal implements IModel {
  private readonly mallet = new StateFilter();
  private readonly input = new Float64Array(BLOCK);
  private readonly g = new Float64Array(MODES);
  private readonly rg = new Float64Array(MODES);
  private readonly h = new Float64Array(MODES);
  private readonly gains = new Float64Array(MODES);
  private readonly s1 = new Float64Array(MODES);
  private readonly s2 = new Float64Array(MODES);

  constructor(private readonly rate: number) {}

  reset(): void {
    this.mallet.reset();
    this.s1.fill(0);
    this.s2.fill(0);
  }

  render({ note, harmonics, timbre, morph, accent, isStruck }: ModelInput, out: Float32Array): void {
    const f0 = frequencyOf(note, this.rate);
    const brightness = timbre + 0.25 * accent * (1 - timbre);
    const ringing = morph + 0.25 * accent * (1 - morph);
    const cutoff = Math.min(2 * f0 * ratio((brightness * (2 - brightness) - 0.5) * 60), 0.499);
    const knock = isStruck ? ((0.12 + 0.08 * accent) * (1 - ringing * 0.5) * ratio(cutoff * cutoff * 24)) / cutoff : 0;
    this.tune(f0, harmonics, brightness, ringing);
    this.mallet.set(cutoff, 1.5);
    let loudest = 0;
    for (let i = 0; i < BLOCK; i++) {
      this.mallet.next(i === 0 ? knock : 0);
      this.input[i] = this.mallet.low;
      loudest = Math.max(loudest, Math.abs(this.mallet.low));
    }
    this.mallet.settle();
    out.fill(0);
    for (let m = 0; m < MODES; m++) {
      // The high ones are gone long before the low ones.
      if (loudest > UNHEARD || Math.abs(this.s1[m]) + Math.abs(this.s2[m]) > UNHEARD) this.ring(m, out);
    }
  }

  private ring(m: number, out: Float32Array): void {
    const g = this.g[m];
    const rg = this.rg[m];
    const h = this.h[m];
    const gain = this.gains[m];
    let s1 = this.s1[m];
    let s2 = this.s2[m];
    for (let i = 0; i < BLOCK; i++) {
      const high = (this.input[i] - rg * s1 - s2) * h;
      const band = g * high + s1;
      s1 = g * high + band;
      const low = g * band + s2;
      s2 = g * band + low;
      out[i] += gain * band;
    }
    this.s1[m] = s1;
    this.s2[m] = s2;
  }

  private tune(note: number, structure: number, brightness: number, ringing: number): void {
    let stiffness = read(STIFFNESS, structure * 64);
    const next = (by: number): number => by * (by < 0 ? 0.93 : 0.98);
    // The third partial stays where it is.
    const third = 1 + stiffness + next(stiffness);
    const f0 = note / third;
    const bright = brightness * (1 - structure * 0.3) * (1 - ringing * 0.3);
    const loss = bright * (2 - bright) * 0.85 + 0.15;
    let q = 500 * ratio(ringing * 79.7) ** 2;
    let stretch = 1;
    for (let m = 0; m < MODES; m++) {
      const f = Math.min(f0 * (m + 1) * stretch, 0.499);
      const g = warp(f);
      const r = 1 / (1 + f * q);
      this.g[m] = g;
      this.rg[m] = r + g;
      this.h[m] = 1 / (1 + r * g + g * g);
      this.gains[m] = STRENGTHS[m] * (1 - f * 2);
      stretch += stiffness;
      stiffness = next(stiffness);
      q *= loss;
    }
  }
}
