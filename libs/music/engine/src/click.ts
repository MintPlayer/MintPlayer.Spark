import type { StereoOutput } from './instrument';

// The metronome's sound: two short tones made once, then only copied.

export class Click {
  private readonly high: Float32Array;
  private readonly low: Float32Array;
  private playing: Float32Array | null = null;
  private at = 0;

  constructor(sampleRate: number) {
    this.high = tone(sampleRate, 1600, 0.5);
    this.low = tone(sampleRate, 1050, 0.35);
  }

  start(accent: boolean): void {
    this.playing = accent ? this.high : this.low;
    this.at = 0;
  }

  render(output: StereoOutput, offset: number, count: number): void {
    const data = this.playing;
    if (data === null) return;
    const length = Math.min(count, data.length - this.at);
    for (let i = 0; i < length; i++) {
      output[0][offset + i] += data[this.at + i];
      output[1][offset + i] += data[this.at + i];
    }
    this.at += length;
    if (this.at >= data.length) this.playing = null;
  }
}

function tone(sampleRate: number, hertz: number, level: number): Float32Array {
  const data = new Float32Array(Math.round(sampleRate * 0.03));
  for (let i = 0; i < data.length; i++) data[i] = level * Math.sin((2 * Math.PI * hertz * i) / sampleRate) * Math.exp((-6 * i) / data.length);
  return data;
}
