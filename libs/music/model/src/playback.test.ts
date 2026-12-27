import { insertBars, setTempo } from './commands';
import { ZERO } from './fraction';
import { apply } from './ops';
import { fromDiatonic, fromMidi, toDiatonic, toMidi } from './pitch';
import { perform, playedBars, playedTime, scoreTime, secondsAt } from './playback';
import type { Song } from './song';
import { C4, counter, songWithTracks, withNotes } from './testing';

const withRepeat = (song: Song): Song => ({
  ...song,
  repeats: [{ from: 1, to: 4, times: 2, endings: [{ from: 2, to: 3, passes: [1] }, { from: 3, to: 4, passes: [2] }] }],
});

describe('playback', () => {
  it('plays repeats out, each ending in its own pass', () => {
    const { song } = songWithTracks(0, 5);
    expect(playedBars(song)).toEqual([0, 1, 2, 3, 4]);
    expect(playedBars(withRepeat(song))).toEqual([0, 1, 2, 1, 3, 4]);
  });

  it('plays a note over a bar line once, and a repeated one twice', () => {
    const { song, voices } = songWithTracks(1, 5);
    const full = withRepeat(withNotes(song, voices[0], [[[3, 4], [1, 2]], [[3, 2], [1, 4]]], counter()));
    expect(perform(full).notes.map((n) => [n.at, n.length])).toEqual([[3, 2], [6, 1], [14, 1]]);
  });

  it('finds the place in the score, and the way back', () => {
    const performance = perform(withRepeat(songWithTracks(0, 5).song));
    expect(scoreTime(performance, 13)).toBe(5);
    expect(playedTime(performance, 5)).toBe(5);
    expect(playedTime(performance, 5, 6)).toBe(13);
  });

  it('counts seconds through a change of tempo', () => {
    let { song } = songWithTracks(0, 4);
    song = apply(song, setTempo(song, ZERO, 60));
    song = apply(song, setTempo(song, [1, 1], 120));
    expect(secondsAt(perform(song), 8)).toBeCloseTo(6);
    song = apply(song, insertBars(song, 1, 1, () => 'unused'));
    expect(secondsAt(perform(song), 8)).toBeCloseTo(8);
  });
});

describe('pitches', () => {
  it('are spelled as the key has them', () => {
    expect(toMidi(C4)).toBe(60);
    expect(fromMidi(66, 2)).toEqual({ step: 3, alter: 1, octave: 4 });
    expect(fromMidi(66, -5)).toEqual({ step: 4, alter: -1, octave: 4 });
    expect(fromDiatonic(toDiatonic({ step: 6, alter: 0, octave: 3 }), -1)).toEqual({ step: 6, alter: -1, octave: 3 });
  });

  it('keep their sound whatever the key', () => {
    for (let midi = 0; midi < 128; midi++) for (let fifths = -7; fifths <= 7; fifths++) expect(toMidi(fromMidi(midi, fifths))).toBe(midi);
  });
});
