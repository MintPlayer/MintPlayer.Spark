import type { Phaser } from '@mintplayer/music-model';
import type { StereoOutput } from '../instrument';
import type { IInsert } from './effect';
import { audible, TWO_PI } from './effect';

// After Stone Phaser (CC0 or Boost licence, Jean Pierre Cimalando), with its colour on: four all-pass filters that move together, with what comes out of them
// going in again. The right side goes a quarter of a turn behind the left one.

const LOWEST = 80;
const HIGHEST = 2200;
/** Below these it takes nothing in, and nothing back. */
const INPUT_CUT = 33;
const FEEDBACK_CUT = 500;
/** The filters are set again after so many samples, and go there in a straight line. */
const CONTROL = 16;

/** How round the turn is: between a triangle and a sine. */
const ROUND = 0.975;
const turned = (place: number): number => 1 - Math.sin(2 * Math.min(place, 1 - place) * Math.asin(ROUND)) / ROUND;

class HighPass {
  private readonly pole: number;
  private input = 0;
  private output = 0;

  constructor(hertz: number, sampleRate: number) {
    this.pole = Math.exp((-TWO_PI * hertz) / sampleRate);
  }

  next(input: number): number {
    this.output = audible(0.5 * (1 + this.pole) * (input - this.input) + this.pole * this.output);
    this.input = input;
    return this.output;
  }
}

class Side {
  private readonly into: HighPass;
  private readonly back: HighPass;
  private readonly inputs = new Float64Array(4);
  private readonly outputs = new Float64Array(4);
  private last = 0;
  private a = 0;
  private step = 0;

  constructor(private readonly sampleRate: number) {
    this.into = new HighPass(INPUT_CUT, sampleRate);
    this.back = new HighPass(FEEDBACK_CUT, sampleRate);
  }

  /** Where its filters are at the end of the next `CONTROL` samples. */
  move(place: number, isFirst: boolean): void {
    const hertz = LOWEST * Math.pow(HIGHEST / LOWEST, turned(place));
    const to = -1 + (TWO_PI * hertz) / this.sampleRate;
    if (isFirst) this.a = to;
    this.step = (to - this.a) / CONTROL;
  }

  next(input: number, feedback: number): number {
    this.a += this.step;
    let sound = this.into.next(input) + this.back.next(this.last) * feedback;
    for (let i = 0; i < 4; i++) {
      const output = audible(this.a * (sound - this.outputs[i]) + this.inputs[i]);
      this.inputs[i] = sound;
      this.outputs[i] = output;
      sound = output;
    }
    this.last = sound;
    return sound;
  }
}

export class PhaserUnit implements IInsert<Phaser> {
  private readonly sides: readonly [Side, Side];
  private place = 0;
  private step = 0;
  private left = 0;
  private isFirst = true;
  private feedback = 0;
  private dry = 1;
  private wet = 0;

  constructor(private readonly sampleRate: number) {
    this.sides = [new Side(sampleRate), new Side(sampleRate)];
  }

  set({ rate, feedback, mix }: Phaser): void {
    this.step = (rate * CONTROL) / this.sampleRate;
    this.feedback = feedback;
    this.dry = Math.cos((mix * Math.PI) / 2);
    this.wet = Math.sin((mix * Math.PI) / 2);
  }

  process(sound: StereoOutput, offset: number, count: number): void {
    const { dry, wet, feedback } = this;
    for (let i = offset; i < offset + count; i++) {
      if (this.left === 0) this.move();
      this.left--;
      for (let channel = 0; channel < 2; channel++) {
        const input = sound[channel][i];
        sound[channel][i] = input * dry + this.sides[channel].next(input, feedback) * wet;
      }
    }
  }

  private move(): void {
    this.place = (this.place + this.step) % 1;
    this.sides[0].move(this.place, this.isFirst);
    this.sides[1].move((this.place + 0.25) % 1, this.isFirst);
    this.isFirst = false;
    this.left = CONTROL;
  }
}
