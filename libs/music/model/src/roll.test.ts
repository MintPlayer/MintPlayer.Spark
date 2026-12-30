import { describe, expect, it } from 'vitest';
import { placedIn, repeatClip } from './clips';
import { makeTuplet } from './commands';
import type { Fraction } from './fraction';
import { apply, invert } from './ops';
import { fromMidi, withPart } from './pitch';
import { perform } from './playback';
import type { RollEdit } from './roll';
import { addRollNote, handRollNotes, moveRollNotes, playAsWritten, playRollNotes, removeRollNotes, resizeRollNotes, rollNotes, strikeRollNotes } from './roll';
import type { Song } from './song';
import { stepsOf, toggleStep } from './steps';
import { counter, songWithTracks, withNotes } from './testing';

const QUARTER: Fraction = [1, 4];
const ZERO: Fraction = [0, 1];

function roll(bars = 4) {
  const newId = counter('r');
  const { song: empty, voices } = songWithTracks(1, bars);
  const [ref] = voices;
  let song: Song = empty;
  return {
    ref,
    newId,
    get song() {
      return song;
    },
    set song(next: Song) {
      song = next;
    },
    do(edit: RollEdit) {
      song = apply(song, edit.ops);
      return edit.notes;
    },
    add(at: Fraction, length: Fraction, midi: number) {
      return this.do(addRollNote(song, ref.track, at, length, midi, 90, newId));
    },
    /** Key, start and length of what is heard, in quarters. */
    heard: () =>
      rollNotes(song, song.tracks[ref.track])
        .map((n) => [n.midi, n.at * 4, n.length * 4])
        .sort((a, b) => a[1] - b[1] || a[0] - b[0]),
    voices: () => Object.values(song.tracks[ref.track].clips[ref.clip].events).map((e) => [e.voice, e.length.join('/')]),
  };
}

