import type { IStereoEffect } from './effect';

// After the limiter of Signalsmith's basics (MIT, Signalsmith Audio): it sees a peak 20 ms before it is heard, and has turned the sound down smoothly by then.
// So nothing goes over its limit, and what stays below that passes unchanged.

const LIMIT = Math.pow(10, -1 / 20);
const LOOK_AHEAD = 0.02;
/** Until it has let go for two thirds, in seconds. */
const RELEASE = 0.08;
/** How much a side follows the other one, so that the sound does not jump to it. */
const LINK = 0.5;

/** What it delays everything by, in samples. */
export const limiterSamples = (sampleRate: number): number => Math.ceil(LOOK_AHEAD * sampleRate);

/** The gain of one side: the lowest one that is needed soon, let go slowly, and smoothed. */
class Envelope {
  /** The gains that can still be the lowest one, each higher than the one before, and when they came. */
  private readonly lowest: Float64Array;
  private readonly times: Float64Array;
  private first = 0;
  private held = 0;
  private readonly smooth: Float64Array;
  private sum: number;
  private at = 0;
  private time = 0;
  private released = 1;

  constructor(
    private readonly length: number,
    private readonly slew: number,
  ) {
    this.lowest = new Float64Array(length + 1);
    this.times = new Float64Array(length + 1);
    this.smooth = new Float64Array(length).fill(1);
    this.sum = length;
  }

  next(gain: number): number {
    const size = this.length + 1;
    while (this.held > 0 && this.lowest[(this.first + this.held - 1) % size] >= gain) this.held--;
    const place = (this.first + this.held) % size;
    this.lowest[place] = gain;
    this.times[place] = this.time;
    this.held++;
    if (this.times[this.first] <= this.time - this.length) {
      this.first = (this.first + 1) % size;
      this.held--;
    }
    this.time++;

    const low = this.lowest[this.first];
    this.released = Math.min(low, this.released + (low - this.released) * this.slew);
    this.sum += this.released - this.smooth[this.at];
    this.smooth[this.at] = this.released;
    if (++this.at === this.length) {
      this.at = 0;
      // Counted again now and then, so that rounding does not add up.
      this.sum = this.smooth.reduce((all, v) => all + v, 0);
    }
    return this.sum / this.length;
  }
}

export class Limiter implements IStereoEffect<undefined> {
  private readonly late: number;
  private readonly lines: readonly [Float32Array, Float32Array];
  private readonly envelopes: readonly [Envelope, Envelope];
  private at = 0;

  constructor(sampleRate: number) {
    this.late = limiterSamples(sampleRate);
    this.lines = [new Float32Array(this.late), new Float32Array(this.late)];
    const slew = Math.LN2 / (RELEASE * sampleRate + Math.LN2);
    this.envelopes = [new Envelope(this.late + 1, slew), new Envelope(this.late + 1, slew)];
  }

  set(): void {}

  process(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array): void {
    const [lineLeft, lineRight] = this.lines;
    const [left, right] = this.envelopes;
    for (let i = 0; i < outLeft.length; i++) {
      const [l, r] = [inLeft[i], inRight[i]];
      const gainLeft = LIMIT / Math.max(LIMIT, Math.abs(l));
      const gainRight = LIMIT / Math.max(LIMIT, Math.abs(r));
      const least = Math.min(gainLeft, gainRight);
      outLeft[i] = lineLeft[this.at] * left.next(gainLeft + (least - gainLeft) * LINK);
      outRight[i] = lineRight[this.at] * right.next(gainRight + (least - gainRight) * LINK);
      lineLeft[this.at] = l;
      lineRight[this.at] = r;
      if (++this.at === this.late) this.at = 0;
    }
  }
}
