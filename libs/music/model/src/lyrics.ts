import type { PlacementRef } from './clips';
import { placedIn } from './clips';
import { collect } from './edits';
import type { Fraction } from './fraction';
import { add, compare } from './fraction';
import type { Op } from './ops';
import type { NoteEvent, Placement, Song, Syllable, Track } from './song';

// The words under the notes (docs/mintbeats_PRD.md D72). Each syllable belongs to the note on which it is sung, so words move, are copied and are
// undone with their notes.

export const MAX_VERSES = 9;
/** Characters in one syllable. */
export const MAX_SYLLABLE = 64;

/** A note that can carry a syllable. */
export interface Sung {
  /** From the start of the song. */
  readonly at: Fraction;
  readonly clip: string;
  readonly event: NoteEvent;
}

/** How a syllable goes on: to the next syllable of its word, or held over the notes that follow. */
export type Join = 'none' | 'hyphen' | 'extend';

export const syllableOf = (event: NoteEvent, verse: number): Syllable | null => event.lyrics?.find((s) => s.verse === verse) ?? null;

/** The notes of one voice in the order in which they are written. A clip that is placed more than once counts where it comes first. */
export function sungNotes(song: Song, track: string, staff: number, voice: number): readonly Sung[] {
  const owner = song.tracks[track] as Track | undefined;
  if (owner === undefined) return [];
  const seen = new Set<string>();
  return placedIn(song, owner).flatMap(({ clip, start }) => {
    if (seen.has(clip.id)) return [];
    seen.add(clip.id);
    return Object.values(clip.events)
      .filter((e) => Math.min(e.staff, owner.clefs.length - 1) === staff && e.voice === voice)
      .sort((a, b) => compare(a.at, b.at))
      .map((event) => ({ at: add(start, event.at), clip: clip.id, event }));
  });
}

/** Text as it is kept: one form for each letter with its accent, and no more than fits. */
const clean = (text: string): string => [...text.normalize('NFC').replace(/\s+/g, ' ').trim()].slice(0, MAX_SYLLABLE).join('');

/** The note with another syllable in this verse; without any when there is no text. */
export function withSyllable(event: NoteEvent, verse: number, text: string, join: Join): NoteEvent {
  const { lyrics = [], ...rest } = event;
  const others = lyrics.filter((s) => s.verse !== verse);
  const kept = clean(text);
  const own: Syllable[] =
    kept === '' ? [] : [{ verse, text: kept, ...(join === 'hyphen' ? { hyphen: true } : {}), ...(join === 'extend' ? { extend: true } : {}) }];
  const next = [...others, ...own].sort((a, b) => a.verse - b.verse);
  return next.length === 0 ? rest : { ...rest, lyrics: next };
}

const isSameSyllable = (a: Syllable | null, b: Syllable | null): boolean =>
  a === b || (a !== null && b !== null && a.text === b.text && a.hyphen === b.hyphen && a.extend === b.extend);

const joinOf = (syllable: Syllable | null): Join => (syllable?.hyphen === true ? 'hyphen' : syllable?.extend === true ? 'extend' : 'none');

/** Writes the syllable of one note. Without `join`, it goes on as it did. */
export function setSyllable(song: Song, track: string, place: { readonly clip: string; readonly event: string }, verse: number, text: string, join?: Join): readonly Op[] {
  return collect(song, (edits) => {
    const event = edits.clip(track, place.clip).events[place.event] as NoteEvent | undefined;
    if (event === undefined) return;
    const there = syllableOf(event, verse);
    const next = withSyllable(event, verse, text, join ?? joinOf(there));
    if (!isSameSyllable(there, syllableOf(next, verse))) edits.record('event', track, place.clip, event, next);
  });
}

/** What one note gets of a text: a syllable, or null when the one before it is held or the note is passed over. */
interface Portion {
  readonly text: string;
  readonly join: Join;
}

/**
 * Cuts a text into syllables: at spaces, and at hyphens inside a word. `_` holds the syllable for one note more, `*` leaves a note out, and `~` is a
 * space inside a syllable, as in the ABC notation.
 */
export function syllablesOf(text: string): readonly (Portion | null)[] {
  const portions: (Portion | null)[] = [];
  for (const word of text.normalize('NFC').split(/\s+/)) {
    // A dash between two words, and a bar line, are not sung.
    if (word === '' || /^[-\u2013\u2014|]+$/.test(word)) continue;
    let letters = '';
    /** Whether a syllable of this word is there to be held. */
    let last = -1;
    const end = (join: Join): void => {
      if (letters !== '') last = portions.push({ text: letters.replaceAll('~', ' '), join }) - 1;
      else portions.push(null);
      letters = '';
    };
    for (const character of word) {
      if (character === '-') end('hyphen');
      else if (character === '*') {
        if (letters !== '') end('none');
        portions.push(null);
      } else if (character === '_') {
        if (letters !== '') end('extend');
        const held = portions[last];
        if (held) portions[last] = { ...held, join: 'extend' };
        portions.push(null);
      } else letters += character;
    }
    if (letters !== '') end('none');
  }
  return portions;
}

/** Spreads a text over the notes from `from` on, a syllable each. `left`: how many of them found no note any more. */
export function writeWords(song: Song, track: string, notes: readonly Sung[], from: number, verse: number, text: string): { readonly ops: readonly Op[]; readonly next: number; readonly left: number } {
  const portions = syllablesOf(text);
  const count = Math.max(0, Math.min(portions.length, notes.length - from));
  const ops = collect(song, (edits) => {
    for (let i = 0; i < count; i++) {
      const { clip, event } = notes[from + i];
      const portion = portions[i];
      const next = withSyllable(event, verse, portion?.text ?? '', portion?.join ?? 'none');
      if (!isSameSyllable(syllableOf(event, verse), syllableOf(next, verse))) edits.record('event', track, clip, event, next);
    }
  });
  return { ops, next: from + count, left: portions.slice(count).filter((p) => p !== null).length };
}

/** The one verse that is written and sung in this place of a clip; null for all of them. */
export function setPlacedVerse(song: Song, ref: PlacementRef, verse: number | null): readonly Op[] {
  const placement = song.tracks[ref.track]?.placements[ref.placement] as Placement | undefined;
  if (placement === undefined || (placement.verse ?? null) === verse) return [];
  const { verse: _verse, ...rest } = placement;
  return collect(song, (edits) => edits.place(ref.track, placement, verse === null ? rest : { ...rest, verse }));
}

/** The verses that have words anywhere in the song, from low to high. */
export function versesOf(song: Song): readonly number[] {
  const verses = new Set<number>();
  for (const track of Object.values(song.tracks))
    for (const clip of Object.values(track.clips)) for (const event of Object.values(clip.events)) for (const { verse } of event.lyrics ?? []) verses.add(verse);
  return [...verses].sort((a, b) => a - b);
}
