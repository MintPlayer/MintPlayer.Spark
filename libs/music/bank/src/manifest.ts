import bank from './bank.json';

// The shape of bank.json, which tools/build.mjs writes. An instrument's id is stored in songs (PRD D42) and never changes.

export type Variant = 'small' | 'medium';

export interface BankFile {
  /** Under the bank's folder; the name carries the start of the hash, so that a file can be cached for ever. */
  readonly file: string;
  readonly bytes: number;
  readonly sha256: string;
  /** Memory its samples take once decoded. */
  readonly decodedBytes: number;
}

export type InstrumentSourceKind = 'recording' | 'generaluser' | 'synth';

export interface BankInstrument {
  /** `gm:<program>`, or `drums:<kit number>`. */
  readonly id: string;
  /** The key of its name in the translations. */
  readonly nameKey: string;
  /** General MIDI program, or kit number. It is also the preset's number in the file. */
  readonly program: number;
  readonly drums: boolean;
  readonly group: string;
  /** The comfortable range in sounding MIDI keys. */
  readonly range: { readonly low: number; readonly high: number };
  /** One clef per staff. */
  readonly clefs: readonly ('treble' | 'bass' | 'alto' | 'tenor' | 'percussion')[];
  /** What is written sounds this many semitones higher, as `Track.transpose` of the model. */
  readonly transpose: number;
  readonly source: InstrumentSourceKind;
  /** Ids of the sets it is made from. */
  readonly sets: readonly string[];
  /** What was changed against the sets. */
  readonly changes: readonly string[];
  /** A synth's patch in the engine; it has no files. */
  readonly patch?: string;
  readonly variants?: Readonly<Record<Variant, BankFile>>;
}

export interface SampleSet {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly licence: string;
  readonly licenceUrl: string;
  /** Where it came from, at the exact version. */
  readonly source: string;
  /** Said wherever the set is credited (PRD D24). */
  readonly caveat?: string;
  /** Under the bank's folder. */
  readonly licenceFiles: readonly string[];
}

export interface Bank {
  readonly schema: number;
  readonly sets: readonly SampleSet[];
  readonly instruments: readonly BankInstrument[];
}

export const BANK = bank as unknown as Bank;
