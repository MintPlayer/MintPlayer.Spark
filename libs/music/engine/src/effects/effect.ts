import type { StereoOutput } from '../instrument';

// The effects of our own worklet (PRD D73). Some are ports of code with a permissive licence: `NOTICE.md` says which, and the built worklet
// carries their notices. None uses chance, so that a file sounds as what was heard.

/** Changes a stereo sound where it is: `count` samples from `offset`. */
export interface IInsert<T> {
  set(settings: T): void;
  process(sound: StereoOutput, offset: number, count: number): void;
}

/** An effect with a node of its own: what comes in, and only the effect of it out. */
export interface IStereoEffect<T> {
  set(settings: T): void;
  process(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array): void;
}

/** What is too quiet to be heard becomes nothing at all: numbers next to zero make a processor slow. */
export const audible = (sample: number): number => (sample < 1e-15 && sample > -1e-15 ? 0 : sample);

export const TWO_PI = 2 * Math.PI;

/** A filter with two poles, in the forms of Robert Bristow-Johnson's cookbook. */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private s1 = 0;
  private s2 = 0;

  next(input: number): number {
    const output = this.b0 * input + this.s1;
    this.s1 = audible(this.b1 * input - this.a1 * output + this.s2);
    this.s2 = audible(this.b2 * input - this.a2 * output);
    return output;
  }

  private set(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): void {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  /** `frequency` is a share of the sample rate, here and below. */
  lowPass(frequency: number, q: number): void {
    const [cos, alpha] = angle(frequency, q);
    this.set((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }

  highPass(frequency: number, q: number): void {
    const [cos, alpha] = angle(frequency, q);
    this.set((1 + cos) / 2, -1 - cos, (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }

  /** Lets everything through at `frequency`, and less away from it. */
  bandPass(frequency: number, q: number): void {
    const [cos, alpha] = angle(frequency, q);
    this.set(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
  }

  /** `gain` is a factor, for what is below `frequency`. */
  lowShelf(frequency: number, gain: number, q: number): void {
    const [cos, alpha] = angle(frequency, q);
    const a = Math.sqrt(gain);
    const s = 2 * Math.sqrt(a) * alpha;
    this.set(a * (a + 1 - (a - 1) * cos + s), 2 * a * (a - 1 - (a + 1) * cos), a * (a + 1 - (a - 1) * cos - s), a + 1 + (a - 1) * cos + s, -2 * (a - 1 + (a + 1) * cos), a + 1 + (a - 1) * cos - s);
  }

  highShelf(frequency: number, gain: number, q: number): void {
    const [cos, alpha] = angle(frequency, q);
    const a = Math.sqrt(gain);
    const s = 2 * Math.sqrt(a) * alpha;
    this.set(a * (a + 1 + (a - 1) * cos + s), -2 * a * (a - 1 + (a + 1) * cos), a * (a + 1 + (a - 1) * cos - s), a + 1 - (a - 1) * cos + s, 2 * (a - 1 - (a + 1) * cos), a + 1 - (a - 1) * cos - s);
  }
}

function angle(frequency: number, q: number): readonly [cos: number, alpha: number] {
  const w = TWO_PI * Math.min(0.49, frequency);
  return [Math.cos(w), Math.sin(w) / (2 * q)];
}
