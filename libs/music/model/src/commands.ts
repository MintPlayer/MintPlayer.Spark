import type { Fraction } from './fraction';
import { add, compare, fraction, subtract, ZERO } from './fraction';
import type { Op, RecordKind, RecordKinds, RecordOp } from './ops';
import { apply, barsOp } from './ops';
import type { Pitch } from './pitch';
import { fromDiatonic, samePitch, toDiatonic, toMidi, transpose } from './pitch';
import type { Clip, Meter, NoteEvent, Song, SongProps, Track, TrackProps } from './song';
import { barAt, barLength, barStart, keyAt, meterAt } from './song';

// What a user does to a song, as edits. A command looks at the song and changes nothing itself.

export type NewId = () => string;

/** A voice of a staff in a clip. */
export interface VoiceRef {
  readonly track: string;
  readonly clip: string;
  readonly staff: number;
  readonly voice: number;
}

/** Collects edits and keeps the song as they leave it, so that the next one sees them. */
class Edits {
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

  /** Bars at the end, when a clip that is as long as the song would otherwise run past it. */
  reach(track: string, clip: string, end: Fraction): void {
    const owner = this.clip(track, clip);
    if (owner.length !== null) return;
    const placed = Object.values(this.song.tracks[track].placements).find((p) => p.clip === clip);
    const time = add(placed?.at ?? ZERO, end);
    if (compare(time, barStart(this.song, this.song.bars)) <= 0) return;
    const last = barAt(this.song, time);
    this.props({ bars: compare(barStart(this.song, last), time) === 0 ? last : last + 1 });
  }
}

const collect = (song: Song, make: (edits: Edits) => void): readonly Op[] => {
  const edits = new Edits(song);
  make(edits);
  return edits.ops;
};

const byPitch = (pitches: readonly Pitch[]): readonly Pitch[] => [...pitches].sort((a, b) => toDiatonic(a) - toDiatonic(b) || toMidi(a) - toMidi(b));

export interface NewNote {
  readonly at: Fraction;
  readonly length: Fraction;
  readonly pitches: readonly Pitch[];
  readonly velocity?: number;
}

/** Writes a note over what is there (PRD D14). With `chord`, a note that starts at the same time gets the pitch instead. */
export function enterNote(song: Song, ref: VoiceRef, note: NewNote, newId: NewId, chord = false): readonly Op[] {
  return collect(song, (edits) => {
    const there = Object.values(edits.clip(ref.track, ref.clip).events).find(
      (e) => e.staff === ref.staff && e.voice === ref.voice && compare(e.at, note.at) === 0,
    );
    if (chord && there !== undefined) {
      const added = note.pitches.filter((p) => !there.pitches.some((q) => samePitch(p, q)));
      if (added.length > 0) edits.record('event', ref.track, ref.clip, there, { ...there, pitches: byPitch([...there.pitches, ...added]) });
      return;
    }
    const end = add(note.at, note.length);
    edits.reach(ref.track, ref.clip, end);
    edits.clear(ref, note.at, end);
    edits.record('event', ref.track, ref.clip, null, {
      id: newId(),
      staff: ref.staff,
      voice: ref.voice,
      at: note.at,
      length: note.length,
      pitches: byPitch(note.pitches),
      velocity: note.velocity ?? 80,
    });
  });
}

/** Makes a tuplet of empty time, ready for notes. */
export function makeTuplet(song: Song, ref: VoiceRef, at: Fraction, length: Fraction, actual: number, normal: number, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    edits.reach(ref.track, ref.clip, add(at, length));
    edits.clear(ref, at, add(at, length));
    edits.record('tuplet', ref.track, ref.clip, null, { id: newId(), staff: ref.staff, voice: ref.voice, at, length, actual, normal });
  });
}

/** What is selected: notes by id, in one clip of one track. */
export interface Selection {
  readonly track: string;
  readonly clip: string;
  readonly events: ReadonlySet<string>;
}

const selected = (edits: Edits, selection: Selection): readonly NoteEvent[] => {
  const { events } = edits.clip(selection.track, selection.clip);
  return [...selection.events].flatMap((id) => events[id] ?? []).sort((a, b) => compare(a.at, b.at));
};

