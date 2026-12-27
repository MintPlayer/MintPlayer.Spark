import type { Automation } from './automation';
import { mapLines, NO_AUTOMATION } from './automation';
import type { Fraction } from './fraction';
import { add, compare, equals, fraction, subtract, ZERO } from './fraction';
import type { Clip, ClipProps, NoteEvent, Placement, Slur, Song, SongProps, Track, TrackProps, Tuplet } from './song';

// The edits of a song. Each one holds what was there and what comes, so its inverse needs nothing else (PRD D6). Inserting or removing bars is one
// edit: the notes after them move along, and so do the undo steps that wait (transform).

/** What each kind of record in a track is. */
export interface RecordKinds {
  readonly clip: ClipProps;
  readonly placement: Placement;
  readonly event: NoteEvent;
  readonly tuplet: Tuplet;
  readonly slur: Slur;
}

export type RecordKind = keyof RecordKinds;

export interface SongOp {
  readonly type: 'song';
  readonly before: Partial<SongProps>;
  readonly after: Partial<SongProps>;
}

/** Null: the track isn't there. Its records are removed first and added after it, by edits of their own. */
export interface TrackOp {
  readonly type: 'track';
  readonly track: string;
  readonly before: TrackProps | null;
  readonly after: TrackProps | null;
}

export type RecordOp = {
  readonly [K in RecordKind]: {
    readonly type: 'record';
    readonly kind: K;
    readonly track: string;
    /** The clip it is in; for a clip or a placement, that clip. */
    readonly clip: string;
    readonly id: string;
    readonly before: RecordKinds[K] | null;
    readonly after: RecordKinds[K] | null;
  };
}[RecordKind];

/** Empty bars that come in before `bar`, or that go when `count` is negative. Nothing may start in bars that go: commands clear them first. */
export interface BarsOp {
  readonly type: 'bars';
  readonly bar: number;
  readonly count: number;
  readonly at: Fraction;
  /** The length of all of them, always positive. */
  readonly length: Fraction;
}

export type Op = SongOp | TrackOp | RecordOp | BarsOp;

/** The part that holds what the tracks share, for the leases (PRD D7). Every track is a part of its own. */
export const SONG_PART = 'song';

/** The parts that somebody has to hold to make these edits. */
export function partsOf(song: Song, ops: readonly Op[]): ReadonlySet<string> {
  const parts = new Set<string>();
  for (const op of ops) {
    if (op.type === 'song') parts.add(SONG_PART);
    else if (op.type === 'record') parts.add(op.track);
    else if (op.type === 'track') {
      parts.add(op.track);
      if (op.before === null || op.after === null) parts.add(SONG_PART);
    } else {
      parts.add(SONG_PART);
      for (const id of Object.keys(song.tracks)) parts.add(id);
    }
  }
  return parts;
}

export function invert(ops: readonly Op[]): readonly Op[] {
  return ops.toReversed().map((op): Op => {
    if (op.type === 'bars') return { ...op, count: -op.count };
    return { ...op, before: op.after, after: op.before } as Op;
  });
}

type Shift = (time: Fraction) => Fraction | null;

/** Where a time goes when bars come in or go. Null: it was in bars that go. */
function shiftTime(op: BarsOp, from: Fraction): Shift {
  const at = subtract(op.at, from);
  if (op.count > 0) return (time) => (compare(time, at) >= 0 ? add(time, op.length) : time);
  const end = add(at, op.length);
  return (time) => (compare(time, at) < 0 ? time : compare(time, end) >= 0 ? subtract(time, op.length) : null);
}

/** Where a bar goes. The first bar's tempo, meter and key stay with the first bar, whatever comes in before it. */
function shiftBar(op: BarsOp, bar: number): number | null {
  if (bar < Math.max(op.bar, 1)) return bar;
  if (op.count > 0) return bar + op.count;
  return bar >= op.bar - op.count ? bar + op.count : null;
}

/** The bar after the last one of a repeat: bars that come in right behind it are not in it. */
function shiftEnd(op: BarsOp, to: number): number {
  if (to <= op.bar) return to;
  return op.count > 0 ? to + op.count : Math.max(op.bar, to + op.count);
}

