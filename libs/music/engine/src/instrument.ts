import type { SampleData } from './sample-source';
import type { SynthData } from './synths';

// Instruments live in the worklet behind this interface (PRD D19): SoundFonts, synths of our own (D22) and recordings (D60).

/** One instrument out of an SF2, SF3 or DLS file. */
export interface SoundFontData {
  readonly kind: 'soundfont';
  readonly bank: ArrayBuffer;
  /** The preset's program number in the file. */
  readonly program: number;
  /** The preset's bank number in the file; 0 when left out. Drum kits have none. */
  readonly bankNumber?: number;
  readonly drums?: boolean;
}

/** What it takes to make an instrument. */
export type InstrumentData = SoundFontData | SynthData | SampleData;

/** A stereo pair of one block. */
export type StereoOutput = Float32Array[];

/** All instruments of one kind. A note says on which output it sounds; a source never writes to another one. */
export interface IInstrumentSource {
  /** Resolves when `load` may be called. */
  readonly ready: Promise<void>;
  readonly voiceCount: number;
  accepts(data: InstrumentData): boolean;
  /** Throws when the data does not hold the instrument it says it holds: another sound is never played instead. */
  load(id: string, data: InstrumentData): void;
  unload(id: string): void;
  has(id: string): boolean;
  noteOn(output: number, id: string, key: number, velocity: number): void;
  /** Releases one note on of this key; does nothing when there is none. */
  noteOff(output: number, key: number): void;
  /** Bends what sounds on this key, by semitones from it, until it is told otherwise. Other keys stay as they are. */
  bend(output: number, key: number, semitones: number): void;
  /** Adds `count` samples from `offset` to the outputs. */
  render(outputs: StereoOutput[], offset: number, count: number): void;
}