/** Removes notes. Rests take their place by themselves; a tuplet that has none left goes too. */
export function removeNotes(song: Song, selection: Selection): readonly Op[] {
  return collect(song, (edits) => {
    const { track, clip } = selection;
    for (const event of selected(edits, selection)) edits.dropEvent(track, clip, event);
    for (const tuplet of Object.values(song.tracks[track].clips[clip].tuplets)) {
      const holds = (events: Readonly<Record<string, NoteEvent>>) =>
        Object.values(events).some(
          (e) => e.staff === tuplet.staff && e.voice === tuplet.voice && compare(e.at, tuplet.at) >= 0 && compare(e.at, add(tuplet.at, tuplet.length)) < 0,
        );
      // One that was made just now is still empty: that one stays.
      if (holds(song.tracks[track].clips[clip].events) && !holds(edits.clip(track, clip).events)) edits.record('tuplet', track, clip, tuplet, null);
    }
  });
}

function changeNotes(song: Song, selection: Selection, change: (event: NoteEvent, fifths: number) => NoteEvent): readonly Op[] {
  return collect(song, (edits) => {
    const placed = Object.values(song.tracks[selection.track].placements).find((p) => p.clip === selection.clip);
    for (const event of selected(edits, selection)) {
      const { fifths } = keyAt(song, barAt(song, add(placed?.at ?? ZERO, event.at)));
      const next = change(event, fifths);
      if (next !== event) edits.record('event', selection.track, selection.clip, event, next);
    }
  });
}

/** Moves notes along the staff. They follow the key signature. */
export const moveSteps = (song: Song, selection: Selection, steps: number): readonly Op[] =>
  changeNotes(song, selection, (event, fifths) => ({ ...event, pitches: event.pitches.map((p) => fromDiatonic(toDiatonic(p) + steps, fifths)) }));

export const moveSemitones = (song: Song, selection: Selection, semitones: number): readonly Op[] =>
  changeNotes(song, selection, (event, fifths) => ({ ...event, pitches: byPitch(event.pitches.map((p) => transpose(p, semitones, fifths))) }));

export const setVelocity = (song: Song, selection: Selection, velocity: number): readonly Op[] =>
  changeNotes(song, selection, (event) => ({ ...event, velocity: Math.min(127, Math.max(1, Math.round(velocity))) }));

/** Gives notes another length. A longer one writes over what follows it. */
export function setLength(song: Song, selection: Selection, length: Fraction): readonly Op[] {
  return collect(song, (edits) => {
    const { track, clip } = selection;
    for (const { id } of selected(edits, selection)) {
      // An earlier one of them may have written over it.
      const event = edits.clip(track, clip).events[id];
      if (event === undefined) continue;
      const end = add(event.at, length);
      const now = add(event.at, event.length);
      if (compare(end, now) > 0) {
        edits.reach(track, clip, end);
        edits.clear({ track, clip, staff: event.staff, voice: event.voice }, now, end);
      }
      const { [id]: current } = edits.clip(track, clip).events;
      if (current !== undefined) edits.record('event', track, clip, current, { ...current, length });
    }
  });
}

export function setSlur(song: Song, selection: Selection, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    const events = selected(edits, selection);
    const [first, last] = [events[0], events.at(-1)];
    if (first === undefined || last === undefined || first === last) return;
    const { track, clip } = selection;
    const there = Object.values(edits.clip(track, clip).slurs).find((s) => s.from === first.id && s.to === last.id);
    if (there !== undefined) edits.record('slur', track, clip, there, null);
    else edits.record('slur', track, clip, null, { id: newId(), from: first.id, to: last.id });
  });
}

/** Notes on their own, from the start of the first one, to paste anywhere. */
export interface Fragment {
  readonly length: Fraction;
  readonly events: readonly NoteEvent[];
  readonly tuplets: readonly (RecordKinds['tuplet'])[];
  readonly slurs: readonly (RecordKinds['slur'])[];
}

export function copyNotes(song: Song, selection: Selection): Fragment | null {
  const clip = song.tracks[selection.track]?.clips[selection.clip];
  if (clip === undefined) return null;
  const events = Object.values(clip.events)
    .filter((e) => selection.events.has(e.id))
    .sort((a, b) => compare(a.at, b.at));
  if (events.length === 0) return null;
  // A tuplet comes along when all its notes do. Without it, the notes of a part of one can't be written.
  const tuplets = Object.values(clip.tuplets).filter((t) => {
    const inside = Object.values(clip.events).filter(
      (e) => e.staff === t.staff && e.voice === t.voice && compare(e.at, t.at) >= 0 && compare(e.at, add(t.at, t.length)) < 0,
    );
    return inside.length > 0 && inside.every((e) => selection.events.has(e.id));
  });
  const from = [...events, ...tuplets].reduce((first, r) => (compare(r.at, first) < 0 ? r.at : first), events[0].at);
  const to = [...events, ...tuplets].reduce((last, r) => (compare(add(r.at, r.length), last) > 0 ? add(r.at, r.length) : last), from);
  const moved = <T extends { readonly at: Fraction }>(r: T): T => ({ ...r, at: subtract(r.at, from) });
  return {
    length: subtract(to, from),
    events: events.map(moved),
    tuplets: tuplets.map(moved),
    slurs: Object.values(clip.slurs).filter((s) => selection.events.has(s.from) && selection.events.has(s.to)),
  };
}