describe('a piano roll', () => {
  it('makes a chord of notes that begin and end together', () => {
    const r = roll();
    r.add(ZERO, QUARTER, 64);
    r.add(ZERO, QUARTER, 60);
    expect(r.heard()).toEqual([[60, 0, 1], [64, 0, 1]]);
    expect(r.voices()).toEqual([[0, '1/4']]);
  });

  it('keeps every sound when more notes overlap than a staff can write', () => {
    const r = roll();
    r.add(ZERO, [1, 1], 60);
    r.add(QUARTER, [1, 1], 64);
    r.add([1, 2], [1, 1], 67);
    expect(r.heard()).toEqual([[60, 0, 4], [64, 1, 4], [67, 2, 4]]);
    // No two notes of a voice are written at once.
    const events = Object.values(r.song.tracks[r.ref.track].clips[r.ref.clip].events);
    for (const a of events) {
      for (const b of events) {
        if (a === b || a.voice !== b.voice) continue;
        const [aAt, bAt] = [a.at[0] / a.at[1], b.at[0] / b.at[1]];
        expect(aAt + a.length[0] / a.length[1] <= bAt || bAt + b.length[0] / b.length[1] <= aAt).toBe(true);
      }
    }
  });

  it('takes one note out of a chord to move it, and undoes that exactly', () => {
    const r = roll();
    r.add(ZERO, QUARTER, 60);
    const [note] = r.add(ZERO, QUARTER, 64);
    const before = r.song;
    const edit = moveRollNotes(before, r.ref.track, [note], QUARTER, 1, r.newId);
    const [moved] = r.do(edit);
    expect(r.heard()).toEqual([[60, 0, 1], [65, 1, 1]]);
    expect(moved.midi).toBe(65);
    expect(apply(r.song, invert(edit.ops))).toEqual(before);
  });

  it('stops at the start of the song and at the last key', () => {
    const r = roll();
    const [note] = r.add(QUARTER, QUARTER, 126);
    r.do(moveRollNotes(r.song, r.ref.track, [note], [-2, 1], 12, r.newId));
    expect(r.heard()).toEqual([[127, 0, 1]]);
  });

  it('makes notes longer and shorter, but no shorter than the grid', () => {
    const r = roll();
    const [note] = r.add(ZERO, QUARTER, 60);
    const longer = r.do(resizeRollNotes(r.song, r.ref.track, [note], QUARTER, [1, 16], r.newId));
    expect(r.heard()).toEqual([[60, 0, 2]]);
    r.do(resizeRollNotes(r.song, r.ref.track, longer, [-4, 1], [1, 16], r.newId));
    expect(r.heard()).toEqual([[60, 0, 0.25]]);
  });

  it('takes a note out of a triplet to a place that can be written', () => {
    const r = roll();
    r.song = apply(r.song, makeTuplet(r.song, r.ref, ZERO, QUARTER, 3, 2, r.newId));
    r.song = withNotes(r.song, r.ref, [[[1, 12], [1, 12], fromMidi(60)]], r.newId);
    const [note] = rollNotes(r.song, r.song.tracks[r.ref.track]);
    r.do(moveRollNotes(r.song, r.ref.track, [note], QUARTER, 0, r.newId));
    const [moved] = rollNotes(r.song, r.song.tracks[r.ref.track]);
    expect(Math.log2(moved.written[1]) % 1).toBe(0);
  });

  it('plays a note otherwise than it is written, and as written again', () => {
    const r = roll();
    const notes = r.add(QUARTER, QUARTER, 60);
    const written = r.song;
    r.song = apply(written, playRollNotes(written, r.ref.track, notes, 0.01, 0.05));
    expect(r.voices()).toEqual([[0, '1/4']]);
    expect(rollNotes(r.song, r.song.tracks[r.ref.track])[0]).toMatchObject({ at: 0.26, isPlayed: true });
    expect(apply(r.song, playAsWritten(r.song, r.ref.track, notes))).toEqual(written);
  });

  /** A chord on the first quarter, of which the lower key is let go halfway. */
  const uneven = () => {
    const r = roll();
    r.add(ZERO, QUARTER, 60);
    r.add(ZERO, QUARTER, 64);
    const { track, clip } = r.ref;
    const [event] = Object.values(r.song.tracks[track].clips[clip].events);
    const after = { ...event, pitches: event.pitches.map((p, i) => (i === 0 ? withPart(p, 0.5) : p)) };
    r.song = apply(r.song, [{ type: 'record', kind: 'event', track, clip, id: event.id, before: event, after }]);
    const notes = rollNotes(r.song, r.song.tracks[track]).map(({ midi }) => ({ clip, event: event.id, midi }));
    return { r, notes };
  };

  it('has chords of which each key sounds for its own time, also elsewhere and at another height', () => {
    const { r, notes } = uneven();
    expect(r.heard()).toEqual([[60, 0, 0.5], [64, 0, 1]]);
    expect(perform(r.song).notes.map((n) => [n.midi, n.length])).toEqual([[60, 0.5], [64, 1]]);
    r.do(moveRollNotes(r.song, r.ref.track, notes, QUARTER, 2, r.newId));
    expect(r.heard()).toEqual([[62, 1, 0.5], [66, 1, 1]]);
  });

  it('makes the short key of a chord longer by itself, and all keys as they are written', () => {
    const one = uneven();
    one.r.do(resizeRollNotes(one.r.song, one.r.ref.track, one.notes.filter((n) => n.midi === 60), [1, 8], [1, 16], one.r.newId));
    expect(one.r.heard()).toEqual([[60, 0, 1], [64, 0, 1]]);
    const { r, notes } = uneven();
    r.song = apply(r.song, playAsWritten(r.song, r.ref.track, notes));
    expect(r.heard()).toEqual([[60, 0, 1], [64, 0, 1]]);
  });

  it('strikes notes harder, and takes them away', () => {
    const r = roll();
    const notes = r.add(ZERO, QUARTER, 60);
    r.song = apply(r.song, strikeRollNotes(r.song, r.ref.track, notes, 300));
    expect(rollNotes(r.song, r.song.tracks[r.ref.track])[0].velocity).toBe(127);
    r.song = apply(r.song, removeRollNotes(r.song, r.ref.track, notes));
    expect(r.heard()).toEqual([]);
  });
});

