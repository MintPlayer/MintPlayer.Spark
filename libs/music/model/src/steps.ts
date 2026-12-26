import type { NewId } from './edits';
import { collect } from './edits';
import type { Fraction } from './fraction';
import { add, compare, earliest, equals, fraction, isMultiple, multiply, subtract, timesIn } from './fraction';
import type { Op } from './ops';
import { fromMidi, toMidi } from './pitch';
import type { Clip, NoteEvent, Song } from './song';

// A clip as a grid of steps, for drums (docs/cadenza_PRD.md D51). The notes are those of the staff: a step is a note that begins there.

export interface Strike {
  readonly event: string;
  readonly velocity: number;
}

export interface StepGrid {
  /** Which steps each key is struck on. */
  readonly rows: ReadonlyMap<number, ReadonlyMap<number, Strike>>;
  /** How many notes begin between two steps, and so are not in it. */
  readonly between: number;
}

/** A stretch of a clip as steps, from `from` on, `count` of them. */
export function stepsOf(clip: Clip, from: Fraction, step: Fraction, count: number): StepGrid {
  const rows = new Map<number, Map<number, Strike>>();
  const end = add(from, multiply(step, fraction(count)));
  let between = 0;
  for (const event of Object.values(clip.events)) {
    if (compare(event.at, from) < 0 || compare(event.at, end) >= 0) continue;
    const at = subtract(event.at, from);
    if (at[0] !== 0 && !isMultiple(at, step)) {
      between += event.pitches.length;
      continue;
    }
    for (const pitch of event.pitches) {
      const key = toMidi(pitch);
      const row = rows.get(key) ?? new Map<number, Strike>();
      rows.set(key, row);
      row.set(timesIn(at, step), { event: event.id, velocity: event.velocity });
    }
  }
  return { rows, between };
}

const strikes = (event: NoteEvent, key: number): boolean => event.pitches.some((p) => toMidi(p) === key);

/** Strikes a key on a step, or no longer. What is struck together is one chord, so it has one loudness. */
export function toggleStep(song: Song, track: string, clip: string, at: Fraction, step: Fraction, key: number, velocity: number, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    const here = Object.values(edits.clip(track, clip).events).filter((e) => equals(e.at, at));
    const struck = here.find((e) => strikes(e, key));
    if (struck !== undefined) {
      const pitches = struck.pitches.filter((p) => toMidi(p) !== key);
      if (pitches.length === 0) edits.dropEvent(track, clip, struck);
      else edits.record('event', track, clip, struck, { ...struck, pitches });
      return;
    }
    const pitch = fromMidi(key);
    const chord = here.find((e) => e.voice === 0) ?? here[0];
    if (chord !== undefined) {
      edits.record('event', track, clip, chord, { ...chord, pitches: [...chord.pitches, pitch].sort((a, b) => toMidi(a) - toMidi(b)) });
      return;
    }
    const voice = Object.values(edits.clip(track, clip).events).filter((e) => e.staff === 0 && e.voice === 0);
    const limit = edits.clip(track, clip).length;
    const next = voice.filter((e) => compare(e.at, at) > 0).reduce((first, e) => earliest(first, e.at), add(at, step));
    const stop = limit === null ? next : earliest(next, limit);
    if (compare(stop, at) <= 0) return;
    // A drum that still rings here is written up to here.
    edits.clear({ track, clip, staff: 0, voice: 0 }, at, stop);
    edits.record('event', track, clip, null, { id: newId(), staff: 0, voice: 0, at, length: subtract(stop, at), pitches: [pitch], velocity });
  });
}

/** Another loudness for what is struck on a step. */
export function strikeStep(song: Song, track: string, clip: string, event: string, velocity: number): readonly Op[] {
  const before = song.tracks[track]?.clips[clip]?.events[event];
  if (before === undefined || before.velocity === velocity) return [];
  return [{ type: 'record', kind: 'event', track, clip, id: event, before, after: { ...before, velocity } }];
}
