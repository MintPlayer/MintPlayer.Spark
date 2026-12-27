import type { BankInstrument } from '@mintplayer/music-bank';
import type { BendPoint, Technique, Track, TrackTab } from '@mintplayer/music-model';
import { fromMidi, MAX_STRINGS, TUNINGS } from '@mintplayer/music-model';

// Tablature in the editor (docs/mintbeats_PRD.md D71): the strings that an instrument gets, the bends to choose from, and what a button does. No page here.

/** The tuning that an instrument of the bank comes with; null: it has no frets, or none that we know the strings of. */
export function tuningFor({ program, drums }: Pick<BankInstrument, 'program' | 'drums'>): string | null {
  if (drums) return null;
  if (program >= 24 && program <= 31) return 'guitar';
  if (program >= 32 && program <= 37) return 'bass';
  return program === 105 ? 'banjo' : null;
}

/** The strings of a new track: seen under the staff at once. */
export function tabFor(instrument: Pick<BankInstrument, 'program' | 'drums' | 'clefs'>): TrackTab | null {
  const tuning = tuningFor(instrument);
  return tuning === null || instrument.clefs.length !== 1 ? null : { tuning: TUNINGS[tuning], capo: 0, view: 'both' };
}

const isSame = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((key, i) => key === b[i]);

/** The name of a tuning; null: somebody's own. */
export const tuningName = (tuning: readonly number[]): string | null => Object.keys(TUNINGS).find((name) => isSame(TUNINGS[name], tuning)) ?? null;

/** The strings after another instrument was chosen: a tuning that somebody made or chose stays, as long as the instrument has frets. */
export function tabAfter(before: TrackTab | null, old: BankInstrument | undefined, next: BankInstrument): TrackTab | null {
  const own = tabFor(next);
  if (own === null || before === null) return own;
  const usual = old === undefined ? null : tuningFor(old);
  return usual !== null && isSame(TUNINGS[usual], before.tuning) ? { ...before, tuning: own.tuning } : before;
}

/** Strings can only be shown for an instrument that is written on one staff. */
export const mayHaveTab = (track: Pick<Track, 'clefs'>): boolean => track.clefs.length === 1 && track.clefs[0] !== 'percussion';

/** One string higher or lower than the others, at the side of the low ones as on a guitar with seven. */
export function withStrings(tab: TrackTab, count: number): TrackTab {
  const { tuning } = tab;
  if (count < 1 || count > MAX_STRINGS || count === tuning.length) return tab;
  if (count < tuning.length) return { ...tab, tuning: tuning.slice(tuning.length - count) };
  const added = Array.from({ length: count - tuning.length }, (_, i) => Math.max(0, tuning[0] - 5 * (i + 1))).reverse();
  return { ...tab, tuning: [...added, ...tuning] };
}

/** Another key for a string, which counts from 1, the highest. */
export const withString = (tab: TrackTab, string: number, key: number): TrackTab => ({
  ...tab,
  tuning: tab.tuning.map((old, i) => (i === tab.tuning.length - string ? Math.min(127, Math.max(0, key)) : old)),
});

export const BENDS = ['bend', 'bendRelease', 'preBend', 'preBendRelease'] as const;
export type BendShape = (typeof BENDS)[number];

/** How far the string is bent, in semitones: 2 is a full bend. */
export const BEND_HEIGHTS = [1, 2, 3, 4] as const;

export function bendOf(shape: BendShape, semitones: number): readonly BendPoint[] {
  const points: Readonly<Record<BendShape, readonly (readonly [number, number])[]>> = {
    bend: [[0, 0], [0.5, semitones]],
    bendRelease: [[0, 0], [0.25, semitones], [0.5, semitones], [0.75, 0]],
    preBend: [[0, semitones]],
    preBendRelease: [[0, semitones], [0.25, semitones], [0.75, 0]],
  };
  return points[shape].map(([at, height]) => ({ at, semitones: height }));
}

/** The shape and the height that a bend comes nearest to: one from a file can have any points. */
export function shapeOf(points: readonly BendPoint[] | undefined): { readonly shape: BendShape; readonly semitones: number } | null {
  if (points === undefined || points.length === 0) return null;
  const semitones = Math.max(...points.map((p) => p.semitones));
  if (semitones <= 0) return null;
  const isPre = points[0].semitones > 0;
  const isReleased = points[points.length - 1].semitones < semitones;
  return { shape: isPre ? (isReleased ? 'preBendRelease' : 'preBend') : isReleased ? 'bendRelease' : 'bend', semitones };
}

export const TECHNIQUES = ['hammer', 'slide', 'shift', 'bend', 'vibrato', 'mute'] as const;
export type TechniqueName = (typeof TECHNIQUES)[number];
export type TechniqueChange = Partial<{ readonly [K in keyof Technique]: Technique[K] | null }>;

/** Whether a button is pressed in. */
export function has(technique: Technique, name: TechniqueName): boolean {
  switch (name) {
    case 'bend':
      return technique.bend !== undefined;
    case 'vibrato':
      return technique.vibrato !== undefined;
    case 'mute':
      return technique.mute === true;
    default:
      return technique.link === name;
  }
}

/** What a button or its key changes: it puts the technique there or takes it away. Vibrato goes from slight to wide first. */
export function toggled(technique: Technique, name: TechniqueName): TechniqueChange {
  switch (name) {
    case 'bend':
      return { bend: technique.bend === undefined ? bendOf('bend', 2) : null };
    case 'vibrato':
      return { vibrato: technique.vibrato === undefined ? 'slight' : technique.vibrato === 'slight' ? 'wide' : null };
    case 'mute':
      return { mute: technique.mute === true ? null : true };
    default:
      // A note that goes on in the next one doesn't slide away as well.
      return technique.link === name ? { link: null } : { link: name, slideOut: null };
  }
}

/** A fret that is typed: a second digit soon after the first makes one of two, as long as the neck is that long. */
export const typedFret = (before: number | null, digit: number, highest: number): number =>
  before !== null && before * 10 + digit <= highest ? before * 10 + digit : digit;

const NAMES = 'CDEFGAB';

/** A key as players write it: E2, F♯3. */
export function keyName(key: number): string {
  const { step, alter, octave } = fromMidi(key);
  return `${NAMES[step]}${alter > 0 ? '♯' : alter < 0 ? '♭' : ''}${octave}`;
}
