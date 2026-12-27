import type { Edits, NewId } from './edits';
import { collect } from './edits';
import type { Fraction } from './fraction';
import { add, compare, earliest, equals, fraction, latest, multiply, subtract, ZERO } from './fraction';
import type { Op, RecordKind, RecordOp } from './ops';
import { toNumber } from './fraction';
import { scoreQuarters, scoreSeconds } from './playback';
import type { Clip, ClipAudio, NoteEvent, Placement, Song, SongProps, Track } from './song';
import { barAt, barStart, clipProps } from './song';

// Clips in the arrangement (docs/mintbeats_PRD.md D1, D47-D49). A clip that is placed more than once is linked: what changes in it changes in every place.
// Two clips of a track never overlap; what is put somewhere takes the place of what was there.

/** One place where a clip is played. */
export interface PlacementRef {
  readonly track: string;
  readonly placement: string;
}

export interface Placed {
  readonly track: Track;
  readonly placement: Placement;
  readonly clip: Clip;
  readonly start: Fraction;
  readonly end: Fraction;
  /** In how many places the clip is played. */
  readonly uses: number;
}

const usesOf = (track: Track, clip: string): number => Object.values(track.placements).filter((p) => p.clip === clip).length;

function placedOf(song: Song, track: Track, placement: Placement): Placed | null {
  const clip = track.clips[placement.clip] as Clip | undefined;
  if (clip === undefined) return null;
  const end = clip.length === null ? latest(placement.at, barStart(song, song.bars)) : add(placement.at, clip.length);
  return { track, placement, clip, start: placement.at, end, uses: usesOf(track, clip.id) };
}

export function findPlaced(song: Song, ref: PlacementRef): Placed | null {
  const track = song.tracks[ref.track] as Track | undefined;
  const placement = track?.placements[ref.placement];
  return track === undefined || placement === undefined ? null : placedOf(song, track, placement);
}

/** The clips of a track in the order in which they are played. */
export const placedIn = (song: Song, track: Track): readonly Placed[] =>
  Object.values(track.placements)
    .flatMap((p) => placedOf(song, track, p) ?? [])
    .sort((a, b) => compare(a.start, b.start));

/** The clip that is played at a time. One that is as long as the song also has what comes after the song's end. */
export const placedAt = (song: Song, track: Track, time: Fraction): Placed | null =>
  placedIn(song, track).find((p) => compare(p.start, time) <= 0 && (p.clip.length === null || compare(time, p.end) < 0)) ?? null;

/** Copies a stretch of a clip into another one, `offset` further. A note over an edge is cut there; a tuplet or slur over it is left out. */
function copyInto(edits: Edits, track: string, from: Clip, start: Fraction, stop: Fraction | null, into: string, offset: Fraction, newId: NewId): void {
  const ids = new Map<string, string>();
  for (const tuplet of Object.values(from.tuplets)) {
    if (compare(tuplet.at, start) < 0 || (stop !== null && compare(add(tuplet.at, tuplet.length), stop) > 0)) continue;
    edits.record('tuplet', track, into, null, { ...tuplet, id: newId(), at: add(subtract(tuplet.at, start), offset) });
  }
  for (const event of Object.values(from.events)) {
    const at = latest(event.at, start);
    const full = add(event.at, event.length);
    const end = stop === null ? full : earliest(full, stop);
    if (compare(at, end) >= 0) continue;
    const id = newId();
    const { played, lyrics, ...written } = event;
    // The end of a note that began before this has nothing of how that one was played, and its syllable was sung there.
    const isWhole = equals(at, event.at);
    if (isWhole) ids.set(event.id, id);
    edits.record('event', track, into, null, {
      ...written,
      id,
      at: add(subtract(at, start), offset),
      length: subtract(end, at),
      ...(played !== undefined && isWhole ? { played } : {}),
      ...(lyrics !== undefined && isWhole ? { lyrics } : {}),
    });
  }
  for (const slur of Object.values(from.slurs)) {
    const [first, last] = [ids.get(slur.from), ids.get(slur.to)];
    if (first !== undefined && last !== undefined) edits.record('slur', track, into, null, { id: newId(), from: first, to: last });
  }
}

function addClip(edits: Edits, track: string, length: Fraction | null, newId: NewId, audio?: ClipAudio): string {
  const id = newId();
  edits.push({ type: 'record', kind: 'clip', track, clip: id, id, before: null, after: clipProps({ id, length, ...(audio && { audio }) }) });
  return id;
}