describe('steps', () => {
  const SIXTEENTH: Fraction = [1, 16];
  const strike = (r: ReturnType<typeof roll>, step: number, key: number) => {
    r.song = apply(r.song, toggleStep(r.song, r.ref.track, r.ref.clip, [step, 16], SIXTEENTH, key, 90, r.newId));
  };
  const struck = (r: ReturnType<typeof roll>, bar = 0) =>
    [...stepsOf(r.song, r.song.tracks[r.ref.track], [bar, 1], SIXTEENTH, 16).rows].map(([key, steps]) => [key, [...steps.keys()].sort((a, b) => a - b)]).sort();

  it('strikes a drum on a step, and no longer', () => {
    const r = roll();
    for (const step of [0, 4, 8]) strike(r, step, 36);
    strike(r, 4, 38);
    expect(struck(r)).toEqual([[36, [0, 4, 8]], [38, [4]]]);
    strike(r, 4, 36);
    expect(struck(r)).toEqual([[36, [0, 8]], [38, [4]]]);
  });

  it('shows a pattern in every bar it is played in, and counts what lies between the steps', () => {
    const r = roll();
    strike(r, 0, 36);
    const [first] = placedIn(r.song, r.song.tracks[r.ref.track]);
    r.song = apply(r.song, repeatClip(r.song, { track: r.ref.track, placement: first.placement.id }, 2, r.newId));
    strike(r, 6, 42);
    expect(struck(r, 2)).toEqual([[36, [0]], [42, [6]]]);
    expect(stepsOf(r.song, r.song.tracks[r.ref.track], ZERO, [1, 4], 4).between).toBe(1);
  });
});

describe('notes that go to another track', () => {
  const heard = (song: Song, track: string) =>
    rollNotes(song, song.tracks[track]).map((n) => [n.midi, n.at * 4, n.length * 4]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);

  function two() {
    const newId = counter('h');
    const { song, voices } = songWithTracks(2, 4);
    const [from, to] = voices.map((v) => v.track);
    const add = (track: string, at: Fraction, length: Fraction, midi: number): void => {
      state.song = apply(state.song, addRollNote(state.song, track, at, length, midi, 90, newId).ops);
    };
    const state = { song, from, to, newId, add };
    return state;
  }

  it('leave the rest of their chord behind, and sound at the same time', () => {
    const t = two();
    t.add(t.from, QUARTER, QUARTER, 60);
    t.add(t.from, QUARTER, QUARTER, 76);
    t.add(t.to, ZERO, QUARTER, 48);
    const low = rollNotes(t.song, t.song.tracks[t.from]).filter((n) => n.midi === 60);
    const edit = handRollNotes(t.song, t.from, t.to, low, t.newId);
    const next = apply(t.song, edit.ops);
    expect(heard(next, t.from)).toEqual([[76, 1, 1]]);
    expect(heard(next, t.to)).toEqual([[48, 0, 1], [60, 1, 1]]);
    expect(edit.notes.map((n) => n.midi)).toEqual([60]);
    expect(apply(next, invert(edit.ops))).toEqual(t.song);
  });

  it('keep how they are played, the length of each key too', () => {
    const t = two();
    t.add(t.from, ZERO, QUARTER, 60);
    const [note] = rollNotes(t.song, t.song.tracks[t.from]);
    t.song = apply(t.song, playRollNotes(t.song, t.from, [note], 0.05, 0.1));
    const before = rollNotes(t.song, t.song.tracks[t.from]);
    const next = apply(t.song, handRollNotes(t.song, t.from, t.to, before, t.newId).ops);
    expect(heard(next, t.from)).toEqual([]);
    expect(heard(next, t.to)).toEqual([[60, before[0].at * 4, before[0].length * 4]]);
  });

  it('stay where they are when there is no such track, or it is the same one', () => {
    const t = two();
    t.add(t.from, ZERO, QUARTER, 60);
    const notes = rollNotes(t.song, t.song.tracks[t.from]);
    expect(handRollNotes(t.song, t.from, t.from, notes, t.newId).ops).toEqual([]);
    expect(handRollNotes(t.song, t.from, 'nowhere', notes, t.newId).ops).toEqual([]);
  });
});
