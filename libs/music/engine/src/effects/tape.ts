import type { IStereoEffect } from './effect';
import { audible, Biquad, TWO_PI } from './effect';

// The tape delay, after TapeDelay2 of Airwindows (MIT, Chris Johnson): a loop of tape that runs faster for a shorter echo. So another time bends the pitch of
// what is on it, and an unsteady tape bends it a little all the time: more when it is louder.

export interface TapeSettings {
  /** Between two echoes. */
  readonly seconds: number;
  readonly feedback: number;
  /** 0 is dark and 1 is bright: which tones the tape keeps. */
  readonly tone: number;
  readonly flutter: number;
}

/** The longest echo, in seconds: the tape at its slowest. */
const LONGEST = 4;
/** How much the tape lets through away from its tone: nearly everything at first, and less with each echo. */
const WIDTH = 0.12;
/** The most that the speed goes up and down, as a share of it. */
const UNSTEADY = 0.02;
/** How far the tape has gone to another speed after a sample, at 44.1 kHz. */
const GLIDE = 0.0003;

class Side {
  private readonly tape: Float32Array;
  private readonly inLoop = new Biquad();
  private readonly afterwards = new Biquad();
  private place = 0;
  private last = 0;
  private turn: number;

  constructor(length: number, turn: number) {
    this.tape = new Float32Array(length);
    this.turn = turn;
  }

  set(frequency: number): void {
    this.inLoop.bandPass(frequency, WIDTH);
    this.afterwards.bandPass(frequency, WIDTH * 1.618);
  }

  next(input: number, speed: number, feedback: number, flutter: number, scale: number): number {
    const { tape } = this;
    const run = speed * (1 + flutter * UNSTEADY * Math.sin(this.turn));
    // A little by itself, and more with a loud sound.
    this.turn += (0.0002 + 0.05 * input * input) * scale;
    if (this.turn > TWO_PI) this.turn -= TWO_PI;

    let at = Math.floor(this.place);
    const sound = audible(this.inLoop.next(input + tape[at] * feedback));
    this.place -= run;
    if (this.place < 0) this.place += tape.length;
    const to = Math.floor(this.place);
    const step = (sound - this.last) / run;
    tape[at] = this.last;
    while (at !== to) {
      tape[at] = this.last;
      this.last += step;
      if (--at < 0) at += tape.length;
    }
    this.last = sound;
    return this.afterwards.next(tape[to]);
  }
}

export class Tape implements IStereoEffect<TapeSettings> {
  private readonly length: number;
  private readonly sides: readonly [Side, Side];
  private readonly scale: number;
  private speed: number;
  private wanted = 1;
  private feedback = 0;
  private flutter = 0;

  constructor(
    private readonly sampleRate: number,
    settings: TapeSettings,
  ) {
    this.length = Math.ceil(LONGEST * sampleRate);
    this.sides = [new Side(this.length, 0), new Side(this.length, Math.PI / 2)];
    this.scale = 44_100 / sampleRate;
    this.set(settings);
    this.speed = this.wanted;
  }

  set({ seconds, feedback, tone, flutter }: TapeSettings): void {
    this.wanted = this.length / (Math.min(LONGEST, Math.max(0.01, seconds)) * this.sampleRate);
    this.feedback = feedback;
    this.flutter = flutter;
    // From 200 Hz to 8 kHz.
    const hertz = 200 * Math.pow(40, tone);
    for (const side of this.sides) side.set(hertz / this.sampleRate);
  }

  process(inLeft: Float32Array, inRight: Float32Array, outLeft: Float32Array, outRight: Float32Array): void {
    const [left, right] = this.sides;
    for (let i = 0; i < outLeft.length; i++) {
      this.speed += (this.wanted - this.speed) * GLIDE * this.scale;
      outLeft[i] = left.next(inLeft[i], this.speed, this.feedback, this.flutter, this.scale);
      outRight[i] = right.next(inRight[i], this.speed, this.feedback, this.flutter, this.scale);
    }
  }
}
