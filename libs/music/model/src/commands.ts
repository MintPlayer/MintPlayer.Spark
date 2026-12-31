import type { Automated, AutomationPoint } from './automation';
import { clearLines, MAX_POINTS, NO_AUTOMATION, rangeOf, withoutPoint, withPoint } from './automation';
import { NO_EFFECTS } from './effects';
import type { Fraction } from './fraction';
import { add, compare, earliest, fraction, latest, subtract, ZERO } from './fraction';
import { cutBars, freeOfBars } from './clips';
import type { NewId, VoiceRef } from './edits';
import { collect, Edits } from './edits';
import type { Op, RecordKind, RecordKinds, RecordOp } from './ops';
import { barsOp } from './ops';
import type { Pitch } from './pitch';
import { fromDiatonic, lastingAs, samePitch, toDiatonic, toMidi, transpose } from './pitch';
import { fingeringOf, fretOf, TAB_LINKS, withTab } from './tab';
import type { TabLink, Technique, TrackTab } from './tab';
import type { Meter, NoteEvent, Song, SongProps, Track, TrackProps, Tuplet } from './song';
import { barAt, barLength, barStart, clipProps, keyAt, meterAt } from './song';

// What a user does to a song, as edits. A command looks at the song and changes nothing itself.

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
    const end = edits.reach(ref.track, ref.clip, add(note.at, note.length));
    if (compare(end, note.at) <= 0) return;
    edits.clear(ref, note.at, end);
    edits.record('event', ref.track, ref.clip, null, {
      id: newId(),
      staff: ref.staff,
      voice: ref.voice,
      at: note.at,
      length: subtract(end, note.at),
      pitches: byPitch(note.pitches),
      velocity: note.velocity ?? 80,
      // Another note in its place is sung to the same words.
      ...(there?.lyrics === undefined ? {} : { lyrics: there.lyrics }),
    });
  });
}

/** Puts notes that were made elsewhere in an empty stretch of a clip. The song grows to `until`. */
export function addNotes(
  song: Song,
  track: string,
  clip: string,
  notes: { readonly events: readonly NoteEvent[]; readonly tuplets: readonly Tuplet[] },
  until: Fraction,
): readonly Op[] {
  return collect(song, (edits) => {
    edits.grow(until);
    for (const tuplet of notes.tuplets) edits.record('tuplet', track, clip, null, tuplet);
    for (const event of notes.events) edits.record('event', track, clip, null, event);
  });
}

