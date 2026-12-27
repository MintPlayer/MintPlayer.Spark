import type { Chorus } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import type { IInsert } from './effect';
import { audible, TWO_PI } from './effect';

// After Chorus of Airwindows (MIT, Chris Johnson): a second player, a little late, whose lateness goes up and down. Here the right side goes a quarter of a
// turn behind the left one, which makes it wide, and the speed is the same at every sample rate.

/** The most that it is late, in seconds: twice this at the top of its turn. */
const LONGEST = 0.02;

/** One side: the last sounds twice behind each other, so that no read has to look for the end. */
class Side {
  readonly line: Float32Array;
  /** What the reading between two samples loses of the high tones, for the even samples and for the odd ones. */
  private before = 0;
  private even = 0;
  private odd = 0;

  constructor(private readonly length: number) {
    this.line = new Float32Array(length * 2 + 4);
  }

  write(at: number, sample: number): void {
    this.line[at] = sample;
    this.line[at + this.length] = sample;
  }

  /** Adds the high tones that `read` will lose. */
  brighten(sample: number, share: number, isEven: boolean): number {
    let more = this.before - sample;
    if (isEven) {
      this.even += more;
      this.odd -= more;
      more = this.even;
    } else {
      this.odd += more;
      this.even -= more;
      more = this.odd;
    }
    this.odd = audible((this.odd - (this.odd - this.even) / 256) / 1.0001);
    this.even = audible((this.even - (this.even - this.odd) / 256) / 1.0001);
    this.before = sample;
    return sample + more * share;
  }

  read(at: number, late: number): number {
    const whole = Math.floor(late);
    const part = late - whole;
    const from = at + whole;
    const [a, b, c] = [this.line[from], this.line[from + 1], this.line[from + 2]];
    return (a * (1 - part) + b + c * part - (a - b - (b - c)) / 50) * 0.5;
  }
}

export class ChorusUnit implements IInsert<Chorus> {
  private readonly length: number;
  private readonly sides: readonly [Side, Side];
  private at = 0;
  private turn = 0;
  private step = 0;
  private range = 0;
  private mix = 0;
  private isEven = false;

  constructor(private readonly sampleRate: number) {
    this.length = Math.ceil(2 * LONGEST * sampleRate) + 4;
    this.sides = [new Side(this.length), new Side(this.length)];
    this.at = this.length;
  }

  set({ rate, depth, mix }: Chorus): void {
    this.step = (TWO_PI * rate) / this.sampleRate;
    this.range = depth * depth * LONGEST * this.sampleRate;
    this.mix = mix;
  }

  process(sound: StereoOutput, offset: number, count: number): void {
    const { mix, range } = this;
    const [left, right] = this.sides;
    for (let i = offset; i < offset + count; i++) {
      const [l, r] = [sound[0][i], sound[1][i]];
      if (--this.at < 0) this.at = this.length - 1;
      left.write(this.at, left.brighten(l, mix, this.isEven));
      right.write(this.at, right.brighten(r, mix, this.isEven));
      this.isEven = !this.isEven;
      sound[0][i] = l * (1 - mix) + left.read(this.at, range + range * Math.sin(this.turn)) * mix;
      sound[1][i] = r * (1 - mix) + right.read(this.at, range + range * Math.cos(this.turn)) * mix;
      this.turn += this.step;
      if (this.turn > TWO_PI) this.turn -= TWO_PI;
    }
  }
}
