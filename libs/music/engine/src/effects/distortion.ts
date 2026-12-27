import type { Distortion } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import type { IInsert } from './effect';
import { audible } from './effect';

// After Density of Airwindows (MIT, Chris Johnson): the sound goes through the first quarter of a sine, again and again, until it is nearly square. Here the
// number of times grows evenly with the knob, where the original has jumps.

/** How often it goes through at most. */
const MOST = 16;

export class DistortionUnit implements IInsert<Distortion> {
  /** How often as a whole, and how much of one time more. */
  private times = 0;
  private rest = 0;
  private level = 1;
  private mix = 1;
  private cut = 0;
  /** What is below the low cut, for the even samples and for the odd ones. */
  private readonly low = [new Float64Array(2), new Float64Array(2)];
  private turn = 0;

  constructor(private readonly sampleRate: number) {}

  set({ drive, lowCut, level, mix }: Distortion): void {
    const all = drive * drive * MOST;
    this.times = Math.floor(all);
    this.rest = all - this.times;
    this.level = Math.pow(10, level / 20);
    this.mix = mix;
    this.cut = (lowCut * lowCut * lowCut * 44_100) / this.sampleRate;
  }

  process(sound: StereoOutput, offset: number, count: number): void {
    const { mix, level, cut } = this;
    const start = this.turn;
    for (let channel = 0; channel < 2; channel++) {
      const samples = sound[channel];
      const low = this.low[channel];
      let turn = start;
      for (let i = offset; i < offset + count; i++) {
        const dry = samples[i];
        low[turn] = audible(low[turn] * (1 - cut) + dry * cut);
        const wet = this.shape(dry - low[turn]) * level;
        turn ^= 1;
        samples[i] = dry * (1 - mix) + wet * mix;
      }
      this.turn = turn;
    }
  }

  private shape(sample: number): number {
    if (sample === 0) return 0;
    let x = sample;
    for (let i = 0; i < this.times; i++) x = bent(x);
    return x + (bent(x) - x) * this.rest;
  }
}

const QUARTER = Math.PI / 2;
const bent = (x: number): number => (x >= 1 ? 1 : x <= -1 ? -1 : Math.sin(x * QUARTER));
