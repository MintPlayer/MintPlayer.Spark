import { describe, expect, it } from 'vitest';
import type { PlacementRef } from './clips';
import { clipToWrite, isolate, joinClips, makeUnique, moveClip, placedIn, removeClip, repeatClip, setClipLength, splitClip } from './clips';
import { deleteBars, insertBars } from './commands';
import type { NewId, VoiceRef } from './edits';
import type { Fraction } from './fraction';
import type { Op } from './ops';
import { apply, invert } from './ops';
import { perform } from './playback';
import type { Song } from './song';
import { C4, counter, songWithTracks, withNotes } from './testing';

const QUARTER: Fraction = [1, 4];
const D4 = { step: 1, alter: 0, octave: 4 };

/** Four quarters in the first bar and one long note in the second, in a song of eight bars. */
function tune(): { readonly song: Song; readonly ref: VoiceRef; readonly first: PlacementRef; readonly newId: NewId } {
  const newId = counter('c');
  const { song, voices } = songWithTracks(1, 8);
  const [ref] = voices;
  const written = withNotes(song, ref, [[[0, 1], QUARTER], [QUARTER, QUARTER, D4], [[1, 2], QUARTER], [[3, 4], QUARTER, D4], [[1, 1], [1, 1]]], newId);
  return { song: written, ref, first: { track: ref.track, placement: placedIn(written, written.tracks[ref.track])[0].placement.id }, newId };
}

const places = (song: Song, track: string) => placedIn(song, song.tracks[track]).map((p) => [p.start.join('/'), p.end.join('/'), p.uses]);
/** When each note starts, in quarters. */
const heard = (song: Song) => perform(song).notes.map((n) => n.at);
const undone = (song: Song, ops: readonly Op[]) => apply(apply(song, ops), invert(ops));

describe('clips', () => {
  it('repeats the notes in linked places, which all change together', () => {
    const { song, ref, first, newId } = tune();
    const ops = repeatClip(song, first, 2, newId);
    const twice = apply(song, ops);
    expect(places(twice, ref.track)).toEqual([['0/1', '2/1', 3], ['2/1', '4/1', 3], ['4/1', '6/1', 3]]);
    expect(heard(twice)).toEqual([0, 8, 16].flatMap((t) => [0, 1, 2, 3, 4].map((n) => t + n)));
    expect(undone(song, ops)).toEqual(song);
  });

  it('cuts a clip, also through a note, and joins it again', () => {
    const { song, ref, first, newId } = tune();
    const cut = apply(song, splitClip(song, first, [3, 2], newId));
    expect(places(cut, ref.track)).toEqual([['0/1', '3/2', 1], ['3/2', '8/1', 1]]);
    expect(heard(cut)).toEqual([0, 1, 2, 3, 4, 6]);
    const joined = apply(cut, joinClips(cut, first, newId));
    expect(places(joined, ref.track)).toEqual([['0/1', '8/1', 1]]);
    expect(heard(joined)).toEqual(heard(cut));
  });

  it('puts a clip in the place of what is there', () => {
    const { song, ref, first, newId } = tune();
    const own = apply(song, isolate(song, ref.track, [0, 1], [1, 1], newId));
    const moved = apply(own, moveClip(own, first, [1, 1], newId));
    expect(places(moved, ref.track)[0]).toEqual(['1/1', '2/1', 1]);
    expect(heard(moved)).toEqual([4, 5, 6, 7]);
    const copied = apply(own, moveClip(own, first, [1, 1], newId, true));
    expect(heard(copied)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('gives a place notes of its own, and leaves the other places theirs', () => {
    const { song, ref, first, newId } = tune();
    const twice = apply(song, repeatClip(song, first, 1, newId));
    const ops = makeUnique(twice, first, newId);
    const own = apply(twice, ops);
    expect(places(own, ref.track).map((p) => p[2])).toEqual([1, 1]);
    expect(heard(own)).toEqual(heard(twice));
    expect(undone(twice, ops)).toEqual(twice);
  });

  it('ends a note where its clip ends', () => {
    const { song, first, newId } = tune();
    const shorter = apply(song, setClipLength(song, first, [5, 4], newId));
    expect(perform(shorter).notes.at(-1)).toMatchObject({ at: 4, length: 1 });
  });

  it('takes the notes along when the last place of a clip goes', () => {
    const { song, ref, first } = tune();
    const ops = removeClip(song, first);
    expect(apply(song, ops).tracks[ref.track]).toMatchObject({ clips: {}, placements: {} });
    expect(undone(song, ops)).toEqual(song);
  });

  it('changes only one place when bars come in or go inside a linked clip', () => {
    const { song, ref, first, newId } = tune();
    const twice = apply(song, repeatClip(song, first, 1, newId));
    const longer = apply(twice, insertBars(twice, 1, 1, newId));
    expect(places(longer, ref.track)).toEqual([['0/1', '3/1', 1], ['3/1', '5/1', 1]]);
    expect(heard(longer)).toEqual([0, 1, 2, 3, 8, 12, 13, 14, 15, 16]);
    const shorter = apply(twice, deleteBars(twice, 1, 1, newId));
    expect(heard(shorter)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('makes room for a note where no clip is', () => {
    const { song, ref, first, newId } = tune();
    const short = apply(song, setClipLength(song, first, [2, 1], newId));
    const next = clipToWrite(short, ref.track, [2, 1], newId);
    expect(next).toMatchObject({ clip: ref.clip, start: [0, 1] });
    const far = clipToWrite(short, ref.track, [21, 4], newId);
    expect(far?.start).toEqual([5, 1]);
    expect(places(apply(short, far?.ops ?? []), ref.track)).toEqual([['0/1', '2/1', 1], ['5/1', '6/1', 1]]);
    expect(clipToWrite(song, ref.track, [21, 4], newId)?.ops).toEqual([]);
    expect(withNotes(song, ref, [[[5, 1], QUARTER, C4]], newId).bars).toBe(8);
  });
});