/** The recording from a time inside a clip that is played at `start`: further on in the same file. */
const audioFrom = (song: SongProps, audio: ClipAudio, start: Fraction, offset: Fraction): ClipAudio => ({
  ...audio,
  start: audio.start + scoreSeconds(song, toNumber(start) * 4, toNumber(add(start, offset)) * 4),
});

/** A new clip with a stretch of the one in `placed`, placed at `at`. The place comes before the notes: those are moved along by where it is. */
function placeStretch(edits: Edits, track: string, clip: Clip, origin: Fraction, start: Fraction, stop: Fraction, at: Fraction, newId: NewId): string {
  const audio = clip.audio === undefined ? undefined : audioFrom(edits.song, clip.audio, origin, start);
  const id = addClip(edits, track, subtract(stop, start), newId, audio);
  const placement = newId();
  edits.place(track, null, { id: placement, clip: id, at });
  copyInto(edits, track, clip, start, stop, id, ZERO, newId);
  return placement;
}

/** Takes a clip out of a place, and out of the track when that was its last one. */
function takeOut(edits: Edits, track: string, placement: Placement): void {
  const owner = edits.song.tracks[track];
  const clip = owner.clips[placement.clip];
  const isLast = usesOf(owner, clip.id) === 1;
  if (isLast) {
    const gone = (kind: RecordKind, record: { readonly id: string }): void =>
      edits.push({ type: 'record', kind, track, clip: clip.id, id: record.id, before: record, after: null } as RecordOp);
    for (const slur of Object.values(clip.slurs)) gone('slur', slur);
    for (const tuplet of Object.values(clip.tuplets)) gone('tuplet', tuplet);
    for (const event of Object.values(clip.events)) gone('event', event);
  }
  edits.place(track, placement, null);
  if (isLast) edits.push({ type: 'record', kind: 'clip', track, clip: clip.id, id: clip.id, before: clipProps(clip), after: null });
}

/** Gives this place a clip of its own when it shares one. */
function alone(edits: Edits, ref: PlacementRef, newId: NewId): Placed {
  const placed = findPlaced(edits.song, ref);
  if (placed === null) throw new Error(`There is no place ${ref.placement} in the track ${ref.track}`);
  if (placed.uses === 1) return placed;
  const clip = addClip(edits, ref.track, placed.clip.length, newId, placed.clip.audio);
  edits.place(ref.track, placed.placement, { ...placed.placement, clip });
  copyInto(edits, ref.track, placed.clip, ZERO, placed.clip.length, clip, ZERO, newId);
  return findPlaced(edits.song, ref) as Placed;
}

/** Ends a clip that has no other place earlier than it did. */
function shorten(edits: Edits, track: string, clip: string, length: Fraction): void {
  const owner = edits.clip(track, clip);
  for (const tuplet of Object.values(owner.tuplets)) if (compare(add(tuplet.at, tuplet.length), length) > 0) edits.record('tuplet', track, clip, tuplet, null);
  for (const event of Object.values(owner.events)) {
    if (compare(event.at, length) >= 0) edits.dropEvent(track, clip, event);
    else if (compare(add(event.at, event.length), length) > 0) edits.record('event', track, clip, event, cutEvent(event, subtract(length, event.at)));
  }
  edits.push({ type: 'record', kind: 'clip', track, clip, id: clip, before: clipProps(owner), after: { ...clipProps(owner), length } });
}

/** A note that is written shorter also sounds shorter. */
function cutEvent(event: NoteEvent, length: Fraction): NoteEvent {
  const most = length[0] / length[1];
  return { ...event, length, ...(event.played === undefined ? {} : { played: { ...event.played, length: Math.min(event.played.length, most) } }) };
}

/** Cuts a clip in two at a time inside it. The name of the second place; null when nothing is left for it. */
function cut(edits: Edits, ref: PlacementRef, time: Fraction, newId: NewId): string | null {
  const { clip, start, end } = alone(edits, ref, newId);
  const offset = subtract(time, start);
  // The rest of a track that is still one clip is only kept when something is in it: an empty one says nothing.
  const isWhole = clip.length === null;
  const rest = Object.values(clip.events).some((e) => compare(add(e.at, e.length), offset) > 0);
  const second = isWhole && !rest ? null : placeStretch(edits, ref.track, clip, start, offset, subtract(end, start), time, newId);
  shorten(edits, ref.track, clip.id, offset);
  return second;
}

