import type { Song } from '@mintplayer/music-model';
import { EngineCore } from './core';
import type { IInstrumentSource, InstrumentData, StereoOutput } from './instrument';
import type { EngineCommand, EngineSettings, PlayedNote } from './protocol';
import { channelCounts, DEFAULT_SETTINGS } from './protocol';
import type { RecordingData } from './recordings';
import { BLOCK } from './soundfont-source';
import type { Score } from './score';
import { assignOutputs, changes, scoreOf } from './score';

// The worklet's inside without Web Audio, for tests: the same sequencer and instruments, rendered by hand, with every note reported.

export interface HeadlessOptions extends Partial<EngineSettings> {
  readonly sampleRate?: number;
  /** In place of the SoundFont synth, to test without sound. */
  readonly sources?: readonly IInstrumentSource[];
}

export class HeadlessEngine {
  readonly core: EngineCore;
  readonly sampleRate: number;
  /** The frame that is rendered next. */
  frame = 0;
  /** Every note that was started and ended, in order. */
  readonly played: PlayedNote[] = [];
  outputs = new Map<string, number>();
  private readonly settings: EngineSettings;
  private score: Score | undefined;
  private readonly blocks: StereoOutput[];

  constructor(options: HeadlessOptions = {}) {
    this.sampleRate = options.sampleRate ?? 48_000;
    this.settings = { maxTracks: options.maxTracks ?? DEFAULT_SETTINGS.maxTracks, voiceCap: options.voiceCap ?? DEFAULT_SETTINGS.voiceCap };
    this.core = new EngineCore(this.sampleRate, this.settings, options.sources);
    this.core.reporting = true;
    this.blocks = channelCounts(this.settings).map((count) => Array.from({ length: count }, () => new Float32Array(BLOCK)) as unknown as StereoOutput);
  }

  load(id: string, data: InstrumentData | RecordingData): void {
    this.core.load(id, data);
  }

  /** The song, or the song after an edit: the same change is sent as to the worklet. */
  setSong(song: Song): void {
    this.outputs = assignOutputs(song, this.settings.maxTracks, this.outputs);
    const score = scoreOf(song, this.outputs);
    this.send({ type: 'update', update: changes(this.score, score) });
    this.score = score;
  }

  send(command: EngineCommand): void {
    this.core.sequencer.frame = this.frame;
    this.core.apply(command);
    this.collect();
  }

  /** Renders block by block. `listen` gets each block, which is used again for the next one. */
  render(frames: number, listen?: (outputs: readonly StereoOutput[], count: number, frame: number) => void): void {
    for (let done = 0; done < frames; ) {
      const count = Math.min(BLOCK, frames - done);
      for (const channels of this.blocks) for (const channel of channels) channel.fill(0);
      this.core.render(this.blocks, count, this.frame);
      listen?.(this.blocks, count, this.frame);
      this.collect();
      this.frame += count;
      done += count;
    }
  }

  /** Renders and returns the sound of one output. */
  record(frames: number, output: number): StereoOutput {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    const start = this.frame;
    this.render(frames, (outputs, count, frame) => {
      left.set(outputs[output][0].subarray(0, count), frame - start);
      right.set(outputs[output][1].subarray(0, count), frame - start);
    });
    return [left, right];
  }

  private collect(): void {
    for (const note of this.core.played) this.played.push(note);
    this.core.played.length = 0;
  }
}
