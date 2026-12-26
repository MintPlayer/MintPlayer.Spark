/// <reference path="./worklet-globals.d.ts" />
import { EngineCore } from '../core';
import type { EngineStatus, WorkletMessage, WorkletRequest, WorkletSetup } from '../protocol';
import { PROCESSOR_NAME } from '../protocol';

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

registerProcessor(PROCESSOR_NAME, EngineProcessor);