/** Makes a stretch of a track free of clips. */
function carve(edits: Edits, track: string, from: Fraction, to: Fraction, newId: NewId): void {
  for (;;) {
    const placed = placedIn(edits.song, edits.song.tracks[track]).find((p) => compare(p.start, to) < 0 && compare(p.end, from) > 0);
    if (placed === undefined) return;
    const ref = { track, placement: placed.placement.id };
    if (compare(placed.start, from) < 0) cut(edits, ref, from, newId);
    else {
      if (compare(placed.end, to) > 0) cut(edits, ref, to, newId);
      takeOut(edits, track, edits.song.tracks[track].placements[ref.placement]);
    }
  }
}

/** A clip that is as long as the song gets a length of its own: up to the end of its last bar with notes. */
function measured(edits: Edits, ref: PlacementRef): Placed | null {
  const placed = findPlaced(edits.song, ref);
  if (placed === null || placed.clip.length !== null) return placed;
  const end = Object.values(placed.clip.events).reduce((last, e) => latest(last, add(e.at, e.length)), ZERO);
  if (end[0] === 0) return null;
  const bar = barAt(edits.song, add(placed.start, end));
  const isEven = compare(barStart(edits.song, bar), add(placed.start, end)) === 0;
  shorten(edits, ref.track, placed.clip.id, subtract(barStart(edits.song, isEven ? bar : bar + 1), placed.start));
  return findPlaced(edits.song, ref);
}

/** Cuts a clip in two. A linked one becomes one of its own first, so the other places keep theirs. */
export function splitClip(song: Song, ref: PlacementRef, time: Fraction, newId: NewId): readonly Op[] {
  const placed = findPlaced(song, ref);
  if (placed === null || compare(time, placed.start) <= 0 || compare(time, placed.end) >= 0) return [];
  return collect(song, (edits) => void cut(edits, ref, time, newId));
}

/** Joins a clip with the one that begins where it ends. */
export function joinClips(song: Song, ref: PlacementRef, newId: NewId): readonly Op[] {
  const placed = findPlaced(song, ref);
  const next = placed === null ? undefined : placedIn(song, placed.track).find((p) => equals(p.start, placed.end));
  if (placed === null || next === undefined || placed.clip.length === null) return [];
  // Two recordings, or one and notes, don't fit in one clip.
  if (placed.clip.audio !== undefined || next.clip.audio !== undefined) return [];
  return collect(song, (edits) => {
    const { clip } = alone(edits, ref, newId);
    const before = { id: clip.id, length: clip.length };
    const length = subtract(next.end, placed.start);
    edits.push({ type: 'record', kind: 'clip', track: ref.track, clip: clip.id, id: clip.id, before, after: { id: clip.id, length } });
    copyInto(edits, ref.track, next.clip, ZERO, subtract(next.end, next.start), clip.id, subtract(next.start, placed.start), newId);
    takeOut(edits, ref.track, next.placement);
  });
}

/** Plays a clip so many times more, right after it. All of them are linked. */
export function repeatClip(song: Song, ref: PlacementRef, times: number, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    const placed = measured(edits, ref);
    if (placed === null || times < 1) return;
    const length = subtract(placed.end, placed.start);
    const end = add(placed.end, multiply(length, fraction(times)));
    carve(edits, ref.track, placed.end, end, newId);
    for (let i = 0; i < times; i++) {
      edits.place(ref.track, null, { id: newId(), clip: placed.clip.id, at: add(placed.end, multiply(length, fraction(i))) });
    }
    edits.grow(end);
  });
}

/** Puts a clip elsewhere in its track; with `copy` a linked one, while this one stays. */
export function moveClip(song: Song, ref: PlacementRef, to: Fraction, newId: NewId, copy = false): readonly Op[] {
  const from = findPlaced(song, ref);
  if (from === null || compare(to, ZERO) < 0 || equals(from.start, to)) return [];
  return collect(song, (edits) => {
    const placed = measured(edits, ref);
    if (placed === null) return;
    const end = add(to, subtract(placed.end, placed.start));
    // It waits behind everything while the place is made free: it doesn't stand in its own way, and its clip stays in the track.
    const all = placedIn(edits.song, edits.song.tracks[ref.track]);
    const aside = all.reduce((last, p) => latest(last, p.end), end);
    const waiting = { ...placed.placement, id: copy ? newId() : placed.placement.id, at: aside };
    edits.place(ref.track, copy ? null : placed.placement, waiting);
    carve(edits, ref.track, to, end, newId);
    edits.place(ref.track, waiting, { ...waiting, at: to });
    edits.grow(end);
  });
}

