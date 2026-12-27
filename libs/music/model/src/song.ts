import type { SynthPatch } from './synth';
import type { Automation } from './automation';
import type { SongMix, TrackEffects } from './effects';
import { SONG_MIX } from './effects';
import type { Fraction } from './fraction';
import { fraction, ZERO } from './fraction';
import type { Pitch } from './pitch';
import type { TrackTab } from './tab';

// A song as it is stored (docs/mintbeats_PRD.md §4.1). Rests, dots, ties, beams and ticks are not in it: write.ts and playback.ts work them out.
// Everything is immutable; ops.ts makes the next song.

export interface TempoMark {
  readonly at: Fraction;
  /** Quarter notes per minute. */
  readonly bpm: number;
}

export interface Meter {
  /** The bar from which it holds; the first bar is 0. */
  readonly bar: number;
  readonly beats: number;
  readonly unit: number;
}

export interface Key {
  readonly bar: number;
  /** Sharps, or flats when negative. */
  readonly fifths: number;
  readonly mode: 'major' | 'minor';
}

export interface Ending {
  readonly from: number;
  /** The bar after its last one. */
  readonly to: number;
  /** The passes in which it is played, counted from 1. */
  readonly passes: readonly number[];
}

export interface Repeat {
  readonly from: number;
  /** The bar after its last one. */
  readonly to: number;
  readonly times: number;
  readonly endings: readonly Ending[];
}

/** What the tracks share. The maps are in order, and those for tempo, meter and key begin at the start. */
export interface SongProps {
  readonly bars: number;
  readonly tempos: readonly TempoMark[];
  readonly meters: readonly Meter[];
  readonly keys: readonly Key[];
  readonly repeats: readonly Repeat[];
  readonly mix: SongMix;
}

export type Clef = 'treble' | 'bass' | 'alto' | 'tenor' | 'percussion';

export interface TrackProps {
  readonly id: string;
  /** Tracks are shown from low to high. */
  readonly order: number;
  readonly name: string;
  /** The instrument's id in the bank. */
  readonly instrument: string;
  /** One clef per staff: a piano has two. */
  readonly clefs: readonly Clef[];
  /** What is written sounds this many semitones higher. Pitches are stored as they sound. */
  readonly transpose: number;
  /** 0 to 1. */
  readonly volume: number;
  /** -1 is left, 1 is right. */
  readonly pan: number;
  readonly mute: boolean;
  readonly solo: boolean;
  readonly effects: TrackEffects;
  readonly automation: Automation;
  /** A sound of its own, which is played instead of the instrument's; null for none (D68). */
  readonly synth: SynthPatch | null;
  /** The strings of a fretted instrument (D71); null for any other. */
  readonly tab: TrackTab | null;
}

/** What is sung on a note in one verse (PRD D72). */
export interface Syllable {
  /** From 1. */
  readonly verse: number;
  readonly text: string;
  /** Its word goes on in the next syllable of the verse. */
  readonly hyphen?: boolean;
  /** It is held over the notes that follow, up to the next syllable or rest. */
  readonly extend?: boolean;
}

/** A note, or a chord when it has more pitches. It is stored once at its full length, also across a bar line. */
export interface NoteEvent {
  readonly id: string;
  readonly staff: number;
  /** 0 or 1: the upper and the lower voice of a staff. */
  readonly voice: number;
  /** From the start of its clip. */
  readonly at: Fraction;
  readonly length: Fraction;
  readonly pitches: readonly Pitch[];
  /** 1 to 127. */
  readonly velocity: number;
  /** When it is played otherwise than written, in whole notes. */
  readonly played?: { readonly offset: number; readonly length: number };
  /** At most one for each verse, from low to high. */
  readonly lyrics?: readonly Syllable[];
}

/** `actual` notes in the time of `normal`: a triplet is 3 in 2. */
export interface Tuplet {
  readonly id: string;
  readonly staff: number;
  readonly voice: number;
  readonly at: Fraction;
  readonly length: Fraction;
  readonly actual: number;
  readonly normal: number;
}