function shiftProps(op: BarsOp, props: Partial<SongProps>): Partial<SongProps> | null {
  let lost = false;
  const keep = <T>(value: T | null, fallback: T): T => {
    if (value === null) lost = true;
    return value ?? fallback;
  };
  const moved = shiftTime(op, ZERO);
  const span = <T extends { readonly from: number; readonly to: number }>(s: T): T => ({
    ...s,
    from: s.from === 0 ? 0 : keep(shiftBar(op, s.from), 0),
    to: shiftEnd(op, s.to),
  });
  const next = {
    ...(props.bars === undefined ? {} : { bars: props.bars + op.count }),
    ...(props.tempos === undefined ? {} : { tempos: props.tempos.map((t) => (t.at[0] === 0 ? t : { ...t, at: keep(moved(t.at), ZERO) })) }),
    ...(props.meters === undefined ? {} : { meters: props.meters.map((m) => ({ ...m, bar: keep(shiftBar(op, m.bar), 0) })) }),
    ...(props.keys === undefined ? {} : { keys: props.keys.map((k) => ({ ...k, bar: keep(shiftBar(op, k.bar), 0) })) }),
    ...(props.repeats === undefined ? {} : { repeats: props.repeats.map((r) => ({ ...span(r), endings: r.endings.map(span) })) }),
    ...(props.mix === undefined ? {} : { mix: props.mix }),
  };
  // A change that comes to stand where another one is, at the start: they can't both be there.
  const inOrder = <T>(list: readonly T[] | undefined, isAfter: (a: T, b: T) => boolean): boolean =>
    list === undefined || list.every((mark, i) => i === 0 || isAfter(mark, list[i - 1]));
  const byBar = (a: { readonly bar: number }, b: { readonly bar: number }): boolean => a.bar > b.bar;
  if (!inOrder(next.tempos, (a, b) => compare(a.at, b.at) > 0) || !inOrder(next.meters, byBar) || !inOrder(next.keys, byBar)) return null;
  return lost ? null : next;
}

/** A placement moves as a whole when it starts after the bars; a clip that is as long as the song always has them inside. */
const placementMoves = (op: BarsOp, at: Fraction, clip: ClipProps | undefined): boolean =>
  (at[0] > 0 || (clip?.length ?? null) !== null) && compare(at, op.count > 0 ? op.at : add(op.at, op.length)) >= 0;

/** Where the bars are inside a clip: the place it starts from, or null when they are outside it. */
function clipStart(op: BarsOp, track: Track, clip: ClipProps): Fraction | null {
  const inside = Object.values(track.placements).filter(
    (p) =>
      p.clip === clip.id &&
      !placementMoves(op, p.at, clip) &&
      compare(p.at, op.at) <= 0 &&
      (clip.length === null || compare(add(p.at, clip.length), op.at) > 0),
  );
  if (inside.length === 0) return null;
  // The commands make them unique first (PRD D48).
  if (inside.length > 1) throw new Error(`The clip ${clip.id} is used more than once around bar ${op.bar}`);
  return inside[0].at;
}

const shiftLength = (op: BarsOp, length: Fraction | null): Fraction | null =>
  length === null ? null : op.count > 0 ? add(length, op.length) : subtract(length, op.length);

function shiftAll<T extends { readonly at: Fraction }>(records: Readonly<Record<string, T>>, shift: Shift): Record<string, T> {
  const next: Record<string, T> = {};
  for (const [id, record] of Object.entries(records)) {
    const at = shift(record.at);
    if (at === null) throw new Error(`${id} starts in bars that are removed`);
    next[id] = at === record.at ? record : { ...record, at };
  }
  return next;
}

/** The points of the lines move along; null when one is in bars that go. */
function shiftLines(op: BarsOp, automation: Automation): Automation | null {
  const shift = shiftTime(op, ZERO);
  return mapLines(automation, (points) => {
    const next = points.map((p) => ({ ...p, at: shift(p.at) }));
    return next.some((p) => p.at === null) ? null : (next as typeof points);
  });
}

function shiftTrack(op: BarsOp, track: Track): Track {
  const automation = shiftLines(op, track.automation);
  if (automation === null) throw new Error(`A line of ${track.id} has a point in bars that are removed`);
  const clips: Record<string, Clip> = {};
  for (const clip of Object.values(track.clips)) {
    const start = clipStart(op, track, clip);
    if (start === null) {
      clips[clip.id] = clip;
      continue;
    }
    const shift = shiftTime(op, start);
    clips[clip.id] = { ...clip, length: shiftLength(op, clip.length), events: shiftAll(clip.events, shift), tuplets: shiftAll(clip.tuplets, shift) };
  }
  const placements = Object.fromEntries(
    Object.values(track.placements).map((p) => {
      if (!placementMoves(op, p.at, track.clips[p.clip])) return [p.id, p];
      return [p.id, { ...p, at: op.count > 0 ? add(p.at, op.length) : subtract(p.at, op.length) }];
    }),
  );
  return { ...track, automation, clips, placements };
}

