/// <reference path="./worklet-globals.d.ts" />
import { Engine, TRACKS } from './engine.ts';
import type { Command } from './sequencer.ts';

export type Message = { seq: number } & (
  | { type: 'bank'; id: string; buffer: ArrayBuffer }
  | { type: 'voiceCap'; cap: number }
  | { type: 'note'; track: number; key: number; vel: number }
  | { type: 'ping' }
  | Command);

/** One stereo output per track: no inputs, `numberOfOutputs: 16`. */
class EngineProcessor extends AudioWorkletProcessor {
  private readonly engine = new Engine(sampleRate);
  private alive = true;

  constructor() {
    super();
    this.port.onmessage = event => this.receive(event.data as Message);
  }

  private async receive(message: Message): Promise<void> {
    try {
      switch (message.type) {
        case 'bank':
          await this.engine.synth.ready;
          this.engine.addBank(message.id, message.buffer);
          break;
        case 'voiceCap': this.engine.synth.setSystemParameter('voiceCap', message.cap); break;
        case 'note':
          if (message.vel) this.engine.synth.noteOn(message.track, message.key, message.vel);
          else this.engine.synth.noteOff(message.track, message.key);
          break;
        case 'ping': break;
        default: this.engine.send(message);
      }
      this.reply(message.seq);
    } catch (error) {
      this.reply(message.seq, String(error));
    }
  }

  private reply(seq: number, error?: string): void {
    const s = this.engine.sequencer;
    this.port.postMessage({ seq, error, frame: currentFrame, voices: this.engine.synth.voiceCount, position: s.position, sounding: s.sounding.length });
  }

  override process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    this.engine.render(outputs.slice(0, TRACKS), outputs[0][0].length);
    return this.alive;
  }
}

registerProcessor('mintbeats-engine', EngineProcessor);
