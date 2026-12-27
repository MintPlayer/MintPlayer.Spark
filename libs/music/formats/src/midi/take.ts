import type { Fraction, NewId, Op, Song, Track } from '@mintplayer/music-model';
import { add, addNotes, addTrack, apply, barAt, barStart, compare, fromMidi, isolate, keyAt, placedAt, placedIn, subtract, trackProps, ZERO } from '@mintplayer/music-model';
import { buildStaff } from '../build';
import type { DraftNote, DraftStaff } from '../draft';
import { Tally } from '../report';
import { fromTicks, QUARTER, WHOLE } from '../ticks';
import type { Grid, Placed } from './quantise';
import { quantise } from './quantise';
import { spell } from './spell';

// What was played on a keyboard, as notes in a song (docs/mintbeats_PRD.md D70). It goes the way of an imported MIDI file, and each note also keeps how it
// was played, so that the song sounds as it was played and reads as it was meant.

/** A key that was pressed, in quarter notes from the bar in which the recording began. */
export interface PlayedKey {
  readonly key: number;
  readonly velocity: number;
  readonly from: number;
  /** When the key was let go: what is written. */
  readonly to: number;
  /** When its sound ended: later than `to` under the pedal. */
  readonly until: number;
}

/** What is played without much care is best read in 16ths. */
export const TAKE_GRID: Grid = { value: 16, triplets: true };

const MIDDLE_C = 60;
/** A key that is pressed longer than this before the first bar was not meant for it. */
const EARLY = QUARTER / 2;
/** Lengths of a chord's keys that differ by less than this are one length. */
const ALIKE = 1.6;

interface Raw {
  readonly key: PlayedKey;
  readonly tick: number;
  readonly duration: number;
}

const middleOf = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1];

/** Keys that go down nearly together are one chord: they get one start, and one length when theirs are alike. */
function gatherChords(notes: readonly Raw[], near: number): readonly Raw[] {
  const gathered: Raw[] = [];
  for (let first = 0, past = 0; first < notes.length; first = past) {
    while (past < notes.length && notes[past].tick - notes[first].tick < near) past++;
    const chord = notes.slice(first, past);
    const tick = middleOf(chord.map((n) => n.tick));
    const length = middleOf(chord.map((n) => n.duration));
    for (const note of chord) {
      const isAlike = note.duration < length * ALIKE && note.duration > length / ALIKE;
      gathered.push({ ...note, tick, duration: isAlike ? length : note.duration });
    }
  }
  return gathered;
}

/** A key can't be down twice, so a note ends at the latest where the next one of its key begins. */
function endAtNext(notes: readonly Raw[], placed: readonly Placed[]): readonly Placed[] {
  const next = new Map<number, number>();
  const ended = [...placed];
  for (let i = notes.length - 1; i >= 0; i--) {
    const { at, length } = placed[i];
    const after = next.get(notes[i].key.key);
    if (after !== undefined && after > at) ended[i] = { at, length: Math.min(length, after - at) };
    next.set(notes[i].key.key, at);
  }
  return ended;
}

/** Whether a stretch of a track has nothing in it, so that nothing is lost when notes are put there: null when it has. */
function roomIn(song: Song, track: Track, from: Fraction, to: Fraction): 'inside' | 'new' | null {
  const there = placedIn(song, track).filter((p) => compare(p.start, to) < 0 && compare(p.end, from) > 0);
  if (there.length === 0) return 'new';
  const [only] = there;
  if (there.length > 1 || only.uses > 1 || only.clip.audio !== undefined) return null;
  const isOpen = only.clip.length === null;
  if (compare(only.start, from) > 0 || (!isOpen && compare(only.end, to) < 0)) return null;
  const isInTheWay = (r: { readonly at: Fraction; readonly length: Fraction }) => {
    const start = add(only.start, r.at);
    return compare(start, to) < 0 && compare(add(start, r.length), from) > 0;
  };
  return [...Object.values(only.clip.events), ...Object.values(only.clip.tuplets)].some(isInTheWay) ? null : 'inside';
}

