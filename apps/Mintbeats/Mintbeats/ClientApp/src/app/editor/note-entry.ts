import type { Clip, Fraction, NewId, Op, Pitch, Song, Track, Tuplet, VoiceRef } from '@mintplayer/music-model';
import {
  add, apply, barAt, barLength, barStart, beatLength, clipToWrite, compare, earliest, enterNote, equals, fraction, fromMidi, keyAlter, keyAt, makeTuplet,
  meterAt, multiply, placedAt, placedIn, subtract, toDiatonic, ZERO,
} from '@mintplayer/music-model';
import { diatonicAt, drumAtStep, toSounding, toWritten, writtenFifths } from '@mintplayer/music-notation';

// Writing notes (docs/mintbeats_PRD.md D13, D14): the length is chosen first and stays, then come the pitches. No page here: what a click, a letter or a
// key of the piano does to the song.

/** What the next note is like. */
export interface Pen {
  /** 1 is a whole note, 4 a quarter, 32 the shortest. */
  readonly value: number;
  readonly dots: 0 | 1 | 2;
  /** Three in the time of two. */
  readonly triplet: boolean;
  /** Null: as the key and the bar have it. */
  readonly alter: number | null;
  /** 0 or 1: the upper and the lower voice. */
  readonly voice: number;
  /** Adds to the note that is there, instead of writing over it. */
  readonly chord: boolean;
}

export const VALUES = [1, 2, 4, 8, 16, 32] as const;
export const NEW_PEN: Pen = { value: 4, dots: 0, triplet: false, alter: null, voice: 0, chord: false };

/** Where writing goes on: a place in one staff of a track. */
export interface Caret {
  readonly track: string;
  readonly staff: number;
  /** On the tab of the track: the string, from 1, the highest one. */
  readonly string?: number | null;
  /** From the start of the song. */
  readonly time: Fraction;
}

export interface Written {
  readonly ops: readonly Op[];
  /** Where the next note comes. */
  readonly next: Fraction;
}

export function penLength({ value, dots }: Pick<Pen, 'value' | 'dots'>): Fraction {
  return fraction((1 << (dots + 1)) - 1, value * (1 << dots));
}

/** The grid that a click falls on: the length itself, but no coarser than a beat. */
export function gridOf(pen: Pen, song: Song, bar: number): Fraction {
  const length = fraction(1, pen.value);
  const beat = beatLength(meterAt(song, bar));
  return compare(length, beat) < 0 ? length : beat;
}

/** Where in the song a clip begins: the place of it that is played at `near`, or else its first one. */
export function startOf(song: Song, track: Track, clip: string, near: Fraction | null): Fraction {
  const there = near === null ? null : placedAt(song, track, near);
  return (there?.clip.id === clip ? there : placedIn(song, track).find((p) => p.clip.id === clip))?.start ?? ZERO;
}

const covers = (span: { readonly at: Fraction; readonly length: Fraction }, time: Fraction): boolean =>
  compare(span.at, time) <= 0 && compare(time, add(span.at, span.length)) < 0;

export const tupletAt = (clip: Clip, staff: number, voice: number, time: Fraction): Tuplet | null =>
  Object.values(clip.tuplets).find((t) => t.staff === staff && t.voice === voice && covers(t, time)) ?? null;

/** Writes pitches (as they sound) at a place; without pitches a rest, which clears what is there. Null when nothing can be written there. */
export function write(song: Song, { track, staff, time }: Caret, pen: Pen, pitches: readonly Pitch[], newId: NewId): Written | null {
  const place = clipToWrite(song, track, time, newId);
  if (place === null) return null;
  // Where no clip is there is nothing to clear.
  if (pitches.length === 0 && place.ops.length > 0) return { ops: [], next: add(time, penLength(pen)) };
  const { start } = place;
  const there = apply(song, place.ops);
  const clip = there.tracks[track].clips[place.clip];
  const ref: VoiceRef = { track, clip: clip.id, staff, voice: pen.voice };
  const at = subtract(time, start);
  const full = penLength(pen);

  let ops: readonly Op[] = place.ops;
  let tuplet = tupletAt(clip, staff, pen.voice, at);
  if (tuplet === null && pen.triplet) {
    const whole = multiply(full, fraction(2));
    ops = [...ops, ...makeTuplet(there, ref, at, whole, 3, 2, newId)];
    tuplet = { id: '', staff, voice: pen.voice, at, length: whole, actual: 3, normal: 2 };
  }
  let length = full;
  if (tuplet !== null) {
    length = multiply(full, fraction(tuplet.normal, tuplet.actual));
    const end = add(tuplet.at, tuplet.length);
    // A note does not reach out of its tuplet.
    if (compare(add(at, length), end) > 0) length = subtract(end, at);
  }

  const next = add(time, length);
  const begun = apply(song, ops);
  if (pitches.length === 0) return { ops: [...ops, ...clear(begun, ref, at, length)], next };
  const note = enterNote(begun, ref, { at, length, pitches }, newId, pen.chord);
  // In a chord the note that was there keeps its length, and one that reaches the end of its clip is cut there. Writing goes on after it.
  const events = Object.values(apply(begun, note).tracks[track].clips[clip.id].events);
  const written = events.find((e) => e.staff === staff && e.voice === pen.voice && equals(e.at, at));
  return { ops: [...ops, ...note], next: written === undefined ? next : add(time, written.length) };
}