export const removeClip = (song: Song, ref: PlacementRef): readonly Op[] =>
  collect(song, (edits) => {
    const placed = findPlaced(song, ref);
    if (placed !== null) takeOut(edits, ref.track, placed.placement);
  });

export function makeUnique(song: Song, ref: PlacementRef, newId: NewId): readonly Op[] {
  return findPlaced(song, ref) === null ? [] : collect(song, (edits) => void alone(edits, ref, newId));
}

/** Another length for the clip in this place. What it grows over goes. */
export function setClipLength(song: Song, ref: PlacementRef, length: Fraction, newId: NewId): readonly Op[] {
  const placed = findPlaced(song, ref);
  if (placed === null || length[0] <= 0 || (placed.clip.length !== null && equals(placed.clip.length, length))) return [];
  return collect(song, (edits) => {
    const { clip, start, end } = alone(edits, ref, newId);
    const stop = add(start, length);
    if (compare(stop, end) <= 0) return shorten(edits, ref.track, clip.id, length);
    carve(edits, ref.track, end, stop, newId);
    edits.push({ type: 'record', kind: 'clip', track: ref.track, clip: clip.id, id: clip.id, before: clipProps(clip), after: { ...clipProps(clip), length } });
    edits.grow(stop);
  });
}

/** An empty clip where the track has none yet. */
export function newClip(song: Song, track: string, at: Fraction, length: Fraction, newId: NewId): readonly Op[] {
  const owner = song.tracks[track] as Track | undefined;
  const end = add(at, length);
  if (owner === undefined || placedIn(song, owner).some((p) => compare(p.start, end) < 0 && compare(p.end, at) > 0)) return [];
  return collect(song, (edits) => {
    const clip = addClip(edits, track, length, newId);
    edits.place(track, null, { id: newId(), clip, at });
    edits.grow(end);
  });
}

/** Puts a recording in a track. What is there makes room, as when a clip is moved. */
export function placeAudio(song: Song, track: string, at: Fraction, audio: ClipAudio, newId: NewId): readonly Op[] {
  const left = audio.seconds - audio.start;
  if (song.tracks[track] === undefined || left <= 0) return [];
  // Up to a 64th more than it needs, so that its length is a time that can be written.
  const length = fraction(Math.max(1, Math.ceil(scoreQuarters(song, toNumber(at) * 4, left) * 16 - 1e-6)), 64);
  return collect(song, (edits) => {
    const end = add(at, length);
    carve(edits, track, at, end, newId);
    const clip = addClip(edits, track, length, newId, audio);
    edits.place(track, null, { id: newId(), clip, at });
    edits.grow(end);
  });
}

/** Another volume or name for the recording in this place; in a linked one, for all its places. */
export function changeAudio(song: Song, ref: PlacementRef, change: Partial<Pick<ClipAudio, 'volume' | 'name'>>): readonly Op[] {
  const clip = findPlaced(song, ref)?.clip;
  if (clip?.audio === undefined) return [];
  const before = clipProps(clip);
  return [{ type: 'record', kind: 'clip', track: ref.track, clip: clip.id, id: clip.id, before, after: { ...before, audio: { ...clip.audio, ...change } } }];
}

const SAMPLE = /^sample:([0-9a-f]{64}):(\d{1,3})$/;

/** The instrument that plays a recording on every key (D60). `key` is the one at which it sounds as it was recorded. */
export const sampleInstrument = (file: string, key: number): string => `sample:${file}:${key}`;

/** The recording that a track's instrument plays; null for an instrument of the bank. */
export function sampleOf(instrument: string): { readonly file: string; readonly key: number } | null {
  const found = SAMPLE.exec(instrument);
  return found === null || Number(found[2]) > 127 ? null : { file: found[1], key: Number(found[2]) };
}

/** The files a song plays, in its clips and as instruments. */
export function audioFiles(song: Song): ReadonlySet<string> {
  const files = new Set<string>();
  for (const track of Object.values(song.tracks)) {
    const sample = sampleOf(track.instrument);
    if (sample !== null) files.add(sample.file);
    for (const { audio } of Object.values(track.clips)) if (audio !== undefined) files.add(audio.file);
  }
  return files;
}