/** Makes a tuplet of empty time, ready for notes. */
export function makeTuplet(song: Song, ref: VoiceRef, at: Fraction, length: Fraction, actual: number, normal: number, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    // Half a tuplet can't be written.
    if (compare(edits.reach(ref.track, ref.clip, add(at, length)), add(at, length)) < 0) return;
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

/** A pitch that moved keeps how it is played, and its string when the new one is on it. */
function played(before: Pitch, after: Pitch, tab: TrackTab | null): Pitch {
  const { string, technique } = before;
  const stays = string !== undefined && tab !== null && fretOf(tab, string, toMidi(after)) !== null;
  return withTab(lastingAs(after, before), { string: stays ? string : null, technique: technique ?? null });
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
  changeNotes(song, selection, (event, fifths) => ({ ...event, pitches: event.pitches.map((p) => played(p, fromDiatonic(toDiatonic(p) + steps, fifths), song.tracks[selection.track].tab)) }));

export const moveSemitones = (song: Song, selection: Selection, semitones: number): readonly Op[] =>
  changeNotes(song, selection, (event, fifths) => ({ ...event, pitches: byPitch(event.pitches.map((p) => played(p, transpose(p, semitones, fifths), song.tracks[selection.track].tab))) }));

/** Puts a pitch of a note on another string, at the same sound. Nothing happens when it is not on that string. What was there trades places. */
export function setString(song: Song, selection: Selection, midi: number, string: number): readonly Op[] {
  const track = song.tracks[selection.track];
  const { tab } = track;
  if (tab === null || fretOf(tab, string, midi) === null) return [];
  return collect(song, (edits) => {
    for (const event of selected(edits, selection)) {
      // What another pitch of the chord has chosen is let go, and is worked out anew.
      const pitches = event.pitches.map((p) => (toMidi(p) === midi ? withTab(p, { string }) : p.string === string ? withTab(p, { string: null }) : p));
      if (pitches.some((p, i) => p !== event.pitches[i])) edits.record('event', selection.track, selection.clip, event, { ...event, pitches });
    }
  });
}

/** Moves pitches one string up (-1) or down (1) at the same sound, as far as they are on it. */
export function moveString(song: Song, selection: Selection, by: number): readonly Op[] {
  const track = song.tracks[selection.track];
  const { tab } = track;
  if (tab === null) return [];
  const fingering = fingeringOf(track.clips[selection.clip], tab);
  return collect(song, (edits) => {
    for (const event of selected(edits, selection)) {
      const places = fingering.get(event.id) ?? [];
      const wanted = event.pitches.map((p, i) => {
        const place = places[i];
        return place == null || fretOf(tab, place.string + by, toMidi(p)) === null ? null : place.string + by;
      });
      // All of a chord moves, or nothing of it.
      if (wanted.includes(null)) continue;
      edits.record('event', selection.track, selection.clip, event, { ...event, pitches: event.pitches.map((p, i) => withTab(p, { string: wanted[i] })) });
    }
  });
}

/** Writes a fret on a string: the pitch of the note that is there on that string, or else one more in the chord. */
export function setFret(song: Song, selection: Selection, string: number, fret: number, spell: (midi: number) => Pitch): readonly Op[] {
  const track = song.tracks[selection.track];
  const { tab } = track;
  const open = tab?.tuning[tab.tuning.length - string];
  if (tab === null || open === undefined || fretOf(tab, string, open + tab.capo + fret) === null) return [];
  const fingering = fingeringOf(track.clips[selection.clip], tab);
  return collect(song, (edits) => {
    for (const event of selected(edits, selection)) {
      const places = fingering.get(event.id) ?? [];
      const at = places.findIndex((p) => p?.string === string);
      const next = withTab(spell(open + tab.capo + fret), { string, technique: event.pitches[at]?.technique ?? null });
      // The others stay where they are seen.
      const others = event.pitches.flatMap((p, i) => (i === at || toMidi(p) === toMidi(next) ? [] : [withTab(p, { string: places[i]?.string ?? null })]));
      edits.record('event', selection.track, selection.clip, event, { ...event, pitches: byPitch([...others, next]) });
    }
  });
}

/** Takes away what is on a string: the note when it is all there is, else that pitch of the chord. The others stay where they are seen. */
export function removeFret(song: Song, selection: Selection, string: number): readonly Op[] {
  const track = song.tracks[selection.track];
  if (track.tab === null) return [];
  const fingering = fingeringOf(track.clips[selection.clip], track.tab);
  const alone = new Set<string>();
  const ops = collect(song, (edits) => {
    for (const event of selected(edits, selection)) {
      const places = fingering.get(event.id) ?? [];
      const at = places.findIndex((p) => p?.string === string);
      if (at < 0) continue;
      if (event.pitches.length === 1) {
        alone.add(event.id);
        continue;
      }
      const pitches = event.pitches.flatMap((p, i) => (i === at ? [] : [withTab(p, { string: places[i]?.string ?? null })]));
      edits.record('event', selection.track, selection.clip, event, { ...event, pitches });
    }
  });
  return alone.size === 0 ? ops : [...ops, ...removeNotes(song, { ...selection, events: alone })];
}

/**
 * Changes how notes are played. A link needs the next note on the same string: both get the first string on which that is possible, and a note that has
 * nothing after it gets none. With a string, only what is on that one is changed.
 */
export function setTechnique(
  song: Song,
  selection: Selection,
  change: Partial<{ readonly [K in keyof Technique]: Technique[K] | null }>,
  only: number | null = null,
): readonly Op[] {
  const { track: id, clip } = selection;
  const { tab } = song.tracks[id];
  if (tab === null) return [];
  return collect(song, (edits) => {
    for (const { id: name } of selected(edits, selection)) {
      const fingering = fingeringOf(edits.clip(id, clip), tab);
      const event = edits.clip(id, clip).events[name];
      const places = fingering.get(name) ?? [];
      const isMeant = (i: number): boolean => only === null || places[i]?.string === only;
      const merged = (pitch: Pitch): Technique =>
        Object.fromEntries(Object.entries({ ...pitch.technique, ...change }).filter(([, value]) => value !== null)) as Technique;
      const link = TAB_LINKS.find((l): l is TabLink => l === change.link);
      if (link === undefined) {
        edits.record('event', id, clip, event, { ...event, pitches: event.pitches.map((p, i) => (isMeant(i) ? withTab(p, { technique: merged(p) }) : p)) });
        continue;
      }
      const end = add(event.at, event.length);
      const next = Object.values(edits.clip(id, clip).events).find((e) => e.staff === event.staff && e.voice === event.voice && compare(e.at, end) === 0);
      if (next === undefined) continue;
      const taken = new Set<number>();
      const targets = [...next.pitches];
      // From the lowest: each pitch is led to the one at its place in the next chord.
      const pitches = event.pitches.map((p, i) => {
        if (!isMeant(i)) return p;
        const to = next.pitches[Math.min(i, next.pitches.length - 1)];
        const order = [places[i]?.string, ...tab.tuning.map((_, s) => s + 1)];
        const string = i >= next.pitches.length ? undefined
          : order.find((s) => s !== undefined && !taken.has(s) && fretOf(tab, s, toMidi(p)) !== null && fretOf(tab, s, toMidi(to)) !== null && toMidi(p) !== toMidi(to));
        if (string === undefined) return p;
        taken.add(string);
        targets[i] = withTab(to, { string });
        return withTab(p, { string, technique: merged(p) });
      });
      if (taken.size === 0) continue;
      edits.record('event', id, clip, event, { ...event, pitches });
      edits.record('event', id, clip, next, { ...next, pitches: targets });
    }
  });
}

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
      let end = add(event.at, length);
      const now = add(event.at, event.length);
      if (compare(end, now) > 0) {
        end = edits.reach(track, clip, end);
        if (compare(end, now) <= 0) continue;
        edits.clear({ track, clip, staff: event.staff, voice: event.voice }, now, end);
      }
      const { [id]: current } = edits.clip(track, clip).events;
      if (current !== undefined) edits.record('event', track, clip, current, { ...current, length: subtract(end, current.at) });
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
    const end = edits.reach(track, clip, add(at, fragment.length));
    /** What comes behind the end of a clip that can't become longer is left out. */
    const fits = (r: { readonly at: Fraction; readonly length: Fraction }) => compare(add(at, add(r.at, r.length)), end) <= 0;
    const staffOf = (r: { readonly staff: number }) => Math.min(r.staff, staves - 1);
    const voices = new Set(fragment.events.map((e) => `${staffOf(e)}:${e.voice}`));
    for (const voice of voices) {
      const [staff, number] = voice.split(':').map(Number);
      edits.clear({ track, clip, staff, voice: number }, at, end);
    }
    const ids = new Map<string, string>();
    for (const tuplet of fragment.tuplets.filter(fits)) {
      edits.record('tuplet', track, clip, null, { ...tuplet, id: newId(), staff: staffOf(tuplet), at: add(at, tuplet.at) });
    }
    for (const event of fragment.events) {
      const start = add(at, event.at);
      if (compare(start, end) >= 0) continue;
      const id = newId();
      ids.set(event.id, id);
      const length = earliest(event.length, subtract(end, start));
      edits.record('event', track, clip, null, { ...event, id, staff: staffOf(event), at: start, length });
    }
    for (const slur of fragment.slurs) {
      const [from, to] = [ids.get(slur.from), ids.get(slur.to)];
      if (from !== undefined && to !== undefined) edits.record('slur', track, clip, null, { id: newId(), from, to });
    }
  });
}

