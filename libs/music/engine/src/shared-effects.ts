import type { SongDelay, SongMix, SongReverb } from '@mintplayer/music-model';
import { SONG_MIX } from '@mintplayer/music-model';
import { createEffectNode } from './node';
import type { EffectSetup } from './protocol';

// The reverb and the delay that all tracks of a song share (PRD D65): each track sends as much to them as it wants. The room and the clean delay are made of
// the browser's own nodes; the hall and the tape are ours, in the worklet (D73).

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

/** One kind of an effect. */
interface Body<T> {
  readonly kind: string;
  readonly input: AudioNode;
  readonly output: AudioNode;
  set(settings: T, bpm: number): void;
  dispose(): void;
}

/** An effect as the tracks see it: where they send to stays the same when it becomes another kind. */
interface Shared<T> {
  readonly input: GainNode;
  readonly volume: GainNode;
  body: Body<T> | null;
}

export class SharedEffects {
  private reverb: Shared<SongReverb> | null = null;
  private delay: Shared<SongDelay> | null = null;
  private mix: SongMix = SONG_MIX;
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
      this.reverb = this.shared();
      this.apply();
    }
    return this.reverb.input;
  }

  get delayInput(): AudioNode {
    if (this.delay === null) {
      this.delay = this.shared();
      this.apply();
    }
    return this.delay.input;
  }

  private shared<T>(): Shared<T> {
    const volume = new GainNode(this.context, { gain: 0 });
    volume.connect(this.target);
    return { input: new GainNode(this.context), volume, body: null };
  }

  private apply(): void {
    if (this.reverb !== null) this.fit(this.reverb, this.mix.reverb, (settings) => (settings.kind === 'hall' ? this.ours((r) => ({ kind: 'hall', seconds: r.seconds }), settings) : this.room()));
    if (this.delay !== null) {
      this.fit(this.delay, this.mix.delay, (settings) =>
        settings.kind === 'tape'
          ? this.ours(({ quarters, feedback, tone, flutter }, bpm) => ({ kind: 'tape', seconds: echoSeconds(quarters, bpm), feedback, tone, flutter }), settings)
          : this.echo(),
      );
    }
  }

  private fit<T extends { readonly kind: string; readonly volume: number }>(shared: Shared<T>, settings: T, make: (settings: T) => Body<T>): void {
    if (shared.body?.kind !== settings.kind) {
      if (shared.body !== null) {
        shared.input.disconnect();
        shared.body.output.disconnect();
        shared.body.dispose();
      }
      shared.body = make(settings);
      shared.input.connect(shared.body.input);
      shared.body.output.connect(shared.volume);
    }
    shared.body.set(settings, this.bpm);
    this.turn(shared.volume.gain, settings.volume);
  }

  private room(): Body<SongReverb> {
    // The level of a room does not depend on how long it sounds.
    const node = new ConvolverNode(this.context, { disableNormalization: false });
    let made = 0;
    return {
      kind: 'room',
      input: node,
      output: node,
      set: ({ seconds }) => {
        if (made === seconds) return;
        const [left, right] = roomOf(seconds, this.context.sampleRate);
        const buffer = new AudioBuffer({ numberOfChannels: 2, length: left.length, sampleRate: this.context.sampleRate });
        buffer.copyToChannel(left, 0);
        buffer.copyToChannel(right, 1);
        node.buffer = buffer;
        made = seconds;
      },
      dispose: () => undefined,
    };
  }

  private echo(): Body<SongDelay> {
    const node = new DelayNode(this.context, { maxDelayTime: LONGEST_ECHO });
    const soften = new BiquadFilterNode(this.context, { type: 'lowpass', frequency: 5000, Q: 0 });
    const again = new GainNode(this.context, { gain: 0 });
    node.connect(soften).connect(again).connect(node);
    return {
      kind: 'clean',
      input: node,
      output: node,
      set: ({ quarters, feedback }, bpm) => {
        this.turn(node.delayTime, echoSeconds(quarters, bpm));
        this.turn(again.gain, feedback);
      },
      // The loop would keep itself going.
      dispose: () => again.disconnect(),
    };
  }

  /** One of the worklet's. It is made with its settings, because in a file a message could come after the first block. */
  private ours<T>(setupOf: (settings: T, bpm: number) => EffectSetup, first: T): Body<T> {
    let told = setupOf(first, this.bpm);
    const node = createEffectNode(this.context, told);
    return {
      kind: told.kind,
      input: node,
      output: node,
      set: (settings, bpm) => {
        const setup = setupOf(settings, bpm);
        if (JSON.stringify(setup) !== JSON.stringify(told)) node.port.postMessage(setup);
        told = setup;
      },
      dispose: () => node.port.postMessage(null),
    };
  }

  /** Before the first block of a file nothing may fade in. */
  private turn(param: AudioParam, value: number): void {
    const now = this.context.currentTime;
    if (now === 0) param.setValueAtTime(value, 0);
    else param.setTargetAtTime(value, now, RAMP);
  }
}