/** Pastes over what is there, in the voices it came from. `staves`: how many the track has; notes of a staff it lacks go to its last one. */
export function pasteNotes(song: Song, track: string, clip: string, at: Fraction, fragment: Fragment, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    const staves = song.tracks[track].clefs.length;
    const end = add(at, fragment.length);
    edits.reach(track, clip, end);
    const staffOf = (r: { readonly staff: number }) => Math.min(r.staff, staves - 1);
    const voices = new Set(fragment.events.map((e) => `${staffOf(e)}:${e.voice}`));
    for (const voice of voices) {
      const [staff, number] = voice.split(':').map(Number);
      edits.clear({ track, clip, staff, voice: number }, at, end);
    }
    const ids = new Map<string, string>();
    for (const tuplet of fragment.tuplets) {
      edits.record('tuplet', track, clip, null, { ...tuplet, id: newId(), staff: staffOf(tuplet), at: add(at, tuplet.at) });
    }
    for (const event of fragment.events) {
      const id = newId();
      ids.set(event.id, id);
      edits.record('event', track, clip, null, { ...event, id, staff: staffOf(event), at: add(at, event.at) });
    }
    for (const slur of fragment.slurs) {
      const [from, to] = [ids.get(slur.from), ids.get(slur.to)];
      if (from !== undefined && to !== undefined) edits.record('slur', track, clip, null, { id: newId(), from, to });
    }
  });
}

/** Adds a track with one clip that is as long as the song. */
export function addTrack(song: Song, props: Omit<TrackProps, 'id' | 'order'>, newId: NewId): readonly Op[] {
  const id = newId();
  const clip = newId();
  const placement = newId();
  const order = Math.max(-1, ...Object.values(song.tracks).map((t) => t.order)) + 1;
  return [
    { type: 'track', track: id, before: null, after: { ...props, id, order } },
    { type: 'record', kind: 'clip', track: id, clip, id: clip, before: null, after: { id: clip, length: null } },
    { type: 'record', kind: 'placement', track: id, clip, id: placement, before: null, after: { id: placement, clip, at: ZERO } },
  ];
}

export function trackProps(track: Track): TrackProps {
  const { clips: _clips, placements: _placements, ...props } = track;
  return props;
}

/** Removes a track with everything in it, in an order that can be undone. */
export function removeTrack(song: Song, id: string): readonly Op[] {
  const track = song.tracks[id];
  if (track === undefined) return [];
  const gone = (kind: RecordKind, clip: string, record: { readonly id: string }) =>
    ({ type: 'record', kind, track: id, clip, id: record.id, before: record, after: null }) as RecordOp;
  return [
    ...Object.values(track.clips).flatMap((clip) => [
      ...Object.values(clip.slurs).map((s) => gone('slur', clip.id, s)),
      ...Object.values(clip.tuplets).map((t) => gone('tuplet', clip.id, t)),
      ...Object.values(clip.events).map((e) => gone('event', clip.id, e)),
    ]),
    // Taken back, the clips and their places come before the notes, which are moved along by where those are.
    ...Object.values(track.placements).map((p) => gone('placement', p.clip, p)),
    ...Object.values(track.clips).map((clip) => gone('clip', clip.id, { id: clip.id, length: clip.length } as Clip)),
    { type: 'track', track: id, before: trackProps(track), after: null },
  ];
}

export function changeTrack(song: Song, id: string, change: Partial<Omit<TrackProps, 'id'>>): readonly Op[] {
  const track = song.tracks[id];
  if (track === undefined) return [];
  const before = trackProps(track);
  return [{ type: 'track', track: id, before, after: { ...before, ...change } }];
}

export function insertBars(song: Song, bar: number, count: number): readonly Op[] {
  return [barsOp(bar, count, barStart(song, bar), barLength(meterAt(song, Math.max(0, bar - 1))))];
}

