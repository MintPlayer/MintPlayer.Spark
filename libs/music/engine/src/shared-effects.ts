import type { SongMix } from '@mintplayer/music-model';

// The reverb and the delay that all tracks of a song share (PRD D65): each track sends as much to them as it wants.

const PRE_DELAY = 0.012;
/** Echoes further apart than this are cut to it: a node has to keep all the sound between them. */
const LONGEST_ECHO = 4;

/** The sound of a room: noise that dies away, by 60 dB in `seconds`. The same every time, so that a file is what was heard. */
export function roomOf(seconds: number, sampleRate: number): readonly [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const first = Math.round(PRE_DELAY * sampleRate);
  const length = first + Math.ceil(seconds * sampleRate);
  let seed = 20_270_101;
  const channel = (): Float32Array<ArrayBuffer> => {
    const sound = new Float32Array(length);
    let dull = 0;
    for (let i = first; i < length; i++) {
      seed = (seed * 16_807) % 2_147_483_647;
      const at = (i - first) / (length - first);
      // A room swallows the high tones first.
      const open = 0.75 - 0.6 * at;
      dull += ((seed / 2_147_483_647) * 2 - 1 - dull) * open;
      sound[i] = dull * Math.pow(10, -3 * at);
    }
    return sound;
  };
  return [channel(), channel()];
}

export const echoSeconds = (quarters: number, bpm: number): number => Math.min(LONGEST_ECHO, Math.max(0.01, (quarters * 60) / bpm));

/** How long the two go on after the last note, for a file. */
export function effectTail(mix: SongMix, bpm: number, uses: { readonly reverb: boolean; readonly delay: boolean }): number {
  const { feedback, quarters } = mix.delay;
  // Until an echo is 60 dB below the first one.
  const echoes = feedback <= 0.001 ? 1 : 1 + Math.ceil(Math.log(0.001) / Math.log(feedback));
  const delay = uses.delay && mix.delay.volume > 0 ? Math.min(30, echoes * echoSeconds(quarters, bpm)) : 0;
  return Math.max(uses.reverb && mix.reverb.volume > 0 ? mix.reverb.seconds + PRE_DELAY : 0, delay);
}

const RAMP = 0.01;

export class SharedEffects {
  private reverb: { readonly input: ConvolverNode; readonly volume: GainNode; seconds: number } | null = null;
  private delay: { readonly input: DelayNode; readonly feedback: GainNode; readonly volume: GainNode } | null = null;
  private mix: SongMix | null = null;
  private bpm = 100;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly target: AudioNode,
  ) {}

  set(mix: SongMix, bpm: number): void {
    this.mix = mix;
    this.bpm = bpm;
    this.apply();
  }

  /** Where a track sends to. It is made for the first track that does: a reverb is work, also when nothing goes in. */
  get reverbInput(): AudioNode {
    if (this.reverb === null) {
      // The level of a room does not depend on how long it sounds.
      const input = new ConvolverNode(this.context, { disableNormalization: false });
      const volume = new GainNode(this.context, { gain: 0 });
      input.connect(volume).connect(this.target);
      this.reverb = { input, volume, seconds: 0 };
      this.apply();
    }
    return this.reverb.input;
  }

  get delayInput(): AudioNode {
    if (this.delay === null) {
      const input = new DelayNode(this.context, { maxDelayTime: LONGEST_ECHO });
      const soften = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: 5000, Q: 0 });
      const feedback = new GainNode(this.context, { gain: 0 });
      const volume = new GainNode(this.context, { gain: 0 });
      input.connect(volume).connect(this.target);
      input.connect(soften).connect(feedback).connect(input);
      this.delay = { input, feedback, volume };
      this.apply();
    }
    return this.delay.input;
  }

  private apply(): void {
    if (this.mix === null) return;
    const { reverb, delay } = this.mix;
    if (this.reverb !== null) {
      if (this.reverb.seconds !== reverb.seconds) {
        const [left, right] = roomOf(reverb.seconds, this.context.sampleRate);
        const buffer = new AudioBuffer({ numberOfChannels: 2, length: left.length, sampleRate: this.context.sampleRate });
        buffer.copyToChannel(left, 0);
        buffer.copyToChannel(right, 1);
        this.reverb.input.buffer = buffer;
        this.reverb.seconds = reverb.seconds;
      }
      this.turn(this.reverb.volume.gain, reverb.volume);
    }
    if (this.delay !== null) {
      this.turn(this.delay.input.delayTime, echoSeconds(delay.quarters, this.bpm));
      this.turn(this.delay.feedback.gain, delay.feedback);
      this.turn(this.delay.volume.gain, delay.volume);
    }
  }

  /** Before the first block of a file nothing may fade in. */
  private turn(param: AudioParam, value: number): void {
    const now = this.context.currentTime;
    if (now === 0) param.setValueAtTime(value, 0);
    else param.setTargetAtTime(value, now, RAMP);
  }
}
