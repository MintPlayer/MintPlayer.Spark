import { describe, expect, it } from 'vitest';
import { audioFiles, changeAudio, clipToWrite, joinClips, makeUnique, moveClip, placeAudio, placedIn, removeClip, setClipLength, splitClip } from './clips';
import { deleteBars, removeTrack } from './commands';
import type { Op } from './ops';
import { apply, invert } from './ops';
import { contentEnd, perform, scoreQuarters, scoreSeconds } from './playback';
import type { ClipAudio, Song } from './song';
import { counter, songWithTracks } from './testing';

const FILE = 'b'.repeat(64);
const audio: ClipAudio = { file: FILE, name: 'Voice', seconds: 6, start: 0, volume: 1 };

/** 120 quarters a minute up to the third bar, 60 after it. The recording begins in the second bar: 2 seconds, and then 4 seconds in one bar. */
function sung() {
  const newId = counter('a');
  const made = songWithTracks(1, 8);
  const song: Song = { ...made.song, tempos: [{ at: [0, 1], bpm: 120 }, { at: [2, 1], bpm: 60 }] };
  const track = made.voices[0].track;
  const ops = placeAudio(song, track, [1, 1], audio, newId);
  const after = apply(song, ops);
  const clips = (s: Song) => placedIn(s, s.tracks[track]).filter((p) => p.clip.audio !== undefined);
  return { before: song, song: after, ops, track, newId, clips, ref: { track, placement: clips(after)[0].placement.id } };
}

const spans = (placed: ReturnType<typeof placedIn>) => placed.map((p) => [p.start.join('/'), p.end.join('/'), p.clip.audio?.start]);
const undone = (song: Song, ops: readonly Op[]) => apply(apply(song, ops), invert(ops));

describe('a recording in a clip', () => {
  it('takes the place its seconds need, through a change of tempo, and can be undone', () => {
    const { before, song, ops, clips } = sung();
    expect(spans(clips(song))).toEqual([['1/1', '3/1', 0]]);
    expect(undone(before, ops)).toEqual(before);
    expect(scoreSeconds(song, 4, 12)).toBe(6);
    expect(scoreQuarters(song, 4, 6)).toBe(8);
    expect(contentEnd(song)).toBe(3);
  });

  it('goes on in the file where it is cut', () => {
    const { song, ref, newId, clips } = sung();
    const ops = splitClip(song, ref, [5, 2], newId);
    const cut = apply(song, ops);
    expect(spans(clips(cut))).toEqual([['1/1', '5/2', 0], ['5/2', '3/1', 4]]);
    expect(perform(cut).sounds.map((s) => [s.at, s.length, s.from])).toEqual([[4, 6, 0], [10, 2, 4]]);
    expect(undone(song, ops)).toEqual(song);
    expect(joinClips(cut, ref, newId)).toEqual([]);
  });

  it('keeps its file when it is copied, made its own, shortened or removed', () => {
    const { song, ref, track, newId, clips } = sung();
    const copied = apply(song, moveClip(song, ref, [4, 1], newId, true));
    expect(clips(copied).map((p) => p.uses)).toEqual([2, 2]);
    const own = apply(copied, makeUnique(copied, ref, newId));
    expect(clips(own).map((p) => [p.uses, p.clip.audio])).toEqual([[1, audio], [1, audio]]);
    const short = apply(own, setClipLength(own, ref, [1, 1], newId));
    expect(clips(short)[0].clip).toMatchObject({ length: [1, 1], audio });
    expect([...audioFiles(short)]).toEqual([FILE]);
    const gone = removeClip(song, ref);
    expect(audioFiles(apply(song, gone)).size).toBe(0);
    expect(undone(song, gone)).toEqual(song);
    expect(undone(song, removeTrack(song, track))).toEqual(song);
  });

  it('loses what is recorded in bars that go', () => {
    const { song, newId, clips } = sung();
    // Half of the second bar's sound and all of the third's stay.
    const less = apply(song, deleteBars(song, 1, 1, newId));
    expect(clips(less).map((p) => p.clip.audio?.start)).toEqual([2]);
  });

  it('holds no notes', () => {
    const { song, track, newId } = sung();
    expect(clipToWrite(song, track, [3, 2], newId)).toBeNull();
    expect(clipToWrite(song, track, [3, 1], newId)?.ops.length).toBeGreaterThanOrEqual(0);
  });

  it('is louder or softer everywhere it is played', () => {
    const { song, ref } = sung();
    const ops = changeAudio(song, ref, { volume: 0.5 });
    expect(perform(apply(song, ops)).sounds[0].volume).toBe(0.5);
    expect(undone(song, ops)).toEqual(song);
  });

  it('sounds in every pass of a repeat, from the right second', () => {
    const { song } = sung();
    const repeated: Song = { ...song, repeats: [{ from: 2, to: 3, times: 2, endings: [] }] };
    expect(perform(repeated).sounds.map((s) => [s.at, s.length, s.from])).toEqual([[4, 8, 0], [12, 4, 2]]);
  });
});
