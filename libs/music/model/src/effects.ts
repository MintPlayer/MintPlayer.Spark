// How a song is mixed beyond volume and pan (docs/mintbeats_PRD.md D63 to D65). It is stored with the song, so that everybody hears the same.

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

export interface Compressor {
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

export interface TrackEffects {
  readonly equalizer: Equalizer | null;
  readonly compressor: Compressor | null;
  /** How much of the track goes to the song's reverb, 0 to 1. */
  readonly reverb: number;
  /** How much of it goes to the song's delay, 0 to 1. */
  readonly delay: number;
}

/** The two effects that the tracks share. */
export interface SongMix {
  /** `seconds`: until the sound has died away. */
  readonly reverb: { readonly seconds: number; readonly volume: number };
  /** `quarters`: the time between two echoes, in quarter notes of the song's first tempo. `feedback`: how much of an echo is in the next one. */
  readonly delay: { readonly quarters: number; readonly feedback: number; readonly volume: number };
}

export const NO_EFFECTS: TrackEffects = { equalizer: null, compressor: null, reverb: 0, delay: 0 };
export const FLAT: Equalizer = { low: 0, mid: 0, midHz: 1000, high: 0 };
export const COMPRESSOR: Compressor = { threshold: -18, ratio: 4, attack: 10, release: 150, gain: 0, key: null };
export const SONG_MIX: SongMix = { reverb: { seconds: 2, volume: 0.8 }, delay: { quarters: 0.75, feedback: 0.35, volume: 0.8 } };
