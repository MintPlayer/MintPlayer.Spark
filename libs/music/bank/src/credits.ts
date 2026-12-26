import { findInstrument } from './instruments';
import { LIBRARIES, type Library } from './libraries';
import { BANK, type SampleSet } from './manifest';

// The credits as data (PRD D24): everything for the credits page, and the sets one song uses.

export interface Credits {
  readonly sets: readonly SampleSet[];
  readonly libraries: readonly Library[];
}

export const allCredits = (): Credits => ({ sets: BANK.sets, libraries: LIBRARIES });

/** The sets of a song's instruments, in the manifest's order. Ids the bank does not know are passed over. A set's `caveat` comes with it. */
export function creditsFor(instruments: Iterable<string>): readonly SampleSet[] {
  const used = new Set<string>();
  for (const id of instruments) for (const set of findInstrument(id)?.sets ?? []) used.add(set);
  return BANK.sets.filter((s) => used.has(s.id));
}

/** One line per set, for the metadata of an exported file. */
export function creditLine(set: SampleSet): string {
  const caveat = set.caveat === undefined ? '' : ` ${set.caveat}`;
  return `${set.title} by ${set.author}, ${set.licence} (${set.licenceUrl}).${caveat}`;
}
