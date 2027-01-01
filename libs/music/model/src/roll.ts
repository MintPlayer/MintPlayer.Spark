import { clipToWrite, placedIn } from './clips';
import type { Edits, NewId } from './edits';
import { collect } from './edits';
import type { Fraction } from './fraction';
import { add, compare, earliest, equals, fraction, latest, nearest, subtract, toNumber, ZERO } from './fraction';
import type { Op } from './ops';
import type { Pitch } from './pitch';
import { fromMidi, lastingAs, toMidi, transpose, withPart } from './pitch';
import { fretOf, withTab } from './tab';
import type { Clip, NoteEvent, Song, Track } from './song';
import { barAt, keyAt } from './song';

// The notes of a track as bars of sound, for a piano roll (docs/mintbeats_PRD.md D50). They are the notes of the staff, where a voice has no two notes at
// once. A roll has no such rule: what overlaps goes to the other voice, or else is written shorter and played at its full length (D3).

/** One pitch of a stored note. */
export interface PitchRef {
  readonly clip: string;
  readonly event: string;
  readonly midi: number;
}

export interface RollNote extends PitchRef {
  readonly placement: string;
  /** As it is played, in whole notes from the start of the song. */
  readonly at: number;
  readonly length: number;
  /** As it is written. */
  readonly written: Fraction;
  readonly velocity: number;
  /** It is played otherwise than it is written. */
  readonly isPlayed: boolean;
}

/** Edits, and the names that the notes they are about have afterwards. */
export interface RollEdit {
  readonly ops: readonly Op[];
  readonly notes: readonly PitchRef[];
}

const NONE: RollEdit = { ops: [], notes: [] };
const SIXTEENTH: Fraction = [1, 16];

export function rollNotes(song: Song, track: Track): readonly RollNote[] {
  return placedIn(song, track).flatMap(({ placement, clip, start, end }) =>
    Object.values(clip.events).flatMap((event): RollNote[] => {
      const written = add(start, event.at);
      if (compare(written, end) >= 0) return [];
      const length = event.played?.length ?? toNumber(subtract(earliest(add(written, event.length), end), written));
      const at = Math.max(0, toNumber(written) + (event.played?.offset ?? 0));
      return event.pitches.map((pitch) => ({
        clip: clip.id, event: event.id, midi: toMidi(pitch), placement: placement.id, at, length: length * (pitch.part ?? 1), written, velocity: event.velocity,
        isPlayed: event.played !== undefined || pitch.part !== undefined,
      }));
    }),
  );
}

/** What is put into a clip: a note or a chord of its own. */
interface Loose {
  readonly id: string;
  readonly staff: number;
  readonly voice: number;
  readonly at: Fraction;
  readonly length: Fraction;
  readonly pitches: readonly Pitch[];
  readonly velocity: number;
  readonly played?: NoteEvent['played'];
  readonly lyrics?: NoteEvent['lyrics'];
}

const end = (r: { readonly at: Fraction; readonly length: Fraction }): Fraction => add(r.at, r.length);

function withPitches(edits: Edits, track: string, clip: string, event: NoteEvent, pitches: readonly Pitch[]): void {
  const added = pitches.filter((p) => !event.pitches.some((q) => toMidi(p) === toMidi(q)));
  if (added.length === 0) return;
  edits.record('event', track, clip, event, { ...event, pitches: [...event.pitches, ...added].sort((a, b) => toMidi(a) - toMidi(b)) });
}

