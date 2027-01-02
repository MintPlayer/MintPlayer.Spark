import type { Op, Song } from '@mintplayer/music-model';
import { apply, emptySong, invert, placeAudio, placedIn, removeClip, setKey, setTempo, toNumber, tracksOf } from '@mintplayer/music-model';
import { counter, songWithTracks } from '@mintplayer/music-model/src/testing';
import type { HeardNote } from '@mintplayer/music-transcribe';
import { describe, expect, it } from 'vitest';
import { SERVER_LIMITS } from '../files/song-files';
import type { SplitPart } from './heard-notes';
import { placeHeard, placeParts } from './heard-notes';

const sound = { file: 'a'.repeat(64), name: 'Guitar', seconds: 12 };
/** Quarter notes at 90, of which the first is at 1.5 s. */
const beat = { bpm: 90, first: 1.5 };
const quarter = 60 / 90;
const notes = (from: number, count = 8): HeardNote[] =>
  Array.from({ length: count }, (_, i) => ({ key: 60 + i, from: from + i * quarter, to: from + (i + 0.95) * quarter, level: 0.8 }));

function opsOf(plan: ReturnType<typeof placeHeard>): readonly Op[] {
  if (plan === null || !('ops' in plan)) throw new Error('refused');
  return plan.ops;
}

/** What is written on a track: [start in whole notes, length] of each note. */
const written = (song: Song, name: string) =>
  tracksOf(song)
    .filter((t) => t.name === name)
    .flatMap((t) => placedIn(song, t))
    .flatMap((p) => Object.values(p.clip.events).map((e) => [toNumber(p.start) + toNumber(e.at), toNumber(e.length)]))
    .sort((a, b) => a[0] - b[0]);

const recordings = (song: Song) => tracksOf(song).flatMap((t) => placedIn(song, t)).filter((p) => p.clip.audio !== undefined);

describe('the notes that were heard', () => {
  it('come on the beat, with the tempo of the recording, which begins at the bar that they begin at', () => {
    const song = emptySong(4);
    const ops = opsOf(placeHeard(song, sound, { notes: notes(1.5), beat, bar: 1, together: true }, 'Heard', counter('h')));
    const next = apply(song, ops);

    expect(written(next, 'Heard')).toEqual(Array.from({ length: 8 }, (_, i) => [1 + i / 4, 1 / 4]));
    expect(next.tempos.at(-1)).toEqual({ at: [1, 1], bpm: 90 });
    const [recording] = recordings(next);
    expect(toNumber(recording.start)).toBe(1);
    expect(recording.clip.audio).toMatchObject({ file: sound.file, start: 1.5 });
    expect(apply(next, invert(ops))).toEqual(song);
  });

  it('lie where the recording is, which is moved and keeps its volume', () => {
    const { song, voices } = songWithTracks(1, 8);
    const there = apply(song, placeAudio(song, voices[0].track, [2, 1], { ...sound, start: 0, volume: 0.5 }, counter('r')));
    const next = apply(there, opsOf(placeHeard(there, sound, { notes: notes(1.5), beat, bar: 0, together: true }, 'Heard', counter('h'))));

    expect(written(next, 'Heard')[0]).toEqual([2, 1 / 4]);
    expect(recordings(next)).toHaveLength(1);
    expect(recordings(next)[0].track.id).toBe(voices[0].track);
    expect(recordings(next)[0].clip.audio).toMatchObject({ start: 1.5, volume: 0.5 });
  });

  it('keep the rest before them when they begin within a bar that began before the recording', () => {
    const song = emptySong(4);
    // The first note is on the third beat of a bar that began a second and a third before it.
    const next = apply(song, opsOf(placeHeard(song, sound, { notes: notes(0.5), beat: { bpm: 90, first: 0.5 + 2 * quarter }, bar: 0, together: true }, 'Heard', counter('h'))));

    expect(written(next, 'Heard')[0][0]).toBe(1 / 2);
    // What is heard at the first note is the second of the recording at which it was heard.
    const [recording] = recordings(next);
    const at = toNumber(recording.start) * 4 * quarter;
    expect((recording.clip.audio?.start ?? 0) + 2 * quarter - at).toBeCloseTo(0.5, 6);
  });

  it('take the tempo of the song when it keeps its own, and leave the recording alone', () => {
    const song = apply(emptySong(4), setTempo(emptySong(4), [0, 1], 140));
    const next = apply(song, opsOf(placeHeard(song, sound, { notes: notes(1.5), beat, bar: 0, together: false }, 'Heard', counter('h'))));

    expect(written(next, 'Heard')[1]).toEqual([1 / 4, 1 / 4]);
    expect(next.tempos).toEqual(song.tempos);
    expect(recordings(next)).toEqual([]);
  });

  it('give a song that has none their key, and are spelled by it', () => {
    // G flat major, with its own chords.
    const chords = [[54, 58, 61], [59, 63, 66], [61, 65, 68], [54, 58, 61, 66]];
    const heard = chords.flatMap((keys, i) => keys.map((key): HeardNote => ({ key, from: 1.5 + i * quarter, to: 1.5 + (i + 0.95) * quarter, level: 0.8 })));
    const choice = { notes: heard, beat, bar: 0, together: true };
    const song = emptySong(4);
    const next = apply(song, opsOf(placeHeard(song, sound, choice, 'Heard', counter('h'))));
    expect(next.keys).toEqual([{ bar: 0, fifths: -6, mode: 'major' }]);
    const alters = tracksOf(next).flatMap((t) => placedIn(next, t)).flatMap((p) => Object.values(p.clip.events)).flatMap((e) => e.pitches.map((p) => p.alter));
    expect(alters.every((a) => a <= 0)).toBe(true);

    const inG = apply(song, setKey(song, { bar: 0, fifths: 1, mode: 'major' }));
    expect(apply(inG, opsOf(placeHeard(inG, sound, choice, 'Heard', counter('h')))).keys).toEqual(inG.keys);
  });

  it('come in bars of three when the recording has those, but not in a song that has notes', () => {
    const song = emptySong(4);
    const choice = { notes: notes(1.5), beat: { ...beat, inBar: 3 }, bar: 0, together: true };
    const ops = opsOf(placeHeard(song, sound, choice, 'Heard', counter('h')));
    const next = apply(song, ops);
    expect(next.meters).toEqual([{ bar: 0, beats: 3, unit: 4 }]);
    expect(written(next, 'Heard')).toEqual(Array.from({ length: 8 }, (_, i) => [i / 4, 1 / 4]));
    expect(apply(next, invert(ops))).toEqual(song);
    const again = apply(next, opsOf(placeHeard(next, sound, { ...choice, beat: { ...beat, inBar: 4 } }, 'Again', counter('i'))));
    expect(again.meters).toEqual(next.meters);
  });

  it('are refused when the song has no room, and are nothing when nothing was heard', () => {
    const { song } = songWithTracks(SERVER_LIMITS.tracks, 4);
    const choice = { beat, bar: 0, together: false };
    expect(placeHeard(song, sound, { ...choice, notes: notes(1.5) }, 'Heard', counter('h'))).toEqual({ refusal: { code: 'tooManyTracks', limit: SERVER_LIMITS.tracks } });
    expect(placeHeard(song, sound, { ...choice, notes: [] }, 'Heard', counter('h'))).toBeNull();
  });
});

