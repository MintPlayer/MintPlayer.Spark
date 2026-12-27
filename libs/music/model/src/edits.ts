import type { Fraction } from './fraction';
import { add, compare, earliest, latest, subtract, ZERO } from './fraction';
import type { Op, RecordKind, RecordKinds, RecordOp } from './ops';
import { apply } from './ops';
import type { Clip, NoteEvent, Placement, Song, SongProps } from './song';
import { barAt, barStart, clipProps } from './song';

// What every command is made with.

export type NewId = () => string;

/** A voice of a staff in a clip. */
export interface VoiceRef {
  readonly track: string;
  readonly clip: string;
  readonly staff: number;
  readonly voice: number;
}

/** Collects edits and keeps the song as they leave it, so that the next one sees them. */
export class Edits {
  readonly ops: Op[] = [];
  constructor(public song: Song) {}

  push(op: Op): void {
    this.ops.push(op);
    this.song = apply(this.song, [op]);
  }

  clip(track: string, clip: string): Clip {
    const found = this.song.tracks[track]?.clips[clip];
    if (found === undefined) throw new Error(`There is no clip ${clip} in the track ${track}`);
    return found;
  }

  record<K extends Exclude<RecordKind, 'clip' | 'placement'>>(
    kind: K,
    track: string,
    clip: string,
    before: RecordKinds[K] | null,
    after: RecordKinds[K] | null,
  ): void {
    const id = (before ?? after)?.id;
    if (id === undefined) return;
    this.push({ type: 'record', kind, track, clip, id, before, after } as RecordOp);
  }

  props(after: Partial<SongProps>): void {
    const before = Object.fromEntries(Object.keys(after).map((name) => [name, this.song[name as keyof SongProps]]));
    this.push({ type: 'song', before, after });
  }

  /** Puts a clip in a place, or takes it away; the clip itself is not touched. */
  place(track: string, before: Placement | null, after: Placement | null): void {
    const placement = after ?? before;
    if (placement === null) return;
    this.push({ type: 'record', kind: 'placement', track, clip: placement.clip, id: placement.id, before, after });
  }

  /** Removes a note, and the slurs that hang on it. */
  dropEvent(track: string, clip: string, event: NoteEvent): void {
    for (const slur of Object.values(this.clip(track, clip).slurs)) {
      if (slur.from === event.id || slur.to === event.id) this.record('slur', track, clip, slur, null);
    }
    this.record('event', track, clip, event, null);
  }

  /** Makes room in a voice. A note that sounds into the stretch ends where it begins; one that starts in it goes. */
  clear(ref: VoiceRef, from: Fraction, to: Fraction): void {
    const { track, clip } = ref;
    const mine = (r: { readonly staff: number; readonly voice: number }) => r.staff === ref.staff && r.voice === ref.voice;
    for (const tuplet of Object.values(this.clip(track, clip).tuplets).filter(mine)) {
      const end = add(tuplet.at, tuplet.length);
      const apart = compare(end, from) <= 0 || compare(tuplet.at, to) >= 0;
      const within = compare(tuplet.at, from) <= 0 && compare(end, to) >= 0 && !(compare(tuplet.at, from) === 0 && compare(end, to) === 0);
      // A tuplet that is cut can't be written any more. Its notes go with it.
      if (apart || within) continue;
      this.record('tuplet', track, clip, tuplet, null);
      this.clearEvents(ref, tuplet.at, end);
    }
    this.clearEvents(ref, from, to);
  }

  private clearEvents(ref: VoiceRef, from: Fraction, to: Fraction): void {
    for (const event of Object.values(this.clip(ref.track, ref.clip).events)) {
      if (event.staff !== ref.staff || event.voice !== ref.voice) continue;
      const end = add(event.at, event.length);
      if (compare(end, from) <= 0 || compare(event.at, to) >= 0) continue;
      if (compare(event.at, from) < 0) this.record('event', ref.track, ref.clip, event, { ...event, length: subtract(from, event.at) });
      else this.dropEvent(ref.track, ref.clip, event);
    }
  }

  /** Bars at the end of the song, when something would otherwise run past it. */
  grow(time: Fraction): void {
    if (compare(time, barStart(this.song, this.song.bars)) <= 0) return;
    const last = barAt(this.song, time);
    this.props({ bars: compare(barStart(this.song, last), time) === 0 ? last : last + 1 });
  }

  /**
   * Room in a clip up to `end`, and how far it goes: a clip as long as the song takes the song along. Another one becomes longer, to the end of the bar,
   * as far as the next clip allows; one that is played in more places keeps its length, because it would be longer in all of them.
   */
  reach(track: string, clip: string, end: Fraction): Fraction {
    const owner = this.clip(track, clip);
    const placements = Object.values(this.song.tracks[track].placements);
    const own = placements.filter((p) => p.clip === clip);
    const start = own[0]?.at ?? ZERO;
    if (owner.length === null) {
      this.grow(add(start, end));
      return end;
    }
    if (compare(end, owner.length) <= 0) return end;
    if (own.length !== 1) return owner.length;
    const time = add(start, end);
    const bar = barAt(this.song, time);
    let stop = compare(barStart(this.song, bar), time) === 0 ? time : barStart(this.song, bar + 1);
    for (const next of placements) if (compare(next.at, start) > 0) stop = earliest(stop, next.at);
    const length = subtract(stop, start);
    if (compare(length, owner.length) > 0) {
      this.push({ type: 'record', kind: 'clip', track, clip, id: clip, before: clipProps(owner), after: { ...clipProps(owner), length } });
    }
    this.grow(stop);
    return earliest(end, latest(length, owner.length));
  }
}

export const collect = (song: Song, make: (edits: Edits) => void): readonly Op[] => {
  const edits = new Edits(song);
  make(edits);
  return edits.ops;
};
