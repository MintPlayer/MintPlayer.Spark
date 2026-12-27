import type { BarsOp, Clip, Op, RecordKind, RecordOp, Song, SongProps, Track, TrackProps } from '@mintplayer/music-model';
import { emptySong, trackProps } from '@mintplayer/music-model';
import { validateOps, validateSong } from '@mintplayer/music-formats';

// A song as the server has it (docs/mintbeats_PRD.md §4.7): the shared properties, and per track its own properties and a flat list of records. A save
// says what became of what it changed. The server reads none of it, so what comes from it is checked here.

export type SongRole = 'Owner' | 'Editor' | 'Viewer';

export interface RecordChange {
  readonly kind: RecordKind;
  readonly track: string;
  /** The clip an event, tuplet or slur is in. */
  readonly clip?: string;
  readonly id: string;
  /** Null: it is gone. */
  readonly value: unknown;
}

export interface TrackChange {
  readonly id: string;
  readonly value: unknown;
}

export type BarsChange = Omit<BarsOp, 'type'>;

export interface SongChanges {
  readonly head?: unknown;
  readonly bars?: BarsChange;
  readonly tracks?: readonly TrackChange[];
  readonly records?: readonly RecordChange[];
}

export interface StoredTrack {
  readonly id: string;
  readonly track: unknown;
  readonly records: readonly Omit<RecordChange, 'track'>[];
}

/** What `GET content` and the play page's read have in common. */
export interface StoredSong {
  readonly head: unknown;
  readonly tracks: readonly StoredTrack[];
}

export interface SongContent extends StoredSong {
  readonly version: number;
  readonly title: string;
  readonly role: SongRole;
}

const LISTS = { event: 'events', tuplet: 'tuplets', slur: 'slurs' } as const;
type InClip = keyof typeof LISTS;
const IN_CLIP: readonly InClip[] = ['event', 'tuplet', 'slur'];

const isInClip = (kind: RecordKind): kind is InClip => kind in LISTS;

/** Whether two values are the same as JSON, whatever the order of their members. */
export function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const names = Object.keys(left);
  return names.length === Object.keys(right).length && names.every((name) => Object.hasOwn(right, name) && isSame(left[name], right[name]));
}

export function propsOf(song: SongProps): SongProps {
  const { bars, tempos, meters, keys, repeats } = song;
  return { bars, tempos, meters, keys, repeats };
}

/** The song that the server has. It throws when that isn't one. */
export function songOf(stored: StoredSong): Song {
  const tracks: Record<string, unknown> = {};
  for (const { id, track, records } of stored.tracks) {
    const clips: Record<string, Record<string, unknown>> = {};
    for (const { kind, id: name, value } of records) if (kind === 'clip') clips[name] = { ...(value as object), events: {}, tuplets: {}, slurs: {} };
    const placements: Record<string, unknown> = {};
    for (const { kind, clip, id: name, value } of records) {
      if (kind === 'placement') placements[name] = value;
      else if (kind !== 'clip' && isInClip(kind)) (clips[clip ?? '']?.[LISTS[kind]] as Record<string, unknown> | undefined)![name] = value;
    }
    tracks[id] = { ...(track as object), clips, placements };
  }
  const checked = validateSong({ ...(stored.head === null ? propsOf(emptySong()) : (stored.head as object)), tracks });
  if (!checked.ok) throw new Error(`The song can't be read: ${checked.error.path} ${checked.error.reason}`);
  return checked.value;
}

const clipProps = ({ id, length }: Clip): object => ({ id, length });

/** What a save has to say for the server to have `after` where it had `before`. What the two share is the same object, so this costs what changed. */
export function changesBetween(before: Song, after: Song): SongChanges {
  const tracks: TrackChange[] = [];
  const records: RecordChange[] = [];

  const compare = (kind: RecordKind, track: string, clip: string | undefined, was: Readonly<Record<string, object>>, is: Readonly<Record<string, object>>): void => {
    if (was === is) return;
    const place = { kind, track, ...(clip === undefined ? {} : { clip }) };
    for (const [id, value] of Object.entries(is)) if (was[id] !== value && !isSame(was[id], value)) records.push({ ...place, id, value });
    for (const id of Object.keys(was)) if (!Object.hasOwn(is, id)) records.push({ ...place, id, value: null });
  };
  const propsByClip = (track: Track | undefined): Record<string, object> =>
    Object.fromEntries(Object.values(track?.clips ?? {}).map((clip) => [clip.id, clipProps(clip)]));

  for (const [id, track] of Object.entries(after.tracks)) {
    const was = before.tracks[id] as Track | undefined;
    if (was === track) continue;
    const props = trackProps(track);
    if (was === undefined || !isSame(trackProps(was), props)) tracks.push({ id, value: props });
    if (was?.clips !== track.clips) {
      compare('clip', id, undefined, propsByClip(was), propsByClip(track));
      for (const clip of new Set([...Object.keys(was?.clips ?? {}), ...Object.keys(track.clips)])) {
        for (const kind of IN_CLIP) compare(kind, id, clip, was?.clips[clip]?.[LISTS[kind]] ?? {}, track.clips[clip]?.[LISTS[kind]] ?? {});
      }
    }
    compare('placement', id, undefined, was?.placements ?? {}, track.placements);
  }
  for (const id of Object.keys(before.tracks)) if (!Object.hasOwn(after.tracks, id)) tracks.push({ id, value: null });

  const head = propsOf(after);
  return {
    ...(isSame(propsOf(before), head) ? {} : { head }),
    ...(tracks.length === 0 ? {} : { tracks }),
    ...(records.length === 0 ? {} : { records }),
  };
}

