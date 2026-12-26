// Where the General MIDI drum keys are usually written on a percussion staff: [step, octave].

const PLACES: Readonly<Record<number, readonly [number, number]>> = {
  36: [3, 4],
  38: [0, 5],
  42: [4, 5],
  49: [5, 5],
  51: [3, 5],
  43: [5, 4],
  45: [1, 5],
  48: [2, 5],
  44: [1, 4],
};

/** Keys that are written where a nearby drum is. */
const ALIKE: Readonly<Record<number, number>> = { 35: 36, 37: 38, 40: 38, 41: 43, 46: 42, 47: 45, 50: 48, 53: 51, 57: 49, 59: 51 };

export const placeOfDrum = (key: number): readonly [number, number] => PLACES[ALIKE[key] ?? key] ?? [0, 5];

/** The drum that is meant by a place, for files that don't say which one; a snare when the place says nothing. */
export function drumAt(step: number, octave: number): number {
  const found = Object.entries(PLACES).find(([, [s, o]]) => s === step && o === octave);
  return found === undefined ? 38 : Number(found[0]);
}
