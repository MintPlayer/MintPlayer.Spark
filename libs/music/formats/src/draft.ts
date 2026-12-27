import type { Clef, Key, Meter, Pitch, Repeat, Syllable, TrackTab } from '@mintplayer/music-model';

// What every reader makes, in ticks (ticks.ts). build.ts turns it into a Song.

/** One pitch: a chord is several with the same start and length. */
export interface DraftNote {
  readonly at: number;
  length: number;
  readonly pitch: Pitch;
  readonly velocity: number;
  /** The voice of its staff in the file, counted from 0 from the top. */
  readonly voice: number;
  /** It is tied to the next note of its pitch. */
  tie: boolean;
  readonly slurStarts: string[];
  readonly slurStops: string[];
  /** Any order of verses. Of a chord, one of its notes has them. */
  lyrics?: readonly Syllable[];
  /** How it was played, in ticks, when that is kept beside what is written. */
  readonly played?: { readonly offset: number; readonly length: number };
}

export interface DraftTuplet {
  readonly voice: number;
  readonly at: number;
  readonly length: number;
  readonly actual: number;
  readonly normal: number;
}

export interface DraftStaff {
  readonly clef: Clef;
  readonly notes: DraftNote[];
  readonly tuplets: DraftTuplet[];
}

export interface DraftTrack {
  readonly name: string;
  readonly instrument: string;
  readonly transpose: number;
  readonly volume: number;
  readonly pan: number;
  /** One or two. */
  readonly staves: readonly DraftStaff[];
  /** The strings of a fretted instrument. */
  readonly tab?: TrackTab;
}

export interface DraftTempo {
  readonly at: number;
  readonly bpm: number;
}

export interface Draft {
  readonly bars: number;
  readonly meters: readonly Meter[];
  readonly keys: readonly Key[];
  readonly tempos: readonly DraftTempo[];
  readonly repeats: readonly Repeat[];
  readonly tracks: readonly DraftTrack[];
}