describe('the parts of a recording that was split', () => {
  const part = (name: string, letter: string, instrument: string, heard: readonly HeardNote[] = []): SplitPart => ({
    audio: { file: letter.repeat(64), name, seconds: 12 }, instrument, notesName: `${name}, notes`, notes: heard,
  });
  const parts = [part('Bass', 'b', 'gm:33', notes(1.5, 4)), part('Drums', 'd', 'drums:0'), part('Other', 'e', 'gm:0', notes(1.5 + quarter, 4))];

  it('get a track each with their sound, and a silent one with their notes', () => {
    const song = emptySong(4);
    const ops = opsOf(placeParts(song, sound, parts, { beat, bar: 1, together: true }, counter('p')));
    const next = apply(song, ops);

    expect(tracksOf(next).slice(tracksOf(song).length).map((t) => [t.name, t.instrument, t.mute])).toEqual([
      ['Bass', 'gm:33', false], ['Bass, notes', 'gm:33', true], ['Drums', 'drums:0', false], ['Other', 'gm:0', false], ['Other, notes', 'gm:0', true],
    ]);
    // All begin together, at the bar of the first note.
    expect(recordings(next).map((p) => [toNumber(p.start), p.clip.audio?.start])).toEqual([[1, 1.5], [1, 1.5], [1, 1.5]]);
    expect(written(next, 'Bass, notes').map(([at]) => at)).toEqual([1, 1.25, 1.5, 1.75]);
    expect(written(next, 'Other, notes')[0][0]).toBe(1.25);
    expect(next.tempos.at(-1)).toEqual({ at: [1, 1], bpm: 90 });
    expect(apply(next, invert(ops))).toEqual(song);
  });

  it('take the place of the recording and its volume, also when the song keeps its tempo', () => {
    const { song, voices } = songWithTracks(1, 8);
    // In the middle of a bar, without its first half second.
    const there = apply(song, placeAudio(song, voices[0].track, [5, 2], { ...sound, start: 0.5, volume: 0.5 }, counter('r')));
    const next = apply(there, opsOf(placeParts(there, sound, parts, { beat, bar: 0, together: false }, counter('p'))));

    expect(next.tempos).toEqual(there.tempos);
    expect(recordings(next).some((p) => p.clip.audio?.file === sound.file)).toBe(false);
    // Its track held a clip for notes as well.
    expect(next.tracks[voices[0].track]).toBeDefined();
    expect(recordings(next).map((p) => [toNumber(p.start), p.clip.audio?.start, p.clip.audio?.volume])).toEqual([[2.5, 0.5, 0.5], [2.5, 0.5, 0.5], [2.5, 0.5, 0.5]]);
    // The first note sounds a second after the recording begins.
    const perSecond = there.tempos[0].bpm / 240;
    expect(Math.abs(written(next, 'Bass, notes')[0][0] - (2.5 + perSecond))).toBeLessThan(1 / 16);
  });

  it('take along the track that held nothing but the recording', () => {
    const { song, voices } = songWithTracks(2, 8);
    const { track } = voices[0];
    const [placement] = Object.values(song.tracks[track].placements);
    const empty = apply(song, removeClip(song, { track, placement: placement.id }));
    const there = apply(empty, placeAudio(empty, track, [1, 1], { ...sound, start: 0, volume: 1 }, counter('r')));
    const next = apply(there, opsOf(placeParts(there, sound, parts, { beat, bar: 0, together: false }, counter('p'))));
    expect(next.tracks[track]).toBeUndefined();
    expect(next.tracks[voices[1].track]).toBeDefined();
  });

  it('are none when nothing was chosen, and too many when the song is full', () => {
    expect(placeParts(emptySong(4), sound, [], { beat, bar: 0, together: true }, counter('p'))).toBeNull();
    const { song } = songWithTracks(SERVER_LIMITS.tracks - 2, 4);
    expect(placeParts(song, sound, parts, { beat, bar: 0, together: true }, counter('p'))).toMatchObject({ refusal: { code: 'tooManyTracks' } });
  });
});