/** A rest: a note that is written and taken away again leaves the room it made. */
function clear(song: Song, ref: VoiceRef, at: Fraction, length: Fraction): readonly Op[] {
  const ids = ['rest'];
  const made = enterNote(song, ref, { at, length, pitches: [{ step: 0, alter: 0, octave: 4 }] }, () => ids[0]);
  return made.filter((op) => !(op.type === 'record' && op.kind === 'event' && op.id === ids[0]));
}

/** The pitch, as it sounds, for a letter: 0 is C, 6 is B. It comes as near as it can to `near`, the note before it. */
export function pitchOfLetter(song: Song, { track, staff, time }: Caret, step: number, alter: number | null, near: Pitch | null): Pitch {
  const owner = song.tracks[track];
  const clef = owner.clefs[staff];
  const fifths = keyAt(song, barAt(song, time)).fifths;
  const middle = near === null ? diatonicAt(4, clef) : toDiatonic(clef === 'percussion' ? near : toWritten(near, owner.transpose, fifths));
  const octave = Math.round((middle - step) / 7);
  const written: Pitch = { step, octave, alter: alter ?? keyAlter(step, writtenFifths(fifths, owner.transpose)) };
  if (clef !== 'percussion') return toSounding(written, owner.transpose, fifths);
  const place = octave * 7 + step - diatonicAt(0, clef);
  const drum = drumAtStep(place) ?? drumAtStep(place - 7) ?? drumAtStep(place + 7);
  return fromMidi(drum?.key ?? 38);
}

/** A pitch from the staff with the accidental the user chose. */
export function altered(song: Song, track: string, bar: number, written: Pitch, sounding: Pitch, alter: number | null): Pitch {
  const owner = song.tracks[track];
  if (alter === null || owner.clefs.includes('percussion')) return sounding;
  return toSounding({ ...written, alter }, owner.transpose, keyAt(song, bar).fifths);
}

/** The place one step further or back: the next note or rest boundary of the voice, or else the next beat. */
export function stepCaret(song: Song, caret: Caret, voice: number, direction: 1 | -1): Fraction {
  const owner = song.tracks[caret.track];
  const end = barStart(song, song.bars);
  const times: Fraction[] = [ZERO, end];
  const bar = barAt(song, caret.time);
  // A bar around it is enough: every bar has its beats.
  for (let b = Math.max(0, bar - 1); b <= Math.min(song.bars - 1, bar + 1); b++) {
    const from = barStart(song, b);
    const beat = beatLength(meterAt(song, b));
    for (let t = from; compare(t, add(from, barLength(meterAt(song, b)))) < 0; t = add(t, beat)) times.push(t);
  }
  const inside: { readonly from: Fraction; readonly to: Fraction }[] = [];
  for (const { clip, start, end: stop } of placedIn(song, owner)) {
    for (const event of Object.values(clip.events)) {
      if (event.staff !== caret.staff || event.voice !== voice) continue;
      const from = add(start, event.at);
      const to = earliest(add(from, event.length), stop);
      if (compare(from, to) >= 0) continue;
      times.push(from, to);
      inside.push({ from, to });
    }
  }
  // Within a long note there is nowhere to stop.
  const open = times.filter((t) => !inside.some(({ from, to }) => compare(t, from) > 0 && compare(t, to) < 0));
  if (direction === 1) return open.filter((t) => compare(t, caret.time) > 0).sort(compare)[0] ?? end;
  return open.filter((t) => compare(t, caret.time) < 0).sort(compare).at(-1) ?? ZERO;
}

/** The note that starts or sounds at a place. */
export function eventAt(song: Song, { track, staff, time }: Caret, voice: number): { readonly clip: string; readonly event: string } | null {
  const owner = song.tracks[track] as Track | undefined;
  const place = owner === undefined ? null : placedAt(song, owner, time);
  if (place === null) return null;
  const at = subtract(time, place.start);
  const event = Object.values(place.clip.events).find((e) => e.staff === staff && e.voice === voice && covers(e, at));
  return event === undefined ? null : { clip: place.clip.id, event: event.id };
}
