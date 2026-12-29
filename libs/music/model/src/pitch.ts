import type { Technique } from './tab';

/** A pitch as it is spelled: F sharp and G flat are two pitches that sound the same. */
export interface Pitch {
  /** C = 0, D = 1 … B = 6. */
  readonly step: number;
  /** In semitones: -1 is flat, 2 is a double sharp. */
  readonly alter: number;
  /** Middle C begins octave 4. */
  readonly octave: number;
  /** The string that was chosen for it on a fretted instrument, from 1, the highest one (tab.ts). */
  readonly string?: number;
  /** How it is played on such an instrument. */
  readonly technique?: Technique;
  /**
   * The part of its chord's time that it sounds, above 0 and up to 1; without it, all of it. A chord is written with one length, but a hand lets go of its
   * keys one by one.
   */
  readonly part?: number;
}

/** Nobody hears less of a note than this part of it. */
export const MIN_PART = 0.001;

/** The pitch, sounding for that part of its chord's time. */
export function withPart(pitch: Pitch, part: number): Pitch {
  const { part: _part, ...rest } = pitch;
  return part >= 1 ? rest : { ...rest, part: Math.max(MIN_PART, part) };
}

/** The pitch, sounding as long as another one does. */
export const lastingAs = (pitch: Pitch, other: Pitch): Pitch => withPart(pitch, other.part ?? 1);

const SEMITONES = [0, 2, 4, 5, 7, 9, 11] as const;
/** The order in which sharps come into a key signature: F C G D A E B. Flats come in the opposite order. */
const SHARPS = [3, 0, 4, 1, 5, 2, 6] as const;

export const toMidi = (pitch: Pitch): number => 12 * (pitch.octave + 1) + SEMITONES[pitch.step] + pitch.alter;

/** The place on the staff, counted in steps from C0; the accidental doesn't move it. */
export const toDiatonic = (pitch: Pitch): number => pitch.octave * 7 + pitch.step;

export const samePitch = (a: Pitch, b: Pitch): boolean => a.step === b.step && a.alter === b.alter && a.octave === b.octave;

/** What a key signature does to a step: `fifths` counts its sharps, or its flats when negative. */
export function keyAlter(step: number, fifths: number): number {
  const place = SHARPS.indexOf(step as (typeof SHARPS)[number]);
  if (fifths > 0) return place < fifths ? 1 : 0;
  return 6 - place < -fifths ? -1 : 0;
}

/** The pitch at a place on the staff, as the key signature makes it. */
export function fromDiatonic(diatonic: number, fifths: number): Pitch {
  const octave = Math.floor(diatonic / 7);
  const step = diatonic - octave * 7;
  return { step, alter: keyAlter(step, fifths), octave };
}

/** Spells a sounding pitch: as the key has it when it can, else with a sharp in a sharp key and a flat in a flat one. */
export function fromMidi(midi: number, fifths = 0): Pitch {
  const candidates: Pitch[] = [];
  for (let step = 0; step < 7; step++) {
    for (const alter of [0, 1, -1]) {
      const octave = (midi - SEMITONES[step] - alter) / 12 - 1;
      if (Number.isInteger(octave)) candidates.push({ step, alter, octave });
    }
  }
  const cost = (p: Pitch) => (p.alter === keyAlter(p.step, fifths) ? 0 : p.alter === 0 ? 1 : p.alter > 0 === fifths >= 0 ? 2 : 3);
  return candidates.reduce((best, p) => (cost(p) < cost(best) ? p : best));
}

/** Moves a pitch by semitones and spells it anew. */
export const transpose = (pitch: Pitch, semitones: number, fifths = 0): Pitch => fromMidi(toMidi(pitch) + semitones, fifths);
