import type { WarmCompressor } from '@mintplayer/music-model';

// After Pressure4 of Airwindows (MIT, Chris Johnson): the more it presses, the slower it lets go, as an old one with tubes does, and what is still too loud is
// rounded off. It works with two gains in turn, for the even samples and for the odd ones. Its "mewiness" is left out: that makes a loud track quiet at the full.

export class WarmUnit {
  private threshold = 1;
  private release = 0;
  private fastest = 0;
  private gain = 1;
  private readonly speeds = new Float64Array(2).fill(10_000);
  private readonly factors = new Float64Array(2).fill(1);
  private turn = 0;

  constructor(private readonly sampleRate: number) {}

  set({ pressure, speed, gain }: WarmCompressor): void {
    this.threshold = 1 - pressure * 0.95;
    this.release = (Math.pow(1.28 - speed, 5) * 32_768 * 44_100) / this.sampleRate;
    this.fastest = Math.sqrt(this.release);
    this.gain = Math.pow(10, gain / 20);
  }

  /** `level` is that of the track that it follows. */
  process(left: Float32Array, right: Float32Array, level: Float32Array, offset: number, count: number): void {
    const { threshold, release, fastest, speeds, factors } = this;
    const before = this.gain / threshold;
    for (let i = 0; i < count; i++) {
      const t = (this.turn ^= 1);
      const heard = level[i] / threshold;
      const speed = speeds[t];
      if (heard > threshold) {
        const attack = Math.sqrt(Math.abs(speed));
        factors[t] = (factors[t] * (attack - 1) + Math.max(threshold, threshold / heard)) / attack;
      } else {
        factors[t] = (factors[t] * (speed * speed - 1) + 1) / (speed * speed);
      }
      speeds[t] = (speed * (speed - 1) + heard * release + fastest) / speed;
      const factor = factors[t] * before;
      left[offset + i] = rounded(left[offset + i] * factor);
      right[offset + i] = rounded(right[offset + i] * factor);
    }
  }
}

const rounded = (x: number): number => (x >= Math.PI / 2 ? 1 : x <= -Math.PI / 2 ? -1 : Math.sin(x));
