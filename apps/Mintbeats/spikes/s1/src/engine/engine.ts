/**
 * spessasynth_core plus the sequencer, one stereo output per track (channel = track). The worklet and the
 * Node measuring scripts both use it, so what is measured offline is what plays.
 */
import { SoundBankLoader, SpessaSynthProcessor } from 'spessasynth_core';
import { Sequencer, type Command } from './sequencer.ts';

export const TRACKS = 16;

export class Engine {
  readonly synth: SpessaSynthProcessor;
  readonly sequencer: Sequencer;
  /** The synth always adds its own stereo mix somewhere; with one output per track nobody listens to it. */
  private readonly mixL: Float32Array;
  private readonly mixR: Float32Array;

  constructor(sampleRate: number, blockSize = 128) {
    this.synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false, effectsEnabled: false, maxBufferSize: blockSize });
    this.sequencer = new Sequencer(this.synth, sampleRate);
    this.mixL = new Float32Array(blockSize);
    this.mixR = new Float32Array(blockSize);
    // Channel 10 is a drum channel by default; here every track is what its program says.
    this.synth.midiChannels[9].setDrums(false);
  }

  /** Adds (or replaces) one sound bank without resetting the channels, so a playing song keeps playing. */
  addBank(id: string, buffer: ArrayBuffer): void {
    this.synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(buffer), id, 0, false);
  }

  send(command: Command): void {
    this.sequencer.apply(command);
    if (command.type === 'load') command.song.tracks.forEach((t, i) => this.synth.programChange(i, t.program));
  }

  /** `outputs[track]` is that track's [left, right]; the arrays must be zeroed by the caller. */
  render(outputs: Float32Array[][], frames: number): void {
    this.mixL.fill(0);
    this.mixR.fill(0);
    this.sequencer.render(frames, (offset, count) => this.synth.process(this.mixL, this.mixR, offset, count, outputs));
  }
}
