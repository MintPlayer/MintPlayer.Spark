import type { Technique } from '@mintplayer/music-model';
import { addTrack, apply, emptySong, fromMidi, withTab } from '@mintplayer/music-model';
import { counter, guitarSong } from '@mintplayer/music-model/src/testing';
import { PositionClock } from './position';
import { assignOutputs, changes, clicksOf, countInAt, scoreOf } from './score';

const track = { name: 'Piano', instrument: 'piano', clefs: ['treble'] as const, transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false };

describe('the score of a song', () => {
  it('keeps each track on its output and gives a free one to a new track', () => {
    const newId = counter('t');
    let song = emptySong(1);
    for (let i = 0; i < 3; i++) song = apply(song, addTrack(song, track, newId));
    const [first, second, third] = Object.keys(song.tracks);
    const before = assignOutputs(song, 32);
    const { [second]: _, ...rest } = song.tracks;
    const without = assignOutputs({ ...song, tracks: rest }, 32, before);
    expect([without.get(first), without.get(third)]).toEqual([before.get(first), before.get(third)]);
    expect(assignOutputs(song, 32, without).get(second)).toBe(before.get(second));
    expect(assignOutputs(song, 2).size).toBe(2);
  });

  it('sends a hammer-on as one note that bends', () => {
    const on = (midi: number, technique?: Technique) => withTab(fromMidi(midi), { string: 1, technique });
    const { song, ref } = guitarSong([[on(64, { link: 'hammer' })], [on(67)], [on(64, { mute: true })]]);
    const notes = scoreOf(song, assignOutputs(song, 32)).notes.get(ref.track) ?? [];
    expect(notes.map((n) => n.key)).toEqual([64, 64]);
    expect(notes[0]).toMatchObject({ at: 0, length: 2 });
    expect(notes[0].bend?.at(-1)?.value).toBe(3);
    expect(notes[1].bend).toBeUndefined();
    expect(notes[1].length).toBeLessThan(1);
  });

  it('sends only what changed', () => {
    const newId = counter('t');
    let song = emptySong(1);
    song = apply(song, addTrack(song, track, newId));
    const outputs = assignOutputs(song, 32);
    const score = scoreOf(song, outputs);
    expect(changes(score, scoreOf(song, outputs))).toEqual({});
    const faster = scoreOf({ ...song, tempos: [{ at: [0, 1], bpm: 140 }] }, outputs);
    expect(Object.keys(changes(score, faster))).toEqual(['timeline']);
  });

  it('clicks the beats of the meter, repeats included', () => {
    const song = {
      ...emptySong(2),
      meters: [
        { bar: 0, beats: 6, unit: 8 },
        { bar: 1, beats: 3, unit: 4 },
      ],
      repeats: [{ from: 0, to: 1, times: 2, endings: [] }],
    };
    expect(clicksOf(song).map((c) => (c.accent ? `|${c.at}` : `${c.at}`))).toEqual(['|0', '1.5', '|3', '4.5', '|6', '7', '8']);
    expect(countInAt(song, 7, 2)).toEqual({ beats: 6, beatsPerBar: 3, beatQuarters: 1 });
  });
});

describe('the position that is heard', () => {
  it('lies behind the last report by the output delay, and never past a loop', () => {
    const clock = new PositionClock(1000);
    clock.setTimeline({ tempos: [{ at: 0, bpm: 60 }], sections: [], length: 100, clicks: [] });
    clock.push({ frame: 0, quarter: 0, state: 'playing', voices: 0 });
    clock.push({ frame: 4000, quarter: 4, state: 'playing', voices: 0 });
    expect(clock.at(3.5).quarters).toBeCloseTo(3.5);
    expect(clock.at(4.5).quarters).toBeCloseTo(4.5);
    clock.loop = { start: 0, end: 4.2 };
    expect(clock.at(4.5).quarters).toBeCloseTo(4.2);
    clock.loop = { start: 0, end: 5 };
    expect(clock.at(9).quarters).toBeCloseTo(5);
  });
});
