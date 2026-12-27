import type { ModelPatch, OscillatorPatch, SynthPatch } from '@mintplayer/music-model';
import type { IInstrumentSource, InstrumentData, StereoOutput } from '../instrument';
import { ModelVoice } from './model-voice';
import { SYNTH_PATCHES, type SynthPatchName } from './patches';
import { Pool } from './synth-note';
import { SynthVoice } from './voice';

// The synths of our own as an instrument source. There is no file to fetch: the data is a patch, or the name of one.

export interface SynthData {
  readonly kind: 'synth';
  readonly patch: SynthPatchName | SynthPatch;
}

/** Voices that sound at once, over all synth tracks. A song has few of them; more would cost a phone its time. */
const VOICES = 32;
/** A model costs more: some of them as much as ten notes of the other kind. */
const MODEL_VOICES = 16;

const some = <T>(count: number, cap: number, make: () => T): T[] => Array.from({ length: Math.max(1, Math.min(count, cap)) }, make);

export class SynthSource implements IInstrumentSource {
  readonly ready = Promise.resolve();
  private readonly loaded = new Map<string, SynthPatch>();
  private readonly oscillators: Pool<OscillatorPatch>;
  private readonly models: Pool<ModelPatch>;

  constructor(sampleRate: number, voiceCap = VOICES) {
    this.oscillators = new Pool(some(VOICES, voiceCap, () => new SynthVoice(sampleRate)));
    this.models = new Pool(some(MODEL_VOICES, voiceCap, () => new ModelVoice(sampleRate)));
  }

  get voiceCount(): number {
    return this.oscillators.count + this.models.count;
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
    // A note of the other kind can't go on in this one.
    if (found.kind === 'model') {
      this.oscillators.unload(id);
      this.models.load(id, found);
    } else {
      this.models.unload(id);
      this.oscillators.load(id, found);
    }
  }

  unload(id: string): void {
    this.oscillators.unload(id);
    this.models.unload(id);
    this.loaded.delete(id);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  noteOn(output: number, id: string, key: number, velocity: number): void {
    const patch = this.loaded.get(id);
    if (patch === undefined) return;
    const struck = Math.max(1, Math.min(127, Math.round(velocity)));
    if (patch.kind === 'model') this.models.play(output, id, patch, key, struck);
    else this.oscillators.play(output, id, patch, key, struck);
  }

  noteOff(output: number, key: number): void {
    this.oscillators.release(output, key);
    this.models.release(output, key);
  }

  bend(output: number, key: number, semitones: number): void {
    const by = 2 ** (semitones / 12);
    this.oscillators.bend(output, key, by);
    this.models.bend(output, key, by);
  }

  render(outputs: StereoOutput[], offset: number, count: number): void {
    this.oscillators.render(outputs, offset, count);
    this.models.render(outputs, offset, count);
  }
}
