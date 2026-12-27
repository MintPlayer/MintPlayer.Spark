import * as commands from './commands';
import type { NewId, VoiceRef } from './edits';
import type { Fraction } from './fraction';
import { add, compare, fraction, ZERO } from './fraction';
import { History } from './history';
import type { Op } from './ops';
import { apply, invert, partsOf, SONG_PART } from './ops';
import { barAt, barStart } from './song';
import type { Song } from './song';
import { C4, clipOf, counter, random, songWithTracks, withNotes } from './testing';

const Q: Fraction = [1, 4];
const starts = (song: Song, ref: VoiceRef) =>
  Object.values(clipOf(song, ref).events)
    .sort((a, b) => compare(a.at, b.at))
    .map((e) => `${e.at.join('/')}+${e.length.join('/')}`);

describe('entering notes', () => {
  it('writes over what is there', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    const before = withNotes(song, voices[0], [[ZERO, [1, 2]], [[1, 2], Q], [[3, 4], Q]], id);
    const after = apply(before, commands.enterNote(before, voices[0], { at: Q, length: [1, 2], pitches: [C4] }, id));
    expect(starts(after, voices[0])).toEqual(['0/1+1/4', '1/4+1/2', '3/4+1/4']);
  });

  it('adds a pitch to a chord', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    const before = withNotes(song, voices[0], [[ZERO, Q]], id);
    const after = apply(before, commands.enterNote(before, voices[0], { at: ZERO, length: Q, pitches: [{ ...C4, step: 4 }] }, id, true));
    expect(Object.values(clipOf(after, voices[0]).events)).toMatchObject([{ pitches: [{ step: 0 }, { step: 4 }] }]);
  });

  it('adds bars when a note runs past the end', () => {
    const { song, voices } = songWithTracks(1, 1);
    const after = withNotes(song, voices[0], [[[3, 4], [1, 2]]], counter());
    expect(after.bars).toBe(2);
  });

  it('keeps a tuplet that a note is written into, and removes one that is cut', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    const made = apply(song, commands.makeTuplet(song, voices[0], ZERO, Q, 3, 2, id));
    const inside = withNotes(made, voices[0], [[[1, 12], [1, 12]]], id);
    expect(Object.keys(clipOf(inside, voices[0]).tuplets)).toHaveLength(1);
    const cut = withNotes(inside, voices[0], [[[1, 8], Q]], id);
    expect(Object.keys(clipOf(cut, voices[0]).tuplets)).toHaveLength(0);
    expect(starts(cut, voices[0])).toEqual(['1/8+1/4']);
  });
});

describe('bars', () => {
  it('are counted through changes of meter', () => {
    const { song } = songWithTracks(0, 4);
    const waltz = apply(song, commands.setMeter(song, { bar: 2, beats: 3, unit: 4 }));
    expect(barStart(waltz, 3)).toEqual([11, 4]);
    expect(barAt(waltz, [11, 4])).toBe(3);
    expect(barAt(waltz, [10, 4])).toBe(2);
    expect(barStart(waltz, waltz.bars)[0] / barStart(waltz, waltz.bars)[1]).toBeGreaterThanOrEqual(4);
  });

  it('that come in move the notes after them, in every track', () => {
    const { song, voices } = songWithTracks(2);
    const id = counter();
    let full = withNotes(song, voices[0], [[ZERO, Q], [[1, 1], Q]], id);
    full = withNotes(full, voices[1], [[[3, 4], [1, 2]], [[5, 4], Q]], id);
    const after = apply(full, commands.insertBars(full, 1, 2, id));
    expect(after.bars).toBe(6);
    expect(starts(after, voices[0])).toEqual(['0/1+1/4', '3/1+1/4']);
    expect(starts(after, voices[1])).toEqual(['3/4+1/2', '13/4+1/4']);
  });

  it('that go take their notes along and keep the meter that follows', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    let full = withNotes(song, voices[0], [[[3, 4], [3, 4]], [[3, 2], Q], [[2, 1], Q]], id);
    full = apply(full, commands.setMeter(full, { bar: 1, beats: 2, unit: 2 }));
    const after = apply(full, commands.deleteBars(full, 1, 1, id));
    expect(starts(after, voices[0])).toEqual(['3/4+1/4', '1/1+1/4']);
    expect(after.meters).toEqual([{ bar: 0, beats: 4, unit: 4 }, { bar: 1, beats: 2, unit: 2 }]);
  });

  it('need every track, and a note only its own', () => {
    const { song, voices } = songWithTracks(2);
    expect(partsOf(song, commands.insertBars(song, 1, 1, counter()))).toEqual(new Set([SONG_PART, voices[0].track, voices[1].track]));
    expect(partsOf(song, commands.enterNote(song, voices[1], { at: ZERO, length: Q, pitches: [C4] }, counter()))).toEqual(new Set([voices[1].track]));
  });
});

