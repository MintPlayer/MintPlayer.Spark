import type { Fraction, Pitch, Song } from '@mintplayer/music-model';
import { apply, compare, placedIn, setClipLength, setMeter, toMidi } from '@mintplayer/music-model';
import { C4, clipOf, counter, songWithTracks } from '@mintplayer/music-model/src/testing';
import { describe, expect, it } from 'vitest';
import type { Caret, Pen } from './note-entry';
import { eventAt, gridOf, NEW_PEN, penLength, pitchOfLetter, stepCaret, write } from './note-entry';

const G4: Pitch = { step: 4, alter: 0, octave: 4 };

/** Writes at the caret and goes on after what was written, as the editor does. */
function writer(bars = 4) {
  const { song: empty, voices } = songWithTracks(1, bars);
  const [ref] = voices;
  const newId = counter('e');
  let song: Song = empty;
  let time: Fraction = [0, 1];
  const caret = (): Caret => ({ track: ref.track, staff: 0, time });
  return {
    ref,
    caret,
    get song() {
      return song;
    },
    goto(to: Fraction) {
      time = to;
    },
    put(pitches: readonly Pitch[], pen: Partial<Pen> = {}) {
      const written = write(song, caret(), { ...NEW_PEN, ...pen }, pitches, newId)!;
      song = apply(song, written.ops);
      time = written.next;
    },
    events: () =>
      Object.values(clipOf(song, ref).events)
        .sort((a, b) => compare(a.at, b.at))
        .map((e) => [e.at.join('/'), e.length.join('/'), e.pitches.map(toMidi)]),
  };
}

describe('writing notes', () => {
  it('measures the pen, dots included', () => {
    expect(penLength({ value: 4, dots: 0 })).toEqual([1, 4]);
    expect(penLength({ value: 4, dots: 1 })).toEqual([3, 8]);
    expect(penLength({ value: 2, dots: 2 })).toEqual([7, 8]);
  });

  it('writes one note after another', () => {
    const w = writer();
    w.put([C4]);
    w.put([G4], { value: 8 });
    expect(w.events()).toEqual([
      ['0/1', '1/4', [60]],
      ['1/4', '1/8', [67]],
    ]);
    expect(w.caret().time).toEqual([3, 8]);
  });

  it('goes on behind the end of the clip, and cuts no note there', () => {
    const w = writer();
    w.put([C4]);
    const [first] = placedIn(w.song, w.song.tracks[w.ref.track]);
    const short = apply(w.song, setClipLength(w.song, { track: w.ref.track, placement: first.placement.id }, [1, 1], counter('x')));
    const caret: Caret = { track: w.ref.track, staff: 0, time: [1, 1] };
    const written = write(short, caret, NEW_PEN, [G4], counter('y'))!;
    expect(written.next).toEqual([5, 4]);
    const longer = apply(short, written.ops);
    expect(placedIn(longer, longer.tracks[w.ref.track]).map((p) => p.end)).toEqual([[2, 1]]);
    expect(eventAt(longer, caret, 0)).not.toBeNull();
    // A rest behind the end changes nothing.
    expect(write(short, caret, NEW_PEN, [], counter('z'))).toEqual({ ops: [], next: [5, 4] });
  });

  it('writes over what is there, and a rest clears it', () => {
    const w = writer();
    w.put([C4]);
    w.goto([0, 1]);
    w.put([G4]);
    expect(w.events()).toEqual([['0/1', '1/4', [67]]]);
    w.goto([0, 1]);
    w.put([]);
    expect(w.events()).toEqual([]);
    expect(w.caret().time).toEqual([1, 4]);
  });

  it('adds to a chord, which keeps its length', () => {
    const w = writer();
    w.put([C4], { value: 2 });
    w.goto([0, 1]);
    w.put([G4], { value: 8, chord: true });
    expect(w.events()).toEqual([['0/1', '1/2', [60, 67]]]);
    expect(w.caret().time).toEqual([1, 2]);
  });

  it('writes three in the time of two, and does not reach out of the triplet', () => {
    const w = writer();
    w.put([C4], { triplet: true });
    w.put([C4]);
    w.put([C4], { value: 2 });
    expect(w.events().map(([at, length]) => [at, length])).toEqual([
      ['0/1', '1/6'],
      ['1/6', '1/6'],
      ['1/3', '1/6'],
    ]);
    expect(w.caret().time).toEqual([1, 2]);
    expect(Object.values(clipOf(w.song, w.ref).tuplets)).toHaveLength(1);
  });

  it('takes the letter nearest to the note before it, with the sharps of the key', () => {
    const w = writer();
    expect(toMidi(pitchOfLetter(w.song, w.caret(), 0, null, null))).toBe(72);
    expect(toMidi(pitchOfLetter(w.song, w.caret(), 6, null, C4))).toBe(59);
    expect(toMidi(pitchOfLetter(w.song, w.caret(), 4, 1, C4))).toBe(56);
  });

  it('steps from beat to beat, and over a long note at once', () => {
    const w = writer();
    w.put([C4], { value: 2 });
    w.goto([0, 1]);
    expect(stepCaret(w.song, w.caret(), 0, 1)).toEqual([1, 2]);
    w.goto([1, 2]);
    expect(stepCaret(w.song, w.caret(), 0, 1)).toEqual([3, 4]);
    expect(stepCaret(w.song, w.caret(), 0, -1)).toEqual([0, 1]);
  });

  it('finds the note that sounds at a place', () => {
    const w = writer();
    w.put([C4], { value: 2 });
    w.goto([1, 4]);
    expect(eventAt(w.song, w.caret(), 0)?.event).toBe(Object.keys(clipOf(w.song, w.ref).events)[0]);
    expect(eventAt(w.song, w.caret(), 1)).toBeNull();
    w.goto([1, 2]);
    expect(eventAt(w.song, w.caret(), 0)).toBeNull();
  });

  it('has a grid as fine as the note, and no coarser than the beat', () => {
    const { song } = writer();
    expect(gridOf({ ...NEW_PEN, value: 16 }, song, 0)).toEqual([1, 16]);
    expect(gridOf({ ...NEW_PEN, value: 1 }, song, 0)).toEqual([1, 4]);
    const waltz = apply(song, setMeter(song, { bar: 0, beats: 3, unit: 8 }));
    expect(compare(gridOf({ ...NEW_PEN, value: 32 }, waltz, 0), [1, 32])).toBe(0);
  });
});
