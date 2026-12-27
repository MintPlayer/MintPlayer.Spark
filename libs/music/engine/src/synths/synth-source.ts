import type { SynthPatch } from '@mintplayer/music-model';
import type { IInstrumentSource, InstrumentData, StereoOutput } from '../instrument';
import { SYNTH_PATCHES, type SynthPatchName } from './patches';
import { SynthVoice } from './voice';

// The synths of our own as an instrument source. There is no file to fetch: the data is a patch, or the name of one.

export interface SynthData {
  readonly kind: 'synth';
  readonly patch: SynthPatchName | SynthPatch;
}

/** Voices that sound at once, over all synth tracks. A song has few of them; more would cost a phone its time. */
const VOICES = 32;

export class SynthSource implements IInstrumentSource {
  readonly ready = Promise.resolve();
  private readonly loaded = new Map<string, SynthPatch>();
  private readonly voices: SynthVoice[];
  private notes = 0;

  constructor(
    private readonly sampleRate: number,
    voiceCap = VOICES,
  ) {
    this.voices = Array.from({ length: Math.max(1, Math.min(VOICES, voiceCap)) }, () => new SynthVoice());
  }

  get voiceCount(): number {
    let count = 0;
    for (const voice of this.voices) if (voice.active) count++;
    return count;
  }

  accepts(data: InstrumentData): data is SynthData {
    return data.kind === 'synth';
  }

  load(id: string, data: InstrumentData): void {
    if (!this.accepts(data)) return;
    const { patch } = data;
    const found: SynthPatch | undefined = typeof patch !== 'string' ? patch : Object.hasOwn(SYNTH_PATCHES, patch) ? SYNTH_PATCHES[patch] : undefined;
    if (found === undefined) throw new Error(`There is no synth patch "${patch}" for "${id}".`);
    this.loaded.set(id, found);
    for (const voice of this.voices) if (voice.active && voice.id === id) voice.change(found, this.sampleRate);
  }

  unload(id: string): void {
    for (const voice of this.voices) if (voice.active && voice.id === id) voice.stop();
    this.loaded.delete(id);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  noteOn(output: number, id: string, key: number, velocity: number): void {
    const patch = this.loaded.get(id);
    if (patch === undefined) return;
    const voice = this.free();
    voice.output = output;
    voice.id = id;
    voice.age = ++this.notes;
    voice.start(patch, key, Math.max(1, Math.min(127, Math.round(velocity))), this.sampleRate);
  }

  noteOff(output: number, key: number): void {
    let oldest: SynthVoice | undefined;
    for (const voice of this.voices) {
      if (!voice.active || !voice.held || voice.output !== output || voice.key !== key) continue;
      if (oldest === undefined || voice.age < oldest.age) oldest = voice;
    }
    oldest?.release();
  }

  bend(output: number, key: number, semitones: number): void {
    const by = 2 ** (semitones / 12);
    for (const voice of this.voices) if (voice.active && voice.held && voice.output === output && voice.key === key) voice.pitch = by;
  }

  render(outputs: StereoOutput[], offset: number, count: number): void {
    for (const voice of this.voices) if (voice.active) voice.render(outputs[voice.output], offset, count, this.sampleRate);
  }

  /** A silent voice, or else the oldest one that was let go, or else the oldest. */
  private free(): SynthVoice {
    let taken = this.voices[0];
    for (const voice of this.voices) {
      if (!voice.active) return voice;
      if (voice.held === taken.held ? voice.age < taken.age : !voice.held) taken = voice;
    }
    return taken;
  }
}