/** Removes bars with what starts in them. A note that sounds into them ends there. */
export function deleteBars(song: Song, bar: number, count: number): readonly Op[] {
  const last = Math.min(bar + count, song.bars);
  if (last <= bar || last - bar >= song.bars) return [];
  return collect(song, (edits) => {
    const from = barStart(song, bar);
    const to = barStart(song, last);
    const length = subtract(to, from);
    for (const track of Object.values(song.tracks)) {
      for (const placement of Object.values(track.placements)) {
        const clip = track.clips[placement.clip];
        const [start, end] = [subtract(from, placement.at), subtract(to, placement.at)];
        for (const tuplet of Object.values(clip.tuplets)) {
          if (compare(add(tuplet.at, tuplet.length), start) > 0 && compare(tuplet.at, end) < 0) edits.record('tuplet', track.id, clip.id, tuplet, null);
        }
        for (const event of Object.values(clip.events)) {
          const stop = add(event.at, event.length);
          if (compare(stop, start) <= 0 || compare(event.at, end) >= 0) continue;
          if (compare(event.at, start) >= 0) edits.dropEvent(track.id, clip.id, event);
          else {
            const left = compare(stop, end) <= 0 ? subtract(start, event.at) : subtract(event.length, length);
            edits.record('event', track.id, clip.id, event, { ...event, length: left });
          }
        }
      }
    }

    // What holds after the bars has to go on holding: the last mark in them moves to the first bar behind them.
    const marks = <T extends { readonly bar: number }>(list: readonly T[]): readonly T[] => {
      const inside = list.filter((m) => m.bar >= bar && m.bar < last);
      const behind = list.filter((m) => m.bar >= last);
      const front = list.filter((m) => m.bar < bar);
      const carried = inside.at(-1);
      if (carried === undefined) return list;
      if (bar === 0) return [{ ...(behind[0]?.bar === last ? behind[0] : carried), bar: 0 }, ...behind.filter((m) => m.bar > last)];
      return [...front, ...(behind[0]?.bar === last ? [] : [{ ...carried, bar: last }]), ...behind];
    };
    const tempos = (): SongProps['tempos'] => {
      const inside = song.tempos.filter((t) => compare(t.at, from) >= 0 && compare(t.at, to) < 0);
      const behind = song.tempos.filter((t) => compare(t.at, to) >= 0);
      const carried = inside.at(-1);
      if (carried === undefined) return song.tempos;
      const next = behind[0] !== undefined && compare(behind[0].at, to) === 0 ? behind[0] : null;
      if (bar === 0) return [{ ...(next ?? carried), at: ZERO }, ...behind.filter((t) => t !== next)];
      return [...song.tempos.filter((t) => compare(t.at, from) < 0), ...(next === null ? [{ ...carried, at: to }] : []), ...behind];
    };
    // A repeat that loses its first or its last bar is no longer the one that was written.
    const cut = (r: { readonly from: number; readonly to: number }) => r.from < last && r.to > bar && !(r.from < bar && r.to > last);
    edits.props({
      meters: marks(song.meters),
      keys: marks(song.keys),
      tempos: tempos(),
      repeats: song.repeats.filter((r) => !cut(r) && !r.endings.some(cut)),
    });
    edits.push(barsOp(bar, -(last - bar), from, fraction(length[0], length[1] * (last - bar))));
  });
}

/** Sets a mark from a bar on, and takes away one that says nothing new. */
function setMark<T extends { readonly bar: number }>(list: readonly T[], mark: T, same: (a: T, b: T) => boolean): readonly T[] {
  const next = [...list.filter((m) => m.bar !== mark.bar), mark].sort((a, b) => a.bar - b.bar);
  return next.filter((m, i) => i === 0 || !same(m, next[i - 1]));
}

/** Another meter from a bar on, as far as the next mark. The notes stay where they are in time, and the song keeps its length. */
export function setMeter(song: Song, meter: Meter): readonly Op[] {
  return collect(song, (edits) => {
    const end = barStart(song, song.bars);
    const meters = setMark(song.meters, meter, (a, b) => a.beats === b.beats && a.unit === b.unit);
    const next: SongProps = { ...song, meters };
    const last = barAt(next, end);
    edits.props({ meters, bars: Math.max(meter.bar + 1, compare(barStart(next, last), end) === 0 ? last : last + 1) });
  });
}

export const setKey = (song: Song, key: SongProps['keys'][number]): readonly Op[] =>
  collect(song, (edits) => edits.props({ keys: setMark(song.keys, key, (a, b) => a.fifths === b.fifths && a.mode === b.mode) }));

export function setTempo(song: Song, at: Fraction, bpm: number): readonly Op[] {
  const tempos = [...song.tempos.filter((t) => compare(t.at, at) !== 0), { at, bpm: Math.min(400, Math.max(10, bpm)) }];
  return collect(song, (edits) => edits.props({ tempos: tempos.sort((a, b) => compare(a.at, b.at)) }));
}