export interface Slur {
  readonly id: string;
  /** The ids of its first and last note. */
  readonly from: string;
  readonly to: string;
}

/** A recording in a clip (PRD D56). It is played at its own speed, whatever the tempo. */
export interface ClipAudio {
  /** The file's SHA-256, in hexadecimal: its name on the server (D57). */
  readonly file: string;
  readonly name: string;
  /** How long the whole file is, in seconds. */
  readonly seconds: number;
  /** The second of the file at which the clip begins. */
  readonly start: number;
  /** 0 to 2; 1 is as it was recorded. */
  readonly volume: number;
}

export interface ClipProps {
  readonly id: string;
  /** Null: as long as the song. */
  readonly length: Fraction | null;
  /** The clip plays this recording and has no notes. Such a clip always has a length. */
  readonly audio?: ClipAudio;
}

export interface Clip extends ClipProps {
  readonly events: Readonly<Record<string, NoteEvent>>;
  readonly tuplets: Readonly<Record<string, Tuplet>>;
  readonly slurs: Readonly<Record<string, Slur>>;
}

/** Where a clip is played. */
export interface Placement {
  readonly id: string;
  readonly clip: string;
  readonly at: Fraction;
  /** The one verse that is sung here, for a clip that is played in more places. Without it, every verse is written under the notes. */
  readonly verse?: number;
}

/** The clip without what is in it. */
export const clipProps = ({ id, length, audio }: ClipProps): ClipProps => ({ id, length, ...(audio === undefined ? {} : { audio }) });

export interface Track extends TrackProps {
  readonly clips: Readonly<Record<string, Clip>>;
  readonly placements: Readonly<Record<string, Placement>>;
}

export interface Song extends SongProps {
  readonly tracks: Readonly<Record<string, Track>>;
}

export function emptySong(bars = 16): Song {
  return {
    bars,
    tempos: [{ at: ZERO, bpm: 100 }],
    meters: [{ bar: 0, beats: 4, unit: 4 }],
    keys: [{ bar: 0, fifths: 0, mode: 'major' }],
    repeats: [],
    mix: SONG_MIX,
    tracks: {},
  };
}

export const tracksOf = (song: Song): readonly Track[] =>
  Object.values(song.tracks).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));

/** The meter in effect in a bar. */
export const meterAt = (song: SongProps, bar: number): Meter => song.meters.findLast((m) => m.bar <= bar) ?? song.meters[0];
/** The key in effect in a bar. */
export const keyAt = (song: SongProps, bar: number): Key => song.keys.findLast((k) => k.bar <= bar) ?? song.keys[0];

export const barLength = (meter: Meter): Fraction => fraction(meter.beats, meter.unit);

/** Three units make one beat in 6/8, 9/8 and 12/8. */
export const isCompound = (meter: Meter): boolean => meter.unit >= 8 && meter.beats % 3 === 0;

export const beatLength = (meter: Meter): Fraction => fraction(isCompound(meter) ? 3 : 1, meter.unit);

/** Where a bar starts. A bar past the end counts on in the last meter. */
export function barStart(song: SongProps, bar: number): Fraction {
  let n = 0;
  let d = 1;
  for (let i = 0; i < song.meters.length && song.meters[i].bar < bar; i++) {
    const meter = song.meters[i];
    const until = Math.min(bar, song.meters[i + 1]?.bar ?? bar);
    [n, d] = fraction(n * meter.unit + (until - meter.bar) * meter.beats * d, d * meter.unit);
  }
  return fraction(n, d);
}

/** The bar that a time falls in. */
export function barAt(song: SongProps, time: Fraction): number {
  let start: Fraction = ZERO;
  for (let i = 0; ; i++) {
    const meter = song.meters[i];
    const length = barLength(meter);
    const past = Math.floor(((time[0] * start[1] - start[0] * time[1]) * length[1]) / (time[1] * start[1] * length[0]));
    const next = song.meters[i + 1];
    if (next === undefined || meter.bar + past < next.bar) return meter.bar + past;
    start = barStart(song, next.bar);
  }
}