/** Something a user might do, to one of these voices. */
function anything(song: Song, ref: VoiceRef, next: () => number, id: NewId, structure: boolean): readonly Op[] {
  const whole = (max: number) => Math.floor(next() * max);
  const events = Object.keys(clipOf(song, ref).events);
  const selection = { track: ref.track, clip: ref.clip, events: new Set(events.filter(() => next() < 0.3)) };
  const at = fraction(whole(song.bars * 16), 16);
  switch (whole(structure ? 12 : 8)) {
    case 0:
      return commands.removeNotes(song, selection);
    case 1:
      return commands.moveSteps(song, selection, whole(9) - 4);
    case 2:
      return commands.setLength(song, selection, fraction(1 + whole(8), 16));
    case 3:
      return commands.makeTuplet(song, ref, at, Q, 3, 2, id);
    case 4: {
      const fragment = commands.copyNotes(song, selection);
      return fragment === null ? [] : commands.pasteNotes(song, ref.track, ref.clip, at, fragment, id);
    }
    case 5:
      return commands.setSlur(song, selection, id);
    case 8:
      return commands.insertBars(song, whole(song.bars + 1), 1 + whole(2), id);
    case 9:
      return commands.deleteBars(song, whole(song.bars), 1 + whole(2), id);
    case 10:
      return commands.setMeter(song, { bar: whole(song.bars), beats: 2 + whole(5), unit: next() < 0.5 ? 4 : 8 });
    case 11:
      return commands.setTempo(song, at, 60 + whole(120));
    default:
      return commands.enterNote(song, ref, { at, length: fraction(1 + whole(8), 16), pitches: [{ step: whole(7), alter: 0, octave: 4 }] }, id, next() < 0.2);
  }
}

describe('every edit', () => {
  it('is taken back exactly by its inverse', () => {
    const next = random(11);
    for (let run = 0; run < 40; run++) {
      const { song, voices } = songWithTracks(2);
      const id = counter();
      let state = song;
      for (let i = 0; i < 40; i++) {
        const ops = anything(state, voices[i % 2], next, id, true);
        const after = apply(state, ops);
        expect(apply(after, invert(ops))).toEqual(state);
        state = after;
      }
    }
  });

  it('leaves no two notes of a voice at the same time', () => {
    const next = random(12);
    const { song, voices } = songWithTracks(1);
    const id = counter();
    let state = song;
    for (let i = 0; i < 400; i++) {
      state = apply(state, anything(state, voices[0], next, id, false));
      const events = Object.values(clipOf(state, voices[0]).events).sort((a, b) => compare(a.at, b.at));
      for (let j = 1; j < events.length; j++) expect(compare(add(events[j - 1].at, events[j - 1].length), events[j].at)).toBeLessThanOrEqual(0);
    }
  });
});

describe('History', () => {
  it('undoes my steps while others edit their track and move the bars', () => {
    const next = random(13);
    for (let run = 0; run < 40; run++) {
      const { song, voices } = songWithTracks(2);
      const id = counter();
      const history = new History();
      let state = song;
      // The same edits of the other, without mine: what has to be left when all of mine are undone.
      let theirs = song;
      for (let i = 0; i < 30; i++) {
        if (next() < 0.5) {
          const ops = anything(state, voices[0], next, id, false).filter((op) => op.type !== 'song');
          state = apply(state, ops);
          history.add({ label: 'edit', ops });
        } else {
          const ops =
            next() < 0.3
              ? commands.insertBars(state, Math.floor(next() * state.bars), 1, id)
              : anything(state, voices[1], next, id, false).filter((op) => op.type !== 'song');
          history.others(ops, state);
          state = apply(state, ops);
          theirs = apply(theirs, ops);
        }
      }
      while (history.undo !== null) {
        state = apply(state, history.undo);
        history.undid();
      }
      expect(state).toEqual(theirs);
      while (history.redo !== null) {
        state = apply(state, history.redo);
        history.redid();
      }
      expect(history.redoLabel).toBeNull();
    }
  });

  it('forgets bars that somebody else set a tempo in, and still undoes what came before them', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    const history = new History();
    const written = commands.enterNote(song, voices[0], { at: [2, 1], length: Q, pitches: [C4] }, id);
    let state = apply(song, written);
    history.add({ label: 'note', ops: written });
    const bars = commands.insertBars(state, 1, 1, id);
    state = apply(state, bars);
    history.add({ label: 'bars', ops: bars });
    const tempo = commands.setTempo(state, [1, 1], 72);
    history.others(tempo, state);
    state = apply(state, tempo);
    expect(history.undoLabel).toBe('note');
    state = apply(state, history.undo!);
    expect(starts(state, voices[0])).toEqual([]);
    expect(state.bars).toBe(5);
  });

  it('forgets a step about a note that somebody else changed, and keeps the rest', () => {
    const { song, voices } = songWithTracks(1);
    const id = counter();
    const history = new History();
    const first = commands.enterNote(song, voices[0], { at: ZERO, length: Q, pitches: [C4] }, id);
    let state = apply(song, first);
    history.add({ label: 'first', ops: first });
    const second = commands.enterNote(state, voices[0], { at: [1, 2], length: Q, pitches: [C4] }, id);
    state = apply(state, second);
    history.add({ label: 'second', ops: second });
    const other = commands.moveSteps(state, { track: voices[0].track, clip: voices[0].clip, events: new Set(['n2']) }, 1);
    history.others(other, state);
    expect(history.undoLabel).toBe('first');
  });
});
