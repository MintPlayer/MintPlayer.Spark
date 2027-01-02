import type { Hearing } from './listen';
import { frameAt } from './listen';
import { KEYS, KINDS } from './net';
import type { HeardNote } from './notes';

/** A kind of instrument that the network tells apart. */
export type Kind = (typeof KINDS)[number];

/** Frames around the beginning of a note in which it can begin. */
const AROUND = 2;

/**
 * What plays these notes, of the kinds that it can be: a vote, because of a single note the network is often wrong
 * (docs/mintbeats_notes_and_tracks_PRD.md D92). Null when there are no notes.
 */
export function kindOf(notes: readonly HeardNote[], { kinds, frames }: Hearing, among: readonly Kind[] = KINDS): Kind | null {
  if (notes.length === 0) return null;
  const votes = among.map((kind) => {
    const k = KINDS.indexOf(kind);
    return notes.reduce((sum, note) => {
      const at = frameAt(note.from);
      let most = 0;
      for (let f = Math.max(0, at - AROUND); f <= Math.min(frames - 1, at + AROUND); f++) most = Math.max(most, kinds[(f * KEYS + note.key - 21) * KINDS.length + k]);
      return sum + most;
    }, 0);
  });
  return among[votes.indexOf(Math.max(...votes))] ?? null;
}