/** Makes these bars of a track a clip of their own, to repeat them or to play a pattern in them. */
export function isolate(song: Song, track: string, from: Fraction, to: Fraction, newId: NewId): readonly Op[] {
  return collect(song, (edits) => {
    for (const time of [from, to]) {
      const placed = placedAt(edits.song, edits.song.tracks[track], time);
      if (placed !== null && compare(placed.start, time) < 0 && compare(time, placed.end) < 0) {
        cut(edits, { track, placement: placed.placement.id }, time, newId);
      }
    }
    if (placedAt(edits.song, edits.song.tracks[track], from) === null) {
      const next = placedIn(edits.song, edits.song.tracks[track]).find((p) => compare(p.start, from) > 0);
      const stop = next === undefined ? to : earliest(to, next.start);
      const clip = addClip(edits, track, subtract(stop, from), newId);
      edits.place(track, null, { id: newId(), clip, at: from });
      edits.grow(stop);
    }
  });
}

/** Where a note at this time is written: the clip that is there, or else the one that ends in front of it, longer now, or a new one for the bar. */
export function clipToWrite(
  song: Song,
  track: string,
  time: Fraction,
  newId: NewId,
): { readonly ops: readonly Op[]; readonly clip: string; readonly start: Fraction } | null {
  const owner = song.tracks[track] as Track | undefined;
  if (owner === undefined) return null;
  const there = placedAt(song, owner, time);
  // A recording holds no notes.
  if (there?.clip.audio !== undefined) return null;
  if (there !== null) return { ops: [], clip: there.clip.id, start: there.start };
  const all = placedIn(song, owner);
  const before = all.findLast((p) => compare(p.end, time) <= 0);
  const after = all.find((p) => compare(p.start, time) > 0);
  const bar = barAt(song, time);
  const [from, to] = [barStart(song, bar), barStart(song, bar + 1)];
  const stop = after === undefined ? to : earliest(to, after.start);
  let found = { clip: '', start: ZERO };
  const ops = collect(song, (edits) => {
    if (before !== undefined && before.uses === 1 && before.clip.audio === undefined && compare(before.end, from) >= 0) {
      const props = { id: before.clip.id, length: before.clip.length };
      const longer = { id: before.clip.id, length: subtract(stop, before.start) };
      edits.push({ type: 'record', kind: 'clip', track, clip: before.clip.id, id: before.clip.id, before: props, after: longer });
      found = { clip: before.clip.id, start: before.start };
    } else {
      const start = before === undefined ? from : latest(from, before.end);
      const clip = addClip(edits, track, subtract(stop, start), newId);
      edits.place(track, null, { id: newId(), clip, at: start });
      found = { clip, start };
    }
    edits.grow(stop);
  });
  return { ops, ...found };
}

/** Before bars come in: a clip that has them inside, and is played elsewhere too, becomes one of its own here. */
export function freeOfBars(edits: Edits, at: Fraction, newId: NewId): void {
  for (const track of Object.values(edits.song.tracks)) {
    for (const placed of placedIn(edits.song, track)) {
      if (placed.uses > 1 && compare(placed.start, at) < 0 && compare(placed.end, at) > 0) alone(edits, { track: track.id, placement: placed.placement.id }, newId);
    }
  }
}

/** Before bars go: a clip in them goes, and one that begins or ends in them is cut there. */
export function cutBars(edits: Edits, from: Fraction, to: Fraction, newId: NewId): void {
  for (const { id: track } of Object.values(edits.song.tracks)) {
    for (const { clip, placement, start, end } of placedIn(edits.song, edits.song.tracks[track])) {
      if (clip.length === null || compare(end, from) <= 0 || compare(start, to) >= 0) continue;
      const ref = { track, placement: placement.id };
      const startsBefore = compare(start, from) < 0;
      const endsAfter = compare(end, to) > 0;
      if (!startsBefore && !endsAfter) takeOut(edits, track, placement);
      else {
        const own = alone(edits, ref, newId);
        if (startsBefore && endsAfter && own.clip.audio !== undefined) {
          // What is recorded in these bars goes with them.
          const audio = own.clip.audio;
          const second = addClip(edits, track, subtract(end, to), newId, audioFrom(edits.song, audio, start, subtract(to, start)));
          shorten(edits, track, own.clip.id, subtract(from, start));
          edits.place(track, null, { id: newId(), clip: second, at: to });
        } else if (!startsBefore) {
          placeStretch(edits, track, own.clip, start, subtract(to, start), subtract(end, start), to, newId);
          takeOut(edits, track, own.placement);
        } else if (!endsAfter) shorten(edits, track, own.clip.id, subtract(from, start));
      }
    }
  }
}
