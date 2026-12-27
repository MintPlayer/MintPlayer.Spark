import type { NewId, VoiceRef } from './edits';
import { addTrack, enterNote } from './commands';
import type { Fraction } from './fraction';
import { fraction } from './fraction';
import type { Op } from './ops';
import { apply } from './ops';
import type { Pitch } from './pitch';
import { fromMidi } from './pitch';
import type { Clip, Song } from './song';
import { emptySong } from './song';
import type { TrackTab } from './tab';
import { GUITAR } from './tab';

// For the specs of this library and of those built on it.

export function counter(prefix = 'n'): NewId {
  let next = 0;
  return () => `${prefix}${++next}`;
}

/** The same row of numbers for the same seed, from 0 up to 1. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const C4: Pitch = { step: 0, alter: 0, octave: 4 };

/** A song with as many empty piano tracks, and the first voice of each. */
export function songWithTracks(count: number, bars = 4, newId: NewId = counter('t')): { readonly song: Song; readonly voices: readonly VoiceRef[] } {
  let song = emptySong(bars);
  const voices: VoiceRef[] = [];
  for (let i = 0; i < count; i++) {
    const ops = addTrack(
      song,
      { name: `Track ${i + 1}`, instrument: 'piano', clefs: ['treble', 'bass'], transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false },
      newId,
    );
    song = apply(song, ops);
    const [added, clip] = ops as readonly Extract<Op, { track: string }>[];
    voices.push({ track: added.track, clip: (clip as { id: string }).id, staff: 0, voice: 0 });
  }
  return { song, voices };
}

export const clipOf = (song: Song, ref: VoiceRef): Clip => song.tracks[ref.track].clips[ref.clip];

/** Writes notes one after another from the start, each [length, pitch] or a rest. */
export function withNotes(song: Song, ref: VoiceRef, notes: readonly (readonly [Fraction, Fraction, Pitch?])[], newId: NewId): Song {
  return notes.reduce((s, [at, length, pitch]) => apply(s, enterNote(s, ref, { at, length, pitches: [pitch ?? C4] }, newId)), song);
}

/** Quarter notes and chords on a track with strings, one after another from the start; keys or pitches. The ids of the notes come in that order. */
export function guitarSong(
  chords: readonly (readonly (number | Pitch)[])[],
  tab: TrackTab = { tuning: GUITAR, capo: 0, view: 'both' },
  instrument = 'guitar',
): { readonly song: Song; readonly ref: VoiceRef; readonly events: readonly string[] } {
  const newId = counter('g');
  const empty = emptySong(Math.max(1, Math.ceil(chords.length / 4)));
  const ops = addTrack(empty, { name: 'Guitar', instrument, clefs: ['treble'], transpose: 0, volume: 0.8, pan: 0, mute: false, solo: false, tab }, newId);
  const [added, clip] = ops as readonly Extract<Op, { track: string }>[];
  const ref: VoiceRef = { track: added.track, clip: (clip as { id: string }).id, staff: 0, voice: 0 };
  let song = apply(empty, ops);
  const events = chords.map((chord, i) => {
    let name = '';
    const pitches = chord.map((p) => (typeof p === 'number' ? fromMidi(p) : p));
    song = apply(song, enterNote(song, ref, { at: fraction(i, 4), length: [1, 4], pitches }, () => (name = newId())));
    return name;
  });
  return { song, ref, events };
}