/** Without effects, lines, a sound of its own and strings when they are not named. */
export type NewTrack = Omit<TrackProps, 'id' | 'order' | 'effects' | 'automation' | 'synth' | 'tab'> & Partial<Pick<TrackProps, 'effects' | 'automation' | 'synth' | 'tab'>>;

/** Adds a track with one clip that is as long as the song. */
export function addTrack(song: Song, props: NewTrack, newId: NewId): readonly Op[] {
  const id = newId();
  const clip = newId();
  const placement = newId();
  const order = Math.max(-1, ...Object.values(song.tracks).map((t) => t.order)) + 1;
  return [
    { type: 'track', track: id, before: null, after: { effects: NO_EFFECTS, automation: NO_AUTOMATION, synth: null, tab: null, ...props, id, order } },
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
    ...Object.values(track.clips).map((clip) => gone('clip', clip.id, clipProps(clip))),
    { type: 'track', track: id, before: trackProps(track), after: null },
  ];
}

export function changeTrack(song: Song, id: string, change: Partial<Omit<TrackProps, 'id'>>): readonly Op[] {
  const track = song.tracks[id];
  if (track === undefined) return [];
  const before = trackProps(track);
  return [{ type: 'track', track: id, before, after: { ...before, ...change } }];
}

/** Puts a point on a line of a track, inside the song and the range of the line. `from`: the point that moves there. */
export function setPoint(song: Song, id: string, what: Automated, point: AutomationPoint, from: Fraction | null = null): readonly Op[] {
  const track = song.tracks[id];
  if (track === undefined) return [];
  const [low, high] = rangeOf(what);
  const at = latest(ZERO, earliest(point.at, barStart(song, song.bars)));
  const value = Math.min(high, Math.max(low, point.value));
  const points = track.automation[what];
  const there = points.find((p) => compare(p.at, at) === 0);
  if (there?.value === value && (from === null || compare(from, at) === 0)) return [];
  const next = withPoint(from === null ? points : withoutPoint(points, from), { at, value });
  return next.length > MAX_POINTS ? [] : changeTrack(song, id, { automation: { ...track.automation, [what]: next } });
}