const LISTS = { event: 'events', tuplet: 'tuplets', slur: 'slurs' } as const;

/** The song after the edits. The one before is left as it was; what no edit touches is shared by both. */
export function apply(song: Song, ops: readonly Op[]): Song {
  // Each list is copied once, however many edits there are in it.
  const own = new Set<object>();
  const copy = <T extends object>(value: T): T => {
    if (own.has(value)) return value;
    const next = { ...value };
    own.add(next);
    return next;
  };
  type Mutable<T> = { -readonly [K in keyof T]: T[K] };

  let next: Mutable<Song> = { ...song };
  const tracks = (): Record<string, Track> => (next.tracks = copy(next.tracks));
  const track = (id: string): Mutable<Track> => {
    const found = next.tracks[id];
    if (found === undefined) throw new Error(`There is no track ${id}`);
    return (tracks()[id] = copy(found));
  };

  for (const op of ops) {
    if (op.type === 'song') next = { ...next, ...op.after };
    else if (op.type === 'track') {
      if (op.after === null) delete tracks()[op.track];
      else tracks()[op.track] = { ...(next.tracks[op.track] ?? { clips: {}, placements: {} }), ...op.after };
    } else if (op.type === 'bars') {
      const props = shiftProps(op, next);
      if (props === null) throw new Error(`A tempo, meter or key starts in bars that are removed, or right after them where there is one`);
      next = { ...next, ...props, tracks: Object.fromEntries(Object.values(next.tracks).map((t) => [t.id, shiftTrack(op, t)])) };
    } else {
      const owner = track(op.track);
      if (op.kind === 'placement') {
        const placements: Record<string, Placement> = (owner.placements = copy(owner.placements));
        if (op.after === null) delete placements[op.id];
        else placements[op.id] = op.after;
        continue;
      }
      const clips: Record<string, Clip> = (owner.clips = copy(owner.clips));
      if (op.kind === 'clip') {
        if (op.after === null) delete clips[op.id];
        else clips[op.id] = { ...(clips[op.id] ?? { events: {}, tuplets: {}, slurs: {} }), ...op.after };
        continue;
      }
      if (clips[op.clip] === undefined) throw new Error(`There is no clip ${op.clip} in the track ${op.track}`);
      const clip = (clips[op.clip] = copy(clips[op.clip])) as unknown as Record<string, Record<string, unknown>>;
      const list = (clip[LISTS[op.kind]] = copy(clip[LISTS[op.kind]]));
      if (op.after === null) delete list[op.id];
      else list[op.id] = op.after;
    }
  }
  return next;
}

const sameRecord = (a: RecordOp, b: RecordOp): boolean => a.kind === b.kind && a.track === b.track && a.id === b.id;

function shiftRecord(op: RecordOp, bars: BarsOp, song: Song): RecordOp | null {
  const track = song.tracks[op.track];
  if (track === undefined || op.kind === 'slur') return op;
  const both = (change: (value: never) => object | null): RecordOp | null => {
    const before = op.before === null ? null : change(op.before as never);
    const after = op.after === null ? null : change(op.after as never);
    if ((before === null) !== (op.before === null) || (after === null) !== (op.after === null)) return null;
    return { ...op, before, after } as RecordOp;
  };
  if (op.kind === 'placement') {
    return both((p: Placement) =>
      placementMoves(bars, p.at, track.clips[p.clip]) ? { ...p, at: bars.count > 0 ? add(p.at, bars.length) : subtract(p.at, bars.length) } : p,
    );
  }
  // A clip that is gone has no place of its own any more: its notes can't be put back in the right bars. One that comes back, or comes in, is as long
  // as the song.
  const clip = track.clips[op.clip];
  if (clip === undefined) return op.kind === 'clip' && op.after?.length === null ? op : null;
  const start = clipStart(bars, track, clip);
  if (start === null) return op;
  if (op.kind === 'clip') return both((c: ClipProps) => ({ ...c, length: shiftLength(bars, c.length) }));
  const shift = shiftTime(bars, start);
  return both((r: NoteEvent | Tuplet) => {
    const at = shift(r.at);
    return at === null ? null : { ...r, at };
  });
}