/** Puts a note among the others without taking any of them away. The name it has then; null when there is no room for it to be written. */
function put(edits: Edits, track: string, clip: string, note: Loose): string | null {
  const stop = edits.reach(track, clip, end(note));
  if (compare(stop, note.at) <= 0) return null;
  const length = subtract(stop, note.at);
  const state = (): Clip => edits.clip(track, clip);
  const onStaff = Object.values(state().events).filter((e) => e.staff === note.staff);
  const twin = onStaff.find((e) => equals(e.at, note.at) && equals(e.length, length) && e.played === undefined && note.played === undefined);
  if (twin !== undefined) {
    withPitches(edits, track, clip, twin, note.pitches);
    return twin.id;
  }

  const { id, staff, at, pitches, velocity, played, lyrics } = note;
  const write = (voice: number, written: Fraction, sounds: NoteEvent['played']): string => {
    edits.record('event', track, clip, null, { id, staff, voice, at, length: written, pitches, velocity, ...(sounds === undefined ? {} : { played: sounds }), ...(lyrics === undefined ? {} : { lyrics }) });
    return id;
  };
  const tuplets = Object.values(state().tuplets).filter((t) => t.staff === staff);
  const overlaps = (r: { readonly at: Fraction; readonly length: Fraction }): boolean => compare(r.at, stop) < 0 && compare(end(r), at) > 0;
  const voices = [note.voice, 1 - note.voice];
  for (const voice of voices) if (![...onStaff, ...tuplets].some((r) => r.voice === voice && overlaps(r))) return write(voice, length, played);

  for (const voice of voices) {
    const own = onStaff.filter((e) => e.voice === voice);
    if (own.some((e) => equals(e.at, at)) || tuplets.some((t) => t.voice === voice && compare(t.at, at) <= 0 && compare(end(t), at) > 0)) continue;
    // The one that still sounds here is written up to here, and goes on sounding.
    const before = own.find((e) => compare(e.at, at) < 0 && compare(end(e), at) > 0);
    if (before !== undefined) {
      const sounds = before.played ?? { offset: 0, length: toNumber(before.length) };
      edits.record('event', track, clip, before, { ...before, length: subtract(at, before.at), played: sounds });
    }
    const next = [...own, ...tuplets.filter((t) => t.voice === voice)].filter((r) => compare(r.at, at) > 0);
    const room = next.reduce((first, r) => earliest(first, r.at), stop);
    return write(voice, subtract(room, at), compare(room, stop) < 0 ? (played ?? { offset: 0, length: toNumber(length) }) : played);
  }
  // Two voices already begin here. A chord has one length.
  const there = onStaff.find((e) => equals(e.at, at));
  if (there === undefined) return null;
  withPitches(edits, track, clip, there, pitches);
  return there.id;
}

interface Taken {
  readonly event: NoteEvent;
  readonly pitches: readonly Pitch[];
  /** All its pitches: it keeps its name. */
  readonly isWhole: boolean;
}

/** The note as it goes elsewhere: when only a part of its chord does, its words stay with the rest. */
function sungOnce({ event, isWhole }: Taken): NoteEvent {
  if (isWhole || event.lyrics === undefined) return event;
  const { lyrics: _lyrics, ...rest } = event;
  return rest;
}

const byClip = (notes: readonly PitchRef[]): ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<number>>> => {
  const clips = new Map<string, Map<string, Set<number>>>();
  for (const { clip, event, midi } of notes) {
    const events = clips.get(clip) ?? new Map<string, Set<number>>();
    clips.set(clip, events);
    events.set(event, (events.get(event) ?? new Set()).add(midi));
  }
  return clips;
};

/** The chosen pitches of a clip, by note, in the order in which they start. */
function chosen(edits: Edits, track: string, clip: string, events: ReadonlyMap<string, ReadonlySet<number>>): readonly Taken[] {
  const all = edits.song.tracks[track]?.clips[clip]?.events ?? {};
  return [...events]
    .flatMap(([id, keys]): Taken[] => {
      const event = all[id] as NoteEvent | undefined;
      const pitches = event?.pitches.filter((p) => keys.has(toMidi(p))) ?? [];
      return event === undefined || pitches.length === 0 ? [] : [{ event, pitches, isWhole: pitches.length === event.pitches.length }];
    })
    .sort((a, b) => compare(a.event.at, b.event.at));
}

/** Takes pitches out. Slurs hold on to a note that is only put elsewhere, so they are given back by `rejoin`. */
function takeOut(edits: Edits, track: string, clip: string, taken: readonly Taken[]): () => void {
  const slurs = Object.values(edits.clip(track, clip).slurs);
  for (const { event, pitches, isWhole } of taken) {
    if (isWhole) edits.dropEvent(track, clip, event);
    else edits.record('event', track, clip, event, { ...event, pitches: event.pitches.filter((p) => !pitches.includes(p)) });
  }
  return () => {
    const now = edits.clip(track, clip);
    for (const slur of slurs) {
      const [from, to] = [now.events[slur.from] as NoteEvent | undefined, now.events[slur.to] as NoteEvent | undefined];
      if (now.slurs[slur.id] === undefined && from !== undefined && to !== undefined && compare(from.at, to.at) < 0) edits.record('slur', track, clip, null, slur);
    }
  };
}

const refsOf = (clip: string, event: string, pitches: readonly Pitch[]): PitchRef[] => pitches.map((p) => ({ clip, event, midi: toMidi(p) }));

/** Makes edits, with the names of what they are about. */
function rolled(song: Song, make: (edits: Edits, notes: PitchRef[]) => void): RollEdit {
  const notes: PitchRef[] = [];
  const ops = collect(song, (edits) => make(edits, notes));
  return { ops, notes };
}

/** The staff of a piano that a new note goes to. */
const staffOf = (track: Track, midi: number): number => (track.clefs.length > 1 && midi < 60 ? 1 : 0);

