import { RATE } from './filters';
import type { HeardNote } from './notes';
import { ownersOf } from './owners';

/** Three seconds in which each of these keys sounds, with softer harmonics. */
function playing(...keys: readonly (readonly [key: number, loud: number])[]): Float32Array {
  const sound = new Float32Array(3 * RATE);
  for (const [key, loud] of keys) {
    const turn = (2 * Math.PI * 440 * 2 ** ((key - 69) / 12)) / RATE;
    for (let i = 0; i < sound.length; i++) sound[i] += loud * (Math.sin(i * turn) + 0.3 * Math.sin(2 * i * turn));
  }
  return sound;
}

const note = (key: number, from: number): HeardNote => ({ key, from, to: from + 0.5, level: 0.8 });

it('gives each note to the part that plays it the loudest', () => {
  const parts = [playing([64, 0.3]), playing([40, 0.3], [67, 0.02]), playing([60, 0.2], [67, 0.2], [64, 0.05])];
  expect(ownersOf([note(40, 0), note(60, 1), note(64, 1), note(67, 1), note(40, 2.9)], parts)).toEqual([1, 2, 0, 2, 1]);
});

it('keeps two neighbouring keys apart', () => {
  expect(ownersOf([note(57, 1), note(58, 1)], [playing([57, 0.2]), playing([58, 0.2])])).toEqual([0, 1]);
});

it('looks at a note at the end or without any sound too', () => {
  expect(ownersOf([note(60, 10)], [playing([60, 0.2]), playing()])).toEqual([0]);
  expect(ownersOf([], [playing()])).toEqual([]);
});
