import type { NewId } from './edits';
import { collect } from './edits';
import type { Fraction } from './fraction';
import { add, compare, earliest, equals, fraction, isMultiple, multiply, subtract, timesIn } from './fraction';
import type { Op } from './ops';
import { fromMidi, toMidi } from './pitch';
import type { PitchRef } from './roll';
import { rollNotes } from './roll';
import type { NoteEvent, Song, Track } from './song';

// A clip as a grid of steps, for drums (docs/mintbeats_PRD.md D51). The notes are those of the staff: a step is a note that begins there.

/** A drum that is struck on a step. */
export interface Strike extends PitchRef {
  readonly velocity: number;
}

export interface StepGrid {
  /** For each key, what is struck on which step. */
  readonly rows: ReadonlyMap<number, ReadonlyMap<number, Strike>>;
  /** How many notes begin between two steps, and so are not in it. */
  readonly between: number;
}

/** A stretch of a track as steps, from a time of the song on, `count` of them. */
export function stepsOf(song: Song, track: Track, from: Fraction, step: Fraction, count: number): StepGrid {
  const rows = new Map<number, Map<number, Strike>>();
  const end = add(from, multiply(step, fraction(count)));
  let between = 0;
  for (const { clip, event, midi, velocity, written } of rollNotes(song, track)) {
    if (compare(written, from) < 0 || compare(written, end) >= 0) continue;
    const at = subtract(written, from);
    if (!isMultiple(at, step)) {
      between++;
      continue;
    }
    const row = rows.get(midi) ?? new Map<number, Strike>();
    rows.set(midi, row);
    row.set(timesIn(at, step), { clip, event, midi, velocity });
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