/** A new note at a time of the song. */
export function addRollNote(song: Song, track: string, time: Fraction, length: Fraction, midi: number, velocity: number, newId: NewId): RollEdit {
  const place = clipToWrite(song, track, time, newId);
  if (place === null) return NONE;
  return rolled(song, (edits, notes) => {
    for (const op of place.ops) edits.push(op);
    const pitch = fromMidi(midi, keyAt(song, barAt(song, time)).fifths);
    const staff = staffOf(song.tracks[track], midi);
    const id = put(edits, track, place.clip, { id: newId(), staff, voice: 0, at: subtract(time, place.start), length, pitches: [pitch], velocity });
    if (id !== null) notes.push({ clip: place.clip, event: id, midi });
  });
}

/** A place that can be written without a tuplet: notes that leave one go to the nearest sixteenth. */
const plain = (time: Fraction): Fraction => ((time[1] & (time[1] - 1)) === 0 ? time : nearest(toNumber(time), SIXTEENTH));

/** Moves notes in time and pitch. They stay inside their clip. */
export function moveRollNotes(song: Song, track: string, refs: readonly PitchRef[], by: Fraction, semitones: number, newId: NewId): RollEdit {
  return rolled(song, (edits, notes) => {
    const { tab } = song.tracks[track];
    const midis = refs.map((r) => r.midi);
    const up = Math.max(-Math.min(...midis), Math.min(127 - Math.max(...midis), semitones));
    for (const [clip, events] of byClip(refs)) {
      const taken = chosen(edits, track, clip, events);
      if (taken.length === 0) continue;
      const start = Object.values(song.tracks[track].placements).find((p) => p.clip === clip)?.at ?? ZERO;
      const raised = ({ event, pitches }: Taken): readonly Pitch[] => {
        const { fifths } = keyAt(song, Math.min(song.bars - 1, barAt(song, add(start, event.at))));
        return up === 0 ? pitches : pitches.map((p) => {
          const higher = transpose(p, up, fifths);
          const stays = tab !== null && p.string !== undefined && fretOf(tab, p.string, toMidi(higher)) !== null;
          return withTab(lastingAs(higher, p), { string: stays ? p.string : null, technique: p.technique ?? null });
        });
      };
      const { length } = edits.clip(track, clip);
      let move = by;
      if (compare(add(taken[0].event.at, move), ZERO) < 0) move = subtract(ZERO, taken[0].event.at);
      const last = taken[taken.length - 1].event;
      if (length !== null && compare(add(last.at, move), length) >= 0) move = latest(ZERO, plain(subtract(subtract(length, SIXTEENTH), last.at)));
      // In its own place a chord that is raised as a whole stays what it is.
      if (move[0] === 0 && taken.every((t) => t.isWhole)) {
        for (const each of taken) {
          const pitches = raised(each);
          if (up !== 0) edits.record('event', track, clip, each.event, { ...each.event, pitches });
          notes.push(...refsOf(clip, each.event.id, pitches));
        }
        continue;
      }
      const rejoin = takeOut(edits, track, clip, taken);
      for (const each of taken) {
        const { isWhole } = each;
        const event = sungOnce(each);
        const pitches = raised(each);
        const id = put(edits, track, clip, {
          ...event, id: isWhole ? event.id : newId(), at: move[0] === 0 ? event.at : plain(add(event.at, move)), length: move[0] === 0 ? event.length : longEnough(event.length), pitches,
        });
        if (id !== null) notes.push(...refsOf(clip, id, pitches));
      }
      rejoin();
    }
  });
}

/** A length that can be written without a tuplet. */
function longEnough(length: Fraction): Fraction {
  const result = plain(length);
  return result[0] > 0 ? result : SIXTEENTH;
}

/** Makes notes longer or shorter, by how they are written, and by as much how they are played. */
export function resizeRollNotes(song: Song, track: string, refs: readonly PitchRef[], by: Fraction, least: Fraction, newId: NewId): RollEdit {
  return rolled(song, (edits, notes) => {
    for (const [clip, events] of byClip(refs)) {
      const taken = chosen(edits, track, clip, events);
      if (taken.length === 0) continue;
      const rejoin = takeOut(edits, track, clip, taken);
      for (const each of taken) {
        const { isWhole } = each;
        const event = sungOnce(each);
        // The one that lasts longest of what is taken makes the length of the new note.
        const most = Math.max(...each.pitches.map((p) => p.part ?? 1));
        const pitches = each.pitches.map((p) => withPart(p, (p.part ?? 1) / most));
        // A note that is played longer than it is written has the length that is heard.
        const heard = (event.played?.length ?? toNumber(event.length)) * most;
        const sounds = event.played === undefined && most === 1 ? event.length : latest(fraction(1, 64), nearest(heard, fraction(1, 64)));
        const wanted = plain(add(sounds, by));
        const length = compare(wanted, least) < 0 ? least : wanted;
        const offset = event.played?.offset ?? 0;
        const { played: _played, ...written } = event;
        const played = offset === 0 ? {} : { played: { offset, length: toNumber(length) } };
        const id = put(edits, track, clip, { ...written, ...played, id: isWhole ? event.id : newId(), length, pitches });
        if (id !== null) notes.push(...refsOf(clip, id, pitches));
      }
      rejoin();
    }
  });
}

