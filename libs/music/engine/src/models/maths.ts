export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** What so many semitones make of a frequency. */
export const ratio = (semitones: number): number => 2 ** (semitones / 12);

/** Of a phase that counts turns. */
export const sine = (phase: number): number => Math.sin(2 * Math.PI * phase);

/** Rounds off what is too loud, up to one. */
export const softClip = (x: number): number => (x < -3 ? -1 : x > 3 ? 1 : (x * (27 + x * x)) / (27 + 9 * x * x));
