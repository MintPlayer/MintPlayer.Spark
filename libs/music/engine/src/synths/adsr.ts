import type { Envelope } from '@mintplayer/music-model';

/** A release has ended when it is this quiet. */
const SILENT = 1e-4;

const enum Stage {
  Attack,
  Decay,
  Release,
}

export class Adsr {
  level = 0;
  private stage = Stage.Attack;
  private attackStep = 0;
  private decayRate = 0;
  private releaseRate = 0;
  private sustain = 0;

  start(envelope: Envelope, rate: number): void {
    this.level = 0;
    this.stage = Stage.Attack;
    this.change(envelope, rate);
  }

  /** Other times, from the level where it is. */
  change(envelope: Envelope, rate: number): void {
    this.attackStep = 1 / Math.max(1, envelope.attack * rate);
    // Exponential, to within 1% of the target after the given time.
    this.decayRate = Math.exp(-4.6 / Math.max(1, envelope.decay * rate));
    this.releaseRate = Math.exp(-6.9 / Math.max(1, envelope.release * rate));
    this.sustain = envelope.sustain;
  }

  release(): void {
    this.stage = Stage.Release;
  }

  next(): number {
    if (this.stage === Stage.Attack) {
      this.level += this.attackStep;
      if (this.level >= 1) {
        this.level = 1;
        this.stage = Stage.Decay;
      }
    } else if (this.stage === Stage.Decay) {
      this.level = this.sustain + (this.level - this.sustain) * this.decayRate;
    } else {
      this.level *= this.releaseRate;
    }
    return this.level;
  }

  /** The same, `count` samples at once. */
  skip(count: number): number {
    for (let i = 0; i < count; i++) this.next();
    return this.level;
  }

  get done(): boolean {
    return this.stage === Stage.Release && this.level < SILENT;
  }
}
