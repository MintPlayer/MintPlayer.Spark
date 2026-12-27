// How a song is mixed beyond volume and pan (docs/mintbeats_PRD.md D63 to D65 and D73). It is stored with the song, so that everybody hears the same.

/** In decibels; 0 leaves a band as it is. */
export interface Equalizer {
  /** Below 200 Hz. */
  readonly low: number;
  /** Around `midHz`. */
  readonly mid: number;
  readonly midHz: number;
  /** Above 5 kHz. */
  readonly high: number;
}

/** Presses down by exactly what its numbers say. */
export interface PreciseCompressor {
  readonly kind: 'precise';
  /** The level from which it presses down, in decibels below full scale. */
  readonly threshold: number;
  /** So many decibels more in make one more out. */
  readonly ratio: number;
  /** In milliseconds. */
  readonly attack: number;
  readonly release: number;
  /** What the level is raised by afterwards, in decibels. */
  readonly gain: number;
  /** The track whose level it follows; null is its own. So a bass makes room for the bass drum. */
  readonly key: string | null;
}

/** As an old one with tubes: it lets go more slowly the more it presses, and rounds off what is still too loud. */
export interface WarmCompressor {
  readonly kind: 'warm';
  /** How hard it presses, 0 to 1. It makes the sound louder too. */
  readonly pressure: number;
  /** How fast it follows, 0 to 1. */
  readonly speed: number;
  /** In decibels, before it rounds off. */
  readonly gain: number;
  readonly key: string | null;
}

export type Compressor = PreciseCompressor | WarmCompressor;
export const COMPRESSOR_KINDS = ['precise', 'warm'] as const satisfies readonly Compressor['kind'][];

export interface Distortion {
  /** 0 to 1. */
  readonly drive: number;
  /** How much of the low tones is taken away first, 0 to 1: it keeps a bass clear. */
  readonly lowCut: number;
  /** What comes out, in decibels: distorting makes louder. */
  readonly level: number;
  /** How much of the sound goes through it, 0 to 1. The same below. */
  readonly mix: number;
}

export interface Chorus {
  /** Turns in a second. */
  readonly rate: number;
  /** 0 to 1. */
  readonly depth: number;
  readonly mix: number;
}

export interface Phaser {
  /** Turns in a second. */
  readonly rate: number;
  /** How much of what comes out goes in again: more makes it sharper. */
  readonly feedback: number;
  readonly mix: number;
}

export interface TrackEffects {
  readonly equalizer: Equalizer | null;
  readonly compressor: Compressor | null;
  readonly distortion: Distortion | null;
  readonly chorus: Chorus | null;
  readonly phaser: Phaser | null;
  /** How much of the track goes to the song's reverb, 0 to 1. */
  readonly reverb: number;
  /** How much of it goes to the song's delay, 0 to 1. */
  readonly delay: number;
}

export const REVERB_KINDS = ['room', 'hall'] as const;
export const DELAY_KINDS = ['clean', 'tape'] as const;

export interface SongReverb {
  /** A hall is bigger, and its sound moves a little. */
  readonly kind: (typeof REVERB_KINDS)[number];
  /** Until the sound has died away. */
  readonly seconds: number;
  readonly volume: number;
}

export interface SongDelay {
  readonly kind: (typeof DELAY_KINDS)[number];
  /** The time between two echoes, in quarter notes of the song's first tempo. */
  readonly quarters: number;
  /** How much of an echo is in the next one. */
  readonly feedback: number;
  readonly volume: number;
  /** For tape only: from dark (0) to bright (1), and how unsteady it runs, 0 to 1. */
  readonly tone: number;
  readonly flutter: number;
}

/** The two effects that the tracks share. */
export interface SongMix {
  readonly reverb: SongReverb;
  readonly delay: SongDelay;
}

export const NO_EFFECTS: TrackEffects = { equalizer: null, compressor: null, distortion: null, chorus: null, phaser: null, reverb: 0, delay: 0 };
export const FLAT: Equalizer = { low: 0, mid: 0, midHz: 1000, high: 0 };
export const COMPRESSOR: PreciseCompressor = { kind: 'precise', threshold: -18, ratio: 4, attack: 10, release: 150, gain: 0, key: null };
export const WARM_COMPRESSOR: WarmCompressor = { kind: 'warm', pressure: 0.4, speed: 0.2, gain: 0, key: null };
export const DISTORTION: Distortion = { drive: 0.35, lowCut: 0, level: -6, mix: 1 };
export const CHORUS: Chorus = { rate: 0.8, depth: 0.4, mix: 0.5 };
export const PHASER: Phaser = { rate: 0.3, feedback: 0.6, mix: 0.5 };
export const SONG_MIX: SongMix = {
  reverb: { kind: 'room', seconds: 2, volume: 0.8 },
  delay: { kind: 'clean', quarters: 0.75, feedback: 0.35, volume: 0.8, tone: 0.65, flutter: 0.3 },
};