/** An edit after another one, both made to `song`. `isLater`: of two that put bars in the same place, this one's come after the other's. */
function rebaseOne(op: Op, over: Op, song: Song, isLater: boolean): Op | null {
  if (over.type === 'song') {
    // Two changes to the same property: the other one is the later.
    return op.type === 'song' && Object.keys(op.after).some((name) => name in over.after) ? null : op;
  }
  if (over.type === 'track') {
    if (op.type === 'track' && op.track === over.track) return null;
    return over.after === null && op.type === 'record' && op.track === over.track ? null : op;
  }
  if (over.type === 'record') {
    if (op.type !== 'record') return op;
    if (sameRecord(op, over)) return null;
    return over.kind === 'clip' && over.after === null && op.track === over.track && op.clip === over.id ? null : op;
  }
  if (op.type === 'record') return shiftRecord(op, over, song);
  if (op.type === 'track') {
    const moved = (props: TrackProps | null): TrackProps | null | undefined => {
      if (props === null) return null;
      const automation = shiftLines(over, props.automation);
      return automation === null ? undefined : { ...props, automation };
    };
    const [before, after] = [moved(op.before), moved(op.after)];
    return before === undefined || after === undefined ? null : { ...op, before, after };
  }
  if (op.type === 'song') {
    const before = shiftProps(over, op.before);
    const after = shiftProps(over, op.after);
    return before === null || after === null ? null : { ...op, before, after };
  }
  // Bars against bars: two that overlap can't both be undone.
  if (isLater && op.bar === over.bar && op.count > 0 && over.count > 0) return { ...op, bar: op.bar + over.count, at: add(op.at, over.length) };
  if (op.bar <= over.bar) return op.count < 0 && op.bar - op.count > over.bar ? null : op.bar === over.bar && over.count < 0 ? null : op;
  if (over.count > 0) return { ...op, bar: op.bar + over.count, at: add(op.at, over.length) };
  return op.bar >= over.bar - over.count ? { ...op, bar: op.bar + over.count, at: subtract(op.at, over.length) } : null;
}

/** Two lists of edits that were made to the same song, each as it is after the other. */
export interface Transformed {
  readonly ops: readonly Op[];
  readonly over: readonly Op[];
}

/** Where the clips are is all that `transform` needs of a song. */
export function outline(song: Song): Song {
  const tracks = Object.values(song.tracks).map((track): [string, Track] => {
    const clips = Object.values(track.clips).map((clip): [string, Clip] => [clip.id, { ...clip, events: {}, tuplets: {}, slurs: {} }]);
    return [track.id, { ...track, automation: NO_AUTOMATION, clips: Object.fromEntries(clips) }];
  });
  return { ...song, tempos: [], meters: [], keys: [], repeats: [], tracks: Object.fromEntries(tracks) };
}

const isOutline = (op: Op): boolean => op.type === 'track' || op.type === 'bars' || (op.type === 'record' && (op.kind === 'clip' || op.kind === 'placement'));

/** An outline after the edits. */
export const applyOutline = (song: Song, ops: readonly Op[]): Song => apply(song, ops.filter(isOutline));

/**
 * These edits and somebody else's `over`, both made to `song`, each as it is after the other. Null: they can't both be made, because one changed or
 * removed what the other one is about.
 */
export function transform(ops: readonly Op[], over: readonly Op[], song: Song): Transformed | null {
  let mine = ops;
  const theirs: Op[] = [];
  /** Before `mine`, with the others that were handled. */
  let base = outline(song);
  for (const op of over) {
    let other = op;
    let state = base;
    const next: Op[] = [];
    for (const own of mine) {
      const moved = rebaseOne(own, other, state, false);
      const otherMoved = rebaseOne(other, own, state, true);
      if (moved === null || otherMoved === null) return null;
      next.push(moved);
      other = otherMoved;
      if (isOutline(own)) state = applyOutline(state, [own]);
    }
    mine = next;
    theirs.push(other);
    if (isOutline(op)) base = applyOutline(base, [op]);
  }
  return { ops: mine, over: theirs };
}

/** Whether two times are the same, null included. */
export const sameTime = (a: Fraction | null, b: Fraction | null): boolean => (a === null || b === null ? a === b : equals(a, b));

/** Bars that come in before `bar`, in the meter of the bar in front of them. */
export function barsOp(bar: number, count: number, at: Fraction, bars: Fraction): BarsOp {
  return { type: 'bars', bar, count, at, length: fraction(bars[0] * Math.abs(count), bars[1]) };
}