/** Takes a point off a line, or the whole line when none is named. */
export function removePoint(song: Song, id: string, what: Automated, at: Fraction | null = null): readonly Op[] {
  const track = song.tracks[id];
  const points = track?.automation[what] ?? [];
  const rest = at === null ? [] : withoutPoint(points, at);
  return rest.length === points.length ? [] : changeTrack(song, id, { automation: { ...track.automation, [what]: rest } });
}

/** Empty bars before `bar`. A clip that is played in more places gets them only here, so there it becomes one of its own (D48). */
export function insertBars(song: Song, bar: number, count: number, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    const at = barStart(song, bar);
    freeOfBars(edits, at, newId);
    edits.push(barsOp(bar, count, at, barLength(meterAt(song, Math.max(0, bar - 1)))));
  });
}

/** Removes bars with what starts in them. A note that sounds into them ends there. */
export function deleteBars(song: Song, bar: number, count: number, newId: NewId): readonly Op[] {
  const last = Math.min(bar + count, song.bars);
  if (last <= bar || last - bar >= song.bars) return [];
  return collect(song, (edits) => {
    const from = barStart(song, bar);
    const to = barStart(song, last);
    const length = subtract(to, from);
    // What is left is a clip that goes on after the bars, or one that is not in them.
    cutBars(edits, from, to, newId);
    for (const track of Object.values(edits.song.tracks)) {
      const automation = clearLines(track.automation, from, to);
      if (automation !== track.automation) for (const op of changeTrack(edits.song, track.id, { automation })) edits.push(op);
      for (const placement of Object.values(track.placements)) {
        const clip = track.clips[placement.clip];
        const [start, end] = [subtract(from, placement.at), subtract(to, placement.at)];
        if (compare(start, ZERO) < 0 || (clip.length !== null && compare(start, clip.length) >= 0)) continue;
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

export const setMix = (song: Song, mix: Partial<SongProps['mix']>): readonly Op[] => collect(song, (edits) => edits.props({ mix: { ...song.mix, ...mix } }));

export function setTempo(song: Song, at: Fraction, bpm: number): readonly Op[] {
  const tempos = [...song.tempos.filter((t) => compare(t.at, at) !== 0), { at, bpm: Math.min(400, Math.max(10, bpm)) }];
  return collect(song, (edits) => edits.props({ tempos: tempos.sort((a, b) => compare(a.at, b.at)) }));
}
