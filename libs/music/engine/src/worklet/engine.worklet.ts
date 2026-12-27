/// <reference path="./worklet-globals.d.ts" />
import { EngineCore } from '../core';
import type { IStereoEffect } from '../effects/effect';
import { Hall } from '../effects/hall';
import { Limiter } from '../effects/limiter';
import { Tape } from '../effects/tape';
import type { EffectSetup, EngineStatus, WorkletMessage, WorkletRequest, WorkletSetup } from '../protocol';
import { EFFECT_NAME, PROCESSOR_NAME, RECORDER_NAME } from '../protocol';

// The AudioWorklet around EngineCore: messages in, sound and reports out. One stereo output per track, then the note being entered, then the metronome.

/** How often the position is reported while the song moves: about 20 ms. Jumps and changes of state are reported at once. */
const STATUS_FRAMES = 1024;

class EngineProcessor extends AudioWorkletProcessor {
  private readonly core: EngineCore;
  private alive = true;
  private sinceStatus = 0;
  /** One object for every report, as postMessage copies it at once. */
  private readonly status: { type: 'status' } & { -readonly [K in keyof EngineStatus]: EngineStatus[K] } = {
    type: 'status',
    frame: 0,
    quarter: 0,
    state: 'stopped',
    voices: 0,
  };

  constructor(options?: { readonly processorOptions?: unknown }) {
    super();
    const setup = options?.processorOptions as WorkletSetup;
    this.core = new EngineCore(sampleRate, setup);
    this.port.onmessage = (event) => this.receive(event.data as WorkletRequest | { readonly type: 'dispose' });
    if (setup.offline !== undefined) {
      for (const { id, data } of setup.offline.instruments) this.core.load(id, data);
      this.core.apply({ type: 'update', update: setup.offline.update });
      this.core.apply({ type: 'play' });
    }
    void this.core.ready.then(() => this.post({ type: 'ready' }));
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const frames = outputs[0][0].length;
    this.core.sequencer.frame = currentFrame;
    this.core.render(outputs, frames, currentFrame);
    const sequencer = this.core.sequencer;
    this.sinceStatus += frames;
    if (sequencer.changed || (sequencer.moving && this.sinceStatus >= STATUS_FRAMES)) this.postStatus();
    if (sequencer.ended) {
      sequencer.ended = false;
      this.post({ type: 'ended' });
    }
    if (this.core.played.length > 0) {
      this.post({ type: 'played', notes: this.core.played });
      this.core.played.length = 0;
    }
    return this.alive;
  }

  private receive(message: WorkletRequest | { readonly type: 'dispose' }): void {
    if (message.type === 'dispose') {
      this.alive = false;
    } else if (message.type === 'load') {
      // Compressed banks need their decoder first. A command that comes in between finds the instrument missing and stays silent for it.
      void this.core.ready.then(() => {
        try {
          this.core.load(message.id, message.data);
          this.post({ type: 'loaded', id: message.id });
        } catch (error) {
          this.post({ type: 'failed', id: message.id, error: error instanceof Error ? error.message : String(error) });
        }
      });
    } else {
      this.core.sequencer.frame = currentFrame;
      this.core.apply(message);
      // Told at once, also while the context is suspended and no block follows.
      if (this.core.sequencer.changed) this.postStatus();
    }
  }

  private postStatus(): void {
    this.core.sequencer.changed = false;
    this.sinceStatus = 0;
    this.core.writeStatus(this.status);
    this.post(this.status);
  }

  private post(message: WorkletMessage): void {
    this.port.postMessage(message);
  }
}

const effectOf = (setup: EffectSetup): IStereoEffect<never> => {
  switch (setup.kind) {
    case 'limiter':
      return new Limiter(sampleRate);
    case 'hall':
      return new Hall(sampleRate, setup);
    case 'tape':
      return new Tape(sampleRate, setup);
  }
};

/** The limiter, the hall or the tape. */
class EffectProcessor extends AudioWorkletProcessor {
  private readonly effect: IStereoEffect<never>;
  private alive = true;

  constructor(options?: { readonly processorOptions?: unknown }) {
    super();
    this.effect = effectOf(options?.processorOptions as EffectSetup);
    this.port.onmessage = ({ data }: MessageEvent<EffectSetup | null>) => {
      if (data === null) this.alive = false;
      // A node stays of the kind that it was made as.
      else this.effect.set(data as never);
    };
  }

  override process([input]: Float32Array[][], [output]: Float32Array[][]): boolean {
    // No channels while nothing is connected: the silence still has to go through, for what is in it to come out.
    const nothing = (NOTHING.length === output[0].length ? NOTHING : (NOTHING = new Float32Array(output[0].length)));
    this.effect.process(input[0] ?? nothing, input[1] ?? input[0] ?? nothing, output[0], output[1]);
    return this.alive;
  }
}
let NOTHING = new Float32Array(128);

/** Frames that are sent at a time: about 40 ms. */
const RECORDED_FRAMES = 2048;

/** Passes on what comes in, with the context's frame at which it did. */
class RecorderProcessor extends AudioWorkletProcessor {
  private samples = new Float32Array(RECORDED_FRAMES);
  private frame = 0;
  private filled = 0;
  private alive = true;

  constructor() {
    super();
    this.port.onmessage = () => (this.alive = false);
  }

  override process(inputs: Float32Array[][]): boolean {
    // No channel while nothing comes in: then a hole is left, which is silence.
    const channel = inputs[0][0] as Float32Array | undefined;
    if (channel === undefined) {
      this.send();
      return this.alive;
    }
    if (this.filled === 0) this.frame = currentFrame;
    this.samples.set(channel, this.filled);
    this.filled += channel.length;
    if (this.filled + channel.length > RECORDED_FRAMES) this.send();
    return this.alive;
  }

  private send(): void {
    if (this.filled > 0) this.port.postMessage({ frame: this.frame, samples: this.samples.slice(0, this.filled) });
    this.filled = 0;
  }
}

registerProcessor(PROCESSOR_NAME, EngineProcessor);
registerProcessor(EFFECT_NAME, EffectProcessor);
registerProcessor(RECORDER_NAME, RecorderProcessor);
