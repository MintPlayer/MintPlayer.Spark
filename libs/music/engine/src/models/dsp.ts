import { clamp, sine } from './maths';

// The parts that the models are built of, after stmlib and Plaits by Emilie Gillet (MIT; see NOTICE.md).
// A frequency is a part of the sample rate: 0.5 is the highest there is.

/** The models work in blocks of this many samples, as Plaits does; some of them take one step in chance per block. */
export const BLOCK = 12;

/** Nothing, once it is far below hearing: a processor is slow with the very smallest numbers, which is where a sound that dies away ends. */
export const settled = (x: number): number => (Math.abs(x) < 1e-15 ? 0 : x);

/** Goes in a straight line to where it has to be at the end of a block. After a reset it is there at once. */
export class Glide {
  private value = 0;
  private step = 0;
  private isFresh = true;

  reset(): void {
    this.isFresh = true;
  }

  to(target: number, count = BLOCK): void {
    if (this.isFresh) this.value = target;
    this.isFresh = false;
    this.step = (target - this.value) / count;
  }

  next(): number {
    return (this.value += this.step);
  }

  /** The value a part of a sample further. */
  after(part: number): number {
    return this.value + this.step * part;
  }
}

/** The same chance every time that a note begins, so that two exports of a song are equal. */
export class Chance {
  private state = 1;

  seed(seed: number): void {
    this.state = seed >>> 0;
  }

  /** 0 to 1. */
  next(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 0x1_0000_0000;
  }
}

/** What a jump or a bend between two samples adds to the sample before and after it, so that it does not alias. */
export const blepBefore = (t: number): number => 0.5 * t * t;
export const blepAfter = (t: number): number => -0.5 * (1 - t) * (1 - t);
export const bendAfter = (t: number): number => {
  const half = 0.5 * t;
  const square = half * half;
  return 0.1875 - half + 1.5 * square - square * square;
};
export const bendBefore = (t: number): number => bendAfter(1 - t);

/** Nearly a tangent. It stays low near 0.5, which is part of how the strings and the bars of Plaits die away. */
export const warp = (f: number): number => f * (Math.PI + f * f * (0.326 * Math.PI ** 3 + 0.1823 * Math.PI ** 5 * f * f));

export class OnePole {
  private g = 0;
  private state = 0;

  reset(): void {
    this.state = 0;
  }

  set(frequency: number): void {
    this.g = warp(frequency);
  }

  low(input: number): number {
    const low = (this.g * input + this.state) / (1 + this.g);
    this.state = this.g * (input - low) + low;
    return low;
  }

  high(input: number): number {
    return input - this.low(input);
  }
}

/** A state variable filter; after `next` all its outputs can be read. */
export class StateFilter {
  low = 0;
  band = 0;
  high = 0;
  private g = 0;
  private r = 1;
  private h = 1;
  private s1 = 0;
  private s2 = 0;

  reset(): void {
    this.s1 = 0;
    this.s2 = 0;
  }

  /** Once per block for a filter that rings out. */
  settle(): void {
    this.s1 = settled(this.s1);
    this.s2 = settled(this.s2);
  }

  set(frequency: number, resonance: number): void {
    this.g = warp(frequency);
    this.r = 1 / resonance;
    this.h = 1 / (1 + this.r * this.g + this.g * this.g);
  }

  next(input: number): void {
    const { g, r, h, s1, s2 } = this;
    this.high = (input - r * s1 - g * s1 - s2) * h;
    this.band = g * this.high + s1;
    this.s1 = g * this.high + this.band;
    this.low = g * this.band + s2;
    this.s2 = g * this.band + this.low;
  }
}

/** Holds a sound that has no level of its own at one. */
export class Leveller {
  private peak = 0.5;

  reset(): void {
    this.peak = 0.5;
  }

  process(gain: number, samples: Float32Array): void {
    for (let i = 0; i < BLOCK; i++) {
      const sample = samples[i] * gain;
      const error = Math.abs(sample) - this.peak;
      this.peak += (error > 0 ? 0.05 : 0.00002) * error;
      samples[i] = (this.peak <= 1 ? sample : sample / this.peak) * 0.8;
    }
  }
}

/** A gate that also closes a filter as it gets softer, as a light and a photocell do. With `open` at 1 it is only a volume. */
export class LowPassGate {
  private readonly filter = new StateFilter();
  private readonly gain = new Glide();

  constructor(private readonly rate: number) {}

  reset(): void {
    this.filter.reset();
    this.gain.reset();
    // A note begins from silence.
    this.gain.to(0);
  }

  process(level: number, open: number, samples: Float32Array): void {
    const square = level * level;
    this.gain.to(level);
    this.filter.set(((0.003 + 0.3 * square * square + open * 0.04) * 48_000) / this.rate, 0.4);
    const tail = (1 - level) * (1 - level);
    const bleed = (tail + (1 - tail) * open) * open * open;
    for (let i = 0; i < BLOCK; i++) {
      const sample = samples[i] * this.gain.next();
      this.filter.next(sample);
      samples[i] = this.filter.low + (sample - this.filter.low) * bleed;
    }
  }
}

/** Reads between the points of a table, of which `at` counts. */
export function read(table: Float64Array, at: number): number {
  const place = clamp(at, 0, table.length - 1);
  const i = Math.min(Math.floor(place), table.length - 2);
  return table[i] + (table[i + 1] - table[i]) * (place - i);
}

/** The same with a curve through four points. */
export function readCurve(table: Float64Array, at: number): number {
  const i = clamp(Math.floor(at), 1, table.length - 3);
  return curve(table[i - 1], table[i], table[i + 1], table[i + 2], at - i);
}

export function curve(before: number, from: number, to: number, after: number, f: number): number {
  const c = (to - before) * 0.5;
  const v = from - to;
  const w = c + v;
  const a = w + v + (after - from) * 0.5;
  return ((a * f - (w + a)) * f + c) * f + from;
}

/** Four times as many samples are made; this takes them back to one, without what would fold back. */
export class Quarter {
  private head = 0;
  private tail = 0;

  reset(): void {
    this.head = 0;
    this.tail = 0;
  }

  add(i: number, sample: number): void {
    this.head += sample * QUARTER[3 - i];
    this.tail += sample * QUARTER[i];
  }

  read(): number {
    const value = this.head;
    this.head = this.tail;
    this.tail = 0;
    return value;
  }
}
const QUARTER = [0.02442415, 0.09297315, 0.16712938, 0.21547332];

/** A sine that is played, not looked up. */
export class Sine {
  private phase = 0;

  reset(): void {
    this.phase = 0;
  }

  next(frequency: number): number {
    this.phase += Math.min(frequency, 0.5);
    if (this.phase >= 1) this.phase -= 1;
    return sine(this.phase);
  }
}
