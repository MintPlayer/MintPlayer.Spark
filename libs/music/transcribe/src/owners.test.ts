import { RATE } from './filters';
import type { HeardNote } from './notes';
import { ownNotesOf } from './owners';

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

const keys = (parts: readonly (readonly HeardNote[])[]): number[][] => parts.map((notes) => notes.map(({ key }) => key));

it('leaves out what a part has only a little of', () => {
  const sounds = [playing([64, 0.3]), playing([40, 0.3], [67, 0.02]), playing([60, 0.2], [67, 0.2], [64, 0.05])];
  // The softer 64 of the last part is about 3 % of the sound at that key, and the 67 of the second one 1 %.
  expect(keys(ownNotesOf([[note(64, 1)], [note(40, 0), note(67, 1)], [note(60, 1), note(64, 1), note(67, 1)]], sounds))).toEqual([[64], [40], [60, 67]]);
});

it('lets two parts play the same note', () => {
  expect(keys(ownNotesOf([[note(60, 1)], [note(60, 1)]], [playing([60, 0.2]), playing([60, 0.1])]))).toEqual([[60], [60]]);
});

it('keeps two neighbouring keys apart', () => {
  const both = [note(57, 1), note(58, 1)];
  expect(keys(ownNotesOf([both, both], [playing([57, 0.2]), playing([58, 0.2])]))).toEqual([[57], [58]]);
});

it('looks at a note at the end or without any sound too', () => {
  expect(ownNotesOf([[note(60, 10)], []], [playing([60, 0.2]), playing()])).toHaveLength(2);
  expect(ownNotesOf([[]], [playing()])).toEqual([[]]);
});
