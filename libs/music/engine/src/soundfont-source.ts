import { SoundBankLoader, SpessaSynthProcessor } from 'spessasynth_core';
import type { IInstrumentSource, InstrumentData, SoundFontData, StereoOutput } from './instrument';

// spessasynth_core as an instrument source: one synth with one channel per output, so each track comes out dry on its own.

/** The largest block that is asked for at once; Web Audio renders in blocks of this size. */
export const BLOCK = 128;

const BANK_SELECT = 0;
const BANK_SELECT_LSB = 32;

interface Loaded {
  /** The number under which its one preset is known to the synth. */
  readonly slot: number;
}

interface Channel {
  instrument: string | undefined;
}

export class SoundFontSource implements IInstrumentSource {
  private readonly synth: SpessaSynthProcessor;
  private readonly loaded = new Map<string, Loaded>();
  private readonly freeSlots: number[] = [];
  private readonly channels: Channel[] = [];
  private nextSlot = 0;
  /** The synth always writes its own mix of all channels; with an output per track nobody listens to it. */
  private readonly mixLeft = new Float32Array(BLOCK);
  private readonly mixRight = new Float32Array(BLOCK);

  constructor(sampleRate: number, voiceCap: number) {
    this.synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false, effectsEnabled: false, maxBufferSize: BLOCK });
    this.synth.setSystemParameter('voiceCap', voiceCap);
    this.synth.onMissingPreset = () => undefined;
  }

  get ready(): Promise<void> {
    return this.synth.ready;
  }

  get voiceCount(): number {
    return this.synth.voiceCount;
  }

  accepts(data: InstrumentData): data is SoundFontData {
    return data.kind === 'soundfont';
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  load(id: string, data: InstrumentData): void {
    if (!this.accepts(data) || this.loaded.has(id)) return;
    const bank = SoundBankLoader.fromArrayBuffer(data.bank);
    const drums = data.drums === true;
    const preset = bank.presets.find((p) => p.program === data.program && p.isDrum === drums && (drums || p.bankMSB === (data.bankNumber ?? 0)));
    if (preset === undefined) throw new Error(`The sound bank of "${id}" has no ${drums ? 'drum kit' : 'instrument'} ${data.program}.`);
    // The synth picks "something alike" for a preset number it does not know. So each instrument gets a number of its own that no file can clash with,
    // and keeps only the one preset that was asked for. A drum kit becomes an ordinary preset: its keys sound the same.
    const slot = this.freeSlots.pop() ?? this.nextSlot++;
    preset.bankMSB = bankOf(slot);
    preset.bankLSB = 0;
    preset.program = programOf(slot);
    preset.isGMGSDrum = false;
    bank.presets = [preset];
    // No reset: what sounds keeps sounding.
    this.synth.soundBankManager.addSoundBank(bank, id, 0, false);
    this.loaded.set(id, { slot });
  }

  unload(id: string): void {
    const instrument = this.loaded.get(id);
    if (instrument === undefined) return;
    for (let i = 0; i < this.channels.length; i++) {
      if (this.channels[i].instrument !== id) continue;
      this.synth.midiChannels[i].stopAllNotes(true);
      this.channels[i].instrument = undefined;
    }
    this.loaded.delete(id);
    this.freeSlots.push(instrument.slot);
    this.synth.soundBankManager.deleteSoundBank(id, false);
  }

  noteOn(output: number, id: string, key: number, velocity: number): void {
    const instrument = this.loaded.get(id);
    if (instrument === undefined) return;
    const channel = this.channel(output);
    if (channel.instrument !== id) {
      this.synth.controllerChange(output, BANK_SELECT, bankOf(instrument.slot));
      this.synth.controllerChange(output, BANK_SELECT_LSB, 0);
      this.synth.programChange(output, programOf(instrument.slot));
      channel.instrument = id;
    }
    this.synth.noteOn(output, key, Math.max(1, Math.min(127, Math.round(velocity))));
  }

  noteOff(output: number, key: number): void {
    if (output < this.channels.length) this.synth.noteOff(output, key);
  }

  render(outputs: StereoOutput[], offset: number, count: number): void {
    this.mixLeft.fill(0);
    this.mixRight.fill(0);
    // The synth adds each channel, dry, to the output with its number.
    this.synth.process(this.mixLeft, this.mixRight, offset, count, outputs);
  }

  private channel(output: number): Channel {
    while (this.channels.length <= output) {
      const index = this.channels.length;
      if (this.synth.midiChannels.length <= index) this.synth.createMIDIChannel();
      // Every tenth of sixteen channels starts as drums; here a channel is what its instrument says.
      this.synth.midiChannels[index].setDrums(false);
      this.channels.push({ instrument: undefined });
    }
    return this.channels[output];
  }
}

const bankOf = (slot: number): number => 1 + (slot >> 7);
const programOf = (slot: number): number => slot & 127;