export const removeRollNotes = (song: Song, track: string, refs: readonly PitchRef[]): readonly Op[] =>
  collect(song, (edits) => {
    for (const [clip, events] of byClip(refs)) if (edits.song.tracks[track]?.clips[clip] !== undefined) takeOut(edits, track, clip, chosen(edits, track, clip, events));
  });

/**
 * Gives notes to another track, where they sound at the same time. A clip that is played in more places gives them in each of those. What finds no
 * room there stays where it is.
 */
export function handRollNotes(song: Song, from: string, to: string, refs: readonly PitchRef[], newId: NewId): RollEdit {
  const [source, target] = [song.tracks[from] as Track | undefined, song.tracks[to] as Track | undefined];
  if (source === undefined || target === undefined || from === to) return NONE;
  return rolled(song, (edits, notes) => {
    const places = placedIn(song, source);
    for (const [clip, events] of byClip(refs)) {
      const own = places.filter((p) => p.clip.id === clip);
      const gone: Taken[] = [];
      for (const each of own.length === 0 ? [] : chosen(edits, from, clip, events)) {
        const { lyrics: _lyrics, ...event } = each.event;
        const left: Pitch[] = [];
        // The strings of the one instrument say nothing about the other, and a piano has a staff for the low ones.
        for (const pitch of each.pitches) {
          const loose = withTab(pitch, { string: null, technique: null });
          let isGiven = false;
          for (const { start, end: stop } of own) {
            const time = add(start, event.at);
            if (compare(time, stop) >= 0) continue;
            const place = clipToWrite(edits.song, to, time, newId);
            if (place === null) continue;
            for (const op of place.ops) edits.push(op);
            const id = put(edits, to, place.clip, { ...event, id: newId(), staff: staffOf(target, toMidi(pitch)), voice: 0, at: subtract(time, place.start), pitches: [loose] });
            if (id === null) continue;
            isGiven = true;
            notes.push({ clip: place.clip, event: id, midi: toMidi(pitch) });
          }
          if (isGiven) left.push(pitch);
        }
        if (left.length > 0) gone.push({ event: each.event, pitches: left, isWhole: left.length === each.event.pitches.length });
      }
      takeOut(edits, from, clip, gone);
    }
  });
}

const changeRollNotes = (song: Song, track: string, refs: readonly PitchRef[], change: (event: NoteEvent) => NoteEvent): readonly Op[] =>
  collect(song, (edits) => {
    for (const [clip, events] of byClip(refs)) {
      for (const { event } of chosen(edits, track, clip, events)) {
        const next = change(event);
        if (next !== event) edits.record('event', track, clip, event, next);
      }
    }
  });

/** Plays notes a little earlier, later, longer or shorter, in whole notes. The staff stays as it is (D3). */
export const playRollNotes = (song: Song, track: string, refs: readonly PitchRef[], offset: number, longer: number): readonly Op[] =>
  changeRollNotes(song, track, refs, (event) => {
    const now = event.played ?? { offset: 0, length: toNumber(event.length) };
    const early = -toNumber(event.at);
    return { ...event, played: { offset: Math.max(early, now.offset + offset), length: Math.max(1 / 256, now.length + longer) } };
  });

/** Plays notes as they are written, a chord with all its keys. */
export const playAsWritten = (song: Song, track: string, refs: readonly PitchRef[]): readonly Op[] =>
  changeRollNotes(song, track, refs, (event) => {
    if (event.played === undefined && event.pitches.every((p) => p.part === undefined)) return event;
    const { played: _played, ...written } = event;
    return { ...written, pitches: event.pitches.map((p) => withPart(p, 1)) };
  });

/** How hard notes are struck, 1 to 127. A chord is struck as one. */
export const strikeRollNotes = (song: Song, track: string, refs: readonly PitchRef[], velocity: number): readonly Op[] =>
  changeRollNotes(song, track, refs, (event) => {
    const next = Math.min(127, Math.max(1, Math.round(velocity)));
    return next === event.velocity ? event : { ...event, velocity: next };
  });
