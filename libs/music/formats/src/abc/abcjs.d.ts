// abcjs publishes types for its drawing package, not for the parser modules that are used here (only those run without a page).

declare module 'abcjs/src/parse/abc_parse' {
  import type { AbcTune } from 'abcjs/src/parse/abc_parse_book';
  export default class Parse {
    parse(abc: string, switches: object, startPosition: number): void;
    getTune(): AbcTune;
    getWarnings(): string[] | undefined;
  }
}

declare module 'abcjs/src/parse/abc_parse_book' {
  export interface AbcPitch {
    /** Steps from middle C. */
    pitch: number;
    accidental?: string;
    startTie?: object;
    endTie?: boolean;
    startSlur?: unknown;
    endSlur?: unknown;
  }

  export interface AbcAccidental {
    note: string;
    acc: string;
  }

  export interface AbcKey {
    accidentals?: AbcAccidental[];
    mode?: string;
  }

  export interface AbcClef {
    type?: string;
  }

  export interface AbcMeter {
    type?: string;
    value?: { num: string; den?: string }[];
  }

  export interface AbcElement {
    el_type: string;
    /** A bar line's kind, or the meter's. */
    type?: string;
    value?: { num: string; den?: string }[];
    accidentals?: AbcAccidental[];
    mode?: string;
    duration?: number;
    bpm?: number;
    pitches?: AbcPitch[];
    rest?: { type: string; text?: number | string };
    startTriplet?: number;
    tripletMultiplier?: number;
    endTriplet?: boolean;
    startEnding?: string;
    endEnding?: boolean;
    startChar?: number;
    endChar?: number;
    chord?: unknown[];
    decoration?: string[];
    gracenotes?: unknown[];
    /** Its words, one for each `w:` line; `divider` is what follows: '-', '_' or a space. */
    lyric?: { readonly syllable: string; readonly divider: string }[];
    startSlur?: unknown;
    endSlur?: unknown;
    /** Of a `%%MIDI` line (`el_type` is `midi`): `program`, and what follows it. */
    cmd?: string;
    params?: unknown[];
  }

  export interface AbcStaff {
    /** The names of its voices, on the first line. */
    title?: unknown[];
    clef?: AbcClef;
    key?: AbcKey;
    meter?: AbcMeter;
    brace?: string;
    voices: AbcElement[][];
  }

  export interface AbcTune {
    lines: { staff?: AbcStaff[] }[];
    metaText: {
      title?: unknown;
      composer?: unknown;
      source?: unknown;
      transcription?: unknown;
      partOrder?: unknown;
      unalignedWords?: unknown;
      tempo?: { bpm?: number; duration?: number[] };
    };
  }

  export default function parseBook(book: string): { tunes: { abc: string }[] };
}
