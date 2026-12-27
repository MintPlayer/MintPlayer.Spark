import { BasicInstrument, BasicPreset, BasicSample, BasicSoundBank, GeneratorTypes, SampleTypes } from 'spessasynth_core';
import type { IInstrumentSource, InstrumentData, SoundFontData, StereoOutput } from './instrument';

// For the specs of this library and of those built on it. Sound banks are made here, so that no audio file is in the repository.

/**
 * One looped square wave of 1 kHz (at key 69) that starts at full level, so the first sample that is not silent is the onset.
 * Real instruments start softly and cannot be measured that way.
 */
export function testBank(program = 0): SoundFontData {
  const bank = new BasicSoundBank('sf2');
  const points = new Int16Array(4800);
  for (let i = 0; i < points.length; i++) points[i] = i % 48 < 24 ? 8000 : -8000;
  const sample = new BasicSample('square', 48_000, 69, 0, SampleTypes.monoSample, 48, 4752);
  sample.setRawData(points);
  const instrument = new BasicInstrument();
  instrument.name = 'square';
  instrument.createZone(sample);
  instrument.globalZone.setGenerator(GeneratorTypes.sampleModes, 1);
  const preset = new BasicPreset(bank);
  preset.name = 'square';
  preset.program = program;
  preset.createZone(instrument);
  bank.addSamples(sample);
  bank.addInstruments(instrument);
  bank.addPresets(preset);
  bank.flush();
  return { kind: 'soundfont', bank: bank.writeSF2(), program };
}

/** A source without sound that counts the note ons of each output and key, as a synth would hold them. */
export class CountingSource implements IInstrumentSource {
  readonly ready = Promise.resolve();
  private readonly loaded = new Set<string>();
  private readonly holds = new Map<string, number>();

  get voiceCount(): number {
    let count = 0;
    for (const held of this.holds.values()) count += held;
    return count;
  }

  accepts(_data: InstrumentData): boolean {
    return true;
  }

  load(id: string): void {
    this.loaded.add(id);
  }

  unload(id: string): void {
    this.loaded.delete(id);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  noteOn(output: number, _id: string, key: number): void {
    const at = `${output}:${key}`;
    this.holds.set(at, (this.holds.get(at) ?? 0) + 1);
  }

  noteOff(output: number, key: number): void {
    const at = `${output}:${key}`;
    const held = this.holds.get(at) ?? 0;
    if (held > 1) this.holds.set(at, held - 1);
    else this.holds.delete(at);
  }

  bend(_output: number, _key: number, _semitones: number): void {}

  render(_outputs: StereoOutput[], _offset: number, _count: number): void {}
}

/** Data that the counting source takes. */
export const NOTHING: InstrumentData = { kind: 'soundfont', bank: new ArrayBuffer(0), program: 0 };