export const isEmpty = (changes: SongChanges): boolean => Object.keys(changes).length === 0;

/**
 * Somebody else's save as edits of `song`, the song it was made on. Bars that came in or went are one edit, so undo steps can move along; what the save
 * says beside that is already so after it. It throws when they aren't edits.
 */
export function opsOf(song: Song, changes: SongChanges, apply: (song: Song, ops: readonly Op[]) => Song): readonly Op[] {
  const structural: Op[] = changes.bars === undefined ? [] : [{ type: 'bars', ...changes.bars }];
  const base = structural.length === 0 ? song : apply(song, checked(structural));
  return [...structural, ...checked(recordOps(base, changes))];
}

/** The edits that make `after` of `before`, whatever lies between them: going back to a named version (D45). */
export const opsTo = (before: Song, after: Song, apply: (song: Song, ops: readonly Op[]) => Song): readonly Op[] =>
  opsOf(before, changesBetween(before, after), apply);

function checked(ops: readonly Op[]): readonly Op[] {
  const result = validateOps(ops);
  if (!result.ok) throw new Error(`A save can't be read: ${result.error.path} ${result.error.reason}`);
  return result.value;
}

function recordOps(song: Song, changes: SongChanges): readonly Op[] {
  const made: Op[] = [];
  const upserts: Op[] = [];
  const deletes: Op[] = [];
  const goneClips: Op[] = [];
  const goneTracks: Op[] = [];

  if (changes.head !== undefined) {
    const [was, is] = [propsOf(song), changes.head as SongProps];
    const names = (Object.keys(was) as (keyof SongProps)[]).filter((name) => !isSame(was[name], is[name]));
    const pick = (props: SongProps): Partial<SongProps> => Object.fromEntries(names.map((name) => [name, props[name]]));
    if (names.length > 0) made.push({ type: 'song', before: pick(was), after: pick(is) });
  }

  const removed = new Set<string>();
  for (const { id, value } of changes.tracks ?? []) {
    const was = song.tracks[id] as Track | undefined;
    const before = was === undefined ? null : trackProps(was);
    if (value === null) {
      removed.add(id);
      if (was === undefined) continue;
      for (const [kind, clip, record] of recordsOf(was)) (kind === 'clip' ? goneClips : deletes).push(recordOp(kind, id, clip, record, null));
      goneTracks.push({ type: 'track', track: id, before, after: null });
    } else if (!isSame(before, value)) {
      made.push({ type: 'track', track: id, before, after: value as TrackProps });
    }
  }

  for (const { kind, track, clip, id, value } of changes.records ?? []) {
    if (removed.has(track)) continue;
    const owner = song.tracks[track] as Track | undefined;
    const before = findRecord(owner, kind, clip, id);
    if (value === null ? before === null : isSame(before, value)) continue;
    const within = clip ?? (kind === 'clip' ? id : ((value ?? before) as { readonly clip: string }).clip);
    const op = { type: 'record', kind, track, clip: within, id, before, after: value } as RecordOp;
    if (value === null) (kind === 'clip' ? goneClips : deletes).push(op);
    else if (kind === 'clip') made.push(op);
    else upserts.push(op);
  }
  return [...made, ...upserts, ...deletes, ...goneClips, ...goneTracks];
}

const recordOp = (kind: RecordKind, track: string, clip: string, before: { readonly id: string }, after: null): RecordOp =>
  ({ type: 'record', kind, track, clip, id: before.id, before, after }) as RecordOp;

function* recordsOf(track: Track): Generator<readonly [RecordKind, string, { readonly id: string }]> {
  for (const clip of Object.values(track.clips)) {
    for (const kind of IN_CLIP) for (const record of Object.values(clip[LISTS[kind]])) yield [kind, clip.id, record];
    yield ['clip', clip.id, clipProps(clip) as { id: string }];
  }
  for (const placement of Object.values(track.placements)) yield ['placement', placement.clip, placement];
}

function findRecord(track: Track | undefined, kind: RecordKind, clip: string | undefined, id: string): object | null {
  if (track === undefined) return null;
  if (kind === 'placement') return track.placements[id] ?? null;
  if (kind === 'clip') return track.clips[id] === undefined ? null : clipProps(track.clips[id]);
  return track.clips[clip ?? '']?.[LISTS[kind]][id] ?? null;
}