export interface PlacedTake {
  readonly ops: readonly Op[];
  /** Where the notes went: the track itself, or a new one below it when that already had notes there. */
  readonly track: string;
  readonly isNewTrack: boolean;
  readonly notes: number;
}

/** Puts what was played in the song from the bar that begins at `at`. It never writes over notes. Null when nothing was played. */
export function placeTake(song: Song, trackId: string, at: Fraction, keys: readonly PlayedKey[], newId: NewId, grid: Grid = TAKE_GRID): PlacedTake | null {
  const track = song.tracks[trackId] as Track | undefined;
  const step = WHOLE / grid.value;
  const raw = keys
    .map((key): Raw => ({ key, tick: Math.round(key.from * QUARTER), duration: Math.max(1, Math.round((key.to - key.from) * QUARTER)) }))
    .filter((n) => n.tick >= -EARLY)
    .map((n) => ({ ...n, tick: Math.max(0, n.tick) }))
    .sort((a, b) => a.tick - b.tick || a.key.key - b.key.key);
  if (track === undefined || raw.length === 0) return null;
  const notes = gatherChords(raw, step / 2);
  const placed = endAtNext(notes, quantise(notes, QUARTER, grid).notes);

  const isDrums = track.clefs[0] === 'percussion';
  const draft = notes.map(({ key }, i): DraftNote => {
    const { at: start, length } = placed[i];
    return {
      at: start,
      length,
      pitch: isDrums ? fromMidi(key.key) : spell(key.key, keyAt(song, Math.min(song.bars - 1, barAt(song, add(at, fromTicks(start))))).fifths),
      velocity: key.velocity,
      voice: 0,
      tie: false,
      slurStarts: [],
      slurStops: [],
      played: { offset: Math.round(key.from * QUARTER) - start, length: Math.max(1, Math.round((key.until - key.from) * QUARTER)) },
    };
  });
  const isUpper = (i: number): boolean => track.clefs.length < 2 || notes[i].key.key >= MIDDLE_C;
  const staves = track.clefs.map((clef, staff): DraftStaff => ({ clef, notes: draft.filter((_, i) => isUpper(i) === (staff === 0)), tuplets: [] }));
  const tally = new Tally();
  const built = staves.map((staff, index) => buildStaff(staff, index, newId, tally));
  const events = built.flatMap((b) => b.events);

  const end = events.reduce((last: Fraction, e) => (compare(add(at, add(e.at, e.length)), last) > 0 ? add(at, add(e.at, e.length)) : last), at);
  const bar = barAt(song, end);
  const to = compare(barStart(song, bar), end) === 0 ? end : barStart(song, bar + 1);
  const room = roomIn(song, track, at, to);

  let ready: readonly Op[] = [];
  let where = trackId;
  if (room === 'new') ready = isolate(song, trackId, at, to, newId);
  if (room === null) {
    const { id: _id, order: _order, ...props } = trackProps(track);
    ready = addTrack(song, { ...props, mute: false, solo: false }, newId);
    const [first] = ready;
    if (first.type === 'track') where = first.track;
  }
  const next = apply(song, ready);
  const target = placedAt(next, next.tracks[where], at);
  if (target === null) return null;
  const offset = compare(target.start, at) === 0 ? ZERO : subtract(at, target.start);
  const further = <T extends { readonly at: Fraction }>(records: readonly T[]): readonly T[] => records.map((r) => ({ ...r, at: add(r.at, offset) }));
  const ops = addNotes(next, where, target.clip.id, { events: further(events), tuplets: further(built.flatMap((b) => b.tuplets)) }, to);
  return { ops: [...ready, ...ops], track: where, isNewTrack: room === null, notes: events.reduce((sum, e) => sum + e.pitches.length, 0) };
}
