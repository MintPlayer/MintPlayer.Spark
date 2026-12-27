import { describe, expect, it } from 'vitest';
import { placedIn, repeatClip } from './clips';
import type { Fraction } from './fraction';
import { setPlacedVerse, setSyllable, sungNotes, syllablesOf, versesOf, writeWords } from './lyrics';
import { apply, invert } from './ops';
import { perform } from './playback';
import type { Song } from './song';
import { counter, songWithTracks, withNotes } from './testing';

const QUARTER: Fraction = [1, 4];

/** Four quarters in a bar of their own clip, and the clip once more after it. */
function tune() {
  const newId = counter('c');
  const { song, voices } = songWithTracks(1, 8);
  const [ref] = voices;
  const written = withNotes(song, ref, [[[0, 1], QUARTER], [QUARTER, QUARTER], [[1, 2], QUARTER], [[3, 4], QUARTER]], newId);
  return { song: written, track: ref.track, newId };
}

const notesOf = (song: Song, track: string) => sungNotes(song, track, 0, 0);
const wordsOf = (song: Song, track: string, verse = 1) =>
  notesOf(song, track).map(({ event }) => {
    const syllable = event.lyrics?.find((s) => s.verse === verse);
    return syllable === undefined ? null : syllable.text + (syllable.hyphen === true ? '-' : syllable.extend === true ? '_' : '');
  });
const write = (song: Song, track: string, text: string, verse = 1, from = 0) => writeWords(song, track, notesOf(song, track), from, verse, text);

describe('syllablesOf', () => {
  it('cuts at spaces and at hyphens inside a word', () => {
    expect(syllablesOf('Hal-le lu')).toEqual([
      { text: 'Hal', join: 'hyphen' },
      { text: 'le', join: 'none' },
      { text: 'lu', join: 'none' },
    ]);
  });

  it('holds with _, passes a note over with *, and keeps a space with ~', () => {
    expect(syllablesOf('jah_ * of~the')).toEqual([{ text: 'jah', join: 'extend' }, null, null, { text: 'of the', join: 'none' }]);
  });

  it('sings no loose dash or bar line', () => {
    expect(syllablesOf('one - two | three').map((s) => s?.text)).toEqual(['one', 'two', 'three']);
  });
});

describe('writeWords', () => {
  it('gives each note a syllable, and is undone as a whole', () => {
    const { song, track } = tune();
    const { ops, next, left } = write(song, track, 'Hal-le-lu-jah');
    const sung = apply(song, ops);
    expect(wordsOf(sung, track)).toEqual(['Hal-', 'le-', 'lu-', 'jah']);
    expect([next, left]).toEqual([4, 0]);
    expect(apply(sung, invert(ops))).toEqual(song);
  });

  it('says how many syllables found no note', () => {
    const { song, track } = tune();
    expect(write(song, track, 'one two three four five six').left).toBe(2);
  });

  it('leaves the other verses alone', () => {
    const { song, track } = tune();
    const one = apply(song, write(song, track, 'a b').ops);
    const two = apply(one, write(one, track, 'c d e', 2).ops);
    expect(wordsOf(two, track)).toEqual(['a', 'b', null, null]);
    expect(wordsOf(two, track, 2)).toEqual(['c', 'd', 'e', null]);
    expect(versesOf(two)).toEqual([1, 2]);
  });
});

describe('setSyllable', () => {
  it('keeps how a syllable goes on, and takes it away with an empty text', () => {
    const { song, track } = tune();
    const sung = apply(song, write(song, track, 'Hal-le').ops);
    const [first] = notesOf(sung, track);
    const place = { clip: first.clip, event: first.event.id };
    expect(wordsOf(apply(sung, setSyllable(sung, track, place, 1, 'Hel')), track)[0]).toBe('Hel-');
    const without = apply(sung, setSyllable(sung, track, place, 1, ' '));
    expect(notesOf(without, track)[0].event).not.toHaveProperty('lyrics');
    expect(setSyllable(sung, track, place, 1, 'Hal')).toEqual([]);
  });
});

describe('the words of a clip that is played twice', () => {
  it('sings the verse that is chosen for each place', () => {
    const { song, track, newId } = tune();
    const first = { track, placement: placedIn(song, song.tracks[track])[0].placement.id };
    let sung = apply(song, repeatClip(song, first, 1, newId));
    sung = apply(sung, write(sung, track, 'a').ops);
    sung = apply(sung, write(sung, track, 'b', 2).ops);
    const [, second] = placedIn(sung, sung.tracks[track]);
    const ops = setPlacedVerse(sung, { track, placement: second.placement.id }, 2);
    const chosen = apply(sung, ops);
    expect(perform(chosen).words.map((w) => w.syllable.text)).toEqual(['a', 'b']);
    expect(setPlacedVerse(chosen, { track, placement: second.placement.id }, 2)).toEqual([]);
    expect(apply(chosen, invert(ops))).toEqual(sung);
  });
});
