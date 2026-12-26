import type { Clef, Pitch } from '@mintplayer/music-model';
import { fromDiatonic, fromMidi, toDiatonic, toMidi } from '@mintplayer/music-model';

// Where a pitch stands on a staff, and what a transposing instrument reads for what it sounds.

/** The place on the diatonic scale of the bottom line of each clef. A percussion staff is read as a treble one. */
const BOTTOM: Readonly<Record<Clef, number>> = { treble: 30, bass: 18, alto: 24, tenor: 22, percussion: 30 };

/** Steps above the bottom line: 0, 2, 4, 6 and 8 are the lines, odd numbers the spaces. */
export const staffStep = (pitch: Pitch, clef: Clef): number => toDiatonic(pitch) - BOTTOM[clef];

export const diatonicAt = (step: number, clef: Clef): number => BOTTOM[clef] + step;

const modulo = (value: number, by: number): number => ((value % by) + by) % by;

/** How many fifths the written key lies from the sounding one: a B flat instrument reads two sharps more. */
function fifthsShift(fifths: number, transpose: number): number {
  const shift = modulo(7 * -transpose, 12);
  const candidates = [shift - 12, shift, shift + 12];
  const cost = (delta: number) => Math.abs(fifths + delta) * 100 + Math.abs(delta);
  return candidates.reduce((best, delta) => (cost(delta) < cost(best) ? delta : best));
}

export const writtenFifths = (fifths: number, transpose: number): number => fifths + fifthsShift(fifths, transpose);

/** Moves a pitch by an interval: so many semitones, spelled so many places further on the staff. */
function shifted(pitch: Pitch, semitones: number, places: number, fifths: number): Pitch {
  const natural = fromDiatonic(toDiatonic(pitch) + places, 0);
  const alter = toMidi(pitch) + semitones - toMidi(natural);
  // Beyond a double sharp or flat there is nothing to write.
  return Math.abs(alter) > 2 ? fromMidi(toMidi(pitch) + semitones, fifths) : { ...natural, alter };
}

/** The interval from sounding to written. */
function interval(concertFifths: number, transpose: number): { readonly semitones: number; readonly places: number } {
  const semitones = -transpose;
  const base = modulo(4 * fifthsShift(concertFifths, transpose), 7);
  return { semitones, places: base + 7 * Math.round(((semitones * 7) / 12 - base) / 7) };
}

/** The pitch on the page for a stored (sounding) pitch. `concertFifths` is the song's key. */
export function toWritten(pitch: Pitch, transpose: number, concertFifths: number): Pitch {
  if (transpose === 0) return pitch;
  const { semitones, places } = interval(concertFifths, transpose);
  return shifted(pitch, semitones, places, writtenFifths(concertFifths, transpose));
}

/** The stored pitch for a pitch on the page. */
export function toSounding(pitch: Pitch, transpose: number, concertFifths: number): Pitch {
  if (transpose === 0) return pitch;
  const { semitones, places } = interval(concertFifths, transpose);
  return shifted(pitch, -semitones, -places, concertFifths);
}
