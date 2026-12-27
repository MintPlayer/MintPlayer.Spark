import type { StereoOutput } from './instrument';

// Plays recordings (PRD D56). Which frame of a file sounds follows from the song's position alone, so a jump, a loop and another tempo need nothing of
// their own: what no longer fits fades out, and what should sound instead fades in.

/** A file as the page decoded it, at the sample rate of the context. */
export interface RecordingData {
  readonly kind: 'recording';
  /** One channel or two. */
  readonly channels: readonly Float32Array[];
}

/** Long enough that a cut is not heard as a click. */
const FADE_SECONDS = 0.003;

interface Voice {
  output: number;
  file: string;
  /** The frame of the file that is played next. */
  index: number;
  volume: number;
  gain: number;
  wanted: boolean;
}

export class Recordings {
  private readonly files = new Map<string, RecordingData>();
  private readonly voices: Voice[] = [];
  private readonly spare: Voice[] = [];
  private readonly step: number;

  constructor(sampleRate: number) {
    this.step = 1 / Math.max(1, Math.round(FADE_SECONDS * sampleRate));
  }

  get voiceCount(): number {
    return this.voices.length;
  }

  load(id: string, data: RecordingData): void {
    if (data.channels.length === 0 || data.channels[0].length === 0) throw new Error('The recording is empty.');
    this.files.set(id, data);
  }

  unload(id: string): void {
    this.files.delete(id);
  }

  /** Before the calls of `want` for a block. */
  begin(): void {
    for (const voice of this.voices) voice.wanted = false;
  }

  /** This frame of the file sounds on this output in the block that comes. */
  want(output: number, file: string, index: number, volume: number): void {
    const data = this.files.get(file);
    if (data === undefined || index < 0 || index >= data.channels[0].length) return;
    let voice: Voice | undefined;
    // What already plays there goes on; also when it is another clip by now, as after a cut.
    for (const v of this.voices) if (!v.wanted && v.output === output && v.file === file && v.index === index) voice = v;
    if (voice === undefined) {
      voice = this.spare.pop() ?? { output, file, index, volume, gain: 0, wanted: true };
      voice.output = output;
      voice.file = file;
      voice.index = index;
      voice.gain = 0;
      this.voices.push(voice);
    }
    voice.volume = volume;
    voice.wanted = true;
  }

  /** Adds `count` samples from `offset` to the outputs. */
  render(outputs: readonly StereoOutput[], offset: number, count: number): void {
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const voice = this.voices[i];
      const data = this.files.get(voice.file);
      const left = data?.channels[0];
      const right = data?.channels[1] ?? left;
      const [outLeft, outRight] = outputs[voice.output];
      let isOver = left === undefined || right === undefined;
      if (left !== undefined && right !== undefined) {
        const slope = voice.wanted ? this.step : -this.step;
        for (let k = 0; k < count; k++) {
          voice.gain = Math.max(0, Math.min(1, voice.gain + slope));
          if (voice.index >= left.length || (voice.gain === 0 && !voice.wanted)) {
            isOver = true;
            break;
          }
          const level = voice.gain * voice.volume;
          outLeft[offset + k] += left[voice.index] * level;
          outRight[offset + k] += right[voice.index] * level;
          voice.index++;
        }
      }
      if (!isOver) continue;
      // Swapped with the last one and popped, as splice would make a new array on the audio thread.
      const last = this.voices.pop() as Voice;
      if (last !== voice) this.voices[i] = last;
      this.spare.push(voice);
    }
  }
}
