import type { Clip, Op, RecordKind, Song, SongProps, Track } from '@mintplayer/music-model';
import { LIMITS } from '../limits';
import type { Check } from './fields';
import { fail, id, integer, Invalid, length, list, nullable, object, oneOf, shape, time } from './fields';
import { clipProps, noteEvent, placement, slur, SONG_PROPS, trackProps, tuplet } from './records';

// A song and edits that come from the server were made by other people's browsers: nothing in them is taken on trust.

export interface ValidationError {
  /** Where in the value, such as `song.tracks.a.order`. */
  readonly path: string;
  readonly reason: string;
}

export type Validated<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ValidationError };

function validated<T>(check: () => T): Validated<T> {
  try {
    return { ok: true, value: check() };
  } catch (error) {
    // Anything at all may be thrown by a value that was made to do harm, such as a getter.
    const known = error instanceof Invalid ? error : null;
    return { ok: false, error: { path: known?.path ?? '', reason: known?.reason ?? 'unreadable' } };
  }
}

/** A map of records by their id; `count` adds up over the whole song. */
function byId<T extends { readonly id: string }>(check: Check<T>, most: number): Check<Record<string, T>> {
  return (value, path) => {
    const source = object(value, path);
    const names = Object.keys(source);
    if (names.length > most) fail(path, `more than ${most}`);
    const result: Record<string, T> = {};
    for (const name of names) {
      id(name, `${path}.${name}`);
      const record = check(source[name], `${path}.${name}`);
      if (record.id !== name) fail(`${path}.${name}`, 'its id differs from its key');
      result[name] = record;
    }
    return result;
  };
}

const clip: Check<Clip> = (value, path) => {
  const props = clipProps(value, path);
  const source = object(value, path);
  return {
    ...props,
    events: byId(noteEvent, LIMITS.notes)(source['events'], `${path}.events`),
    tuplets: byId(tuplet, LIMITS.notes)(source['tuplets'], `${path}.tuplets`),
    slurs: byId(slur, LIMITS.notes)(source['slurs'], `${path}.slurs`),
  };
};

const track: Check<Track> = (value, path) => {
  const props = trackProps(value, path);
  const source = object(value, path);
  const clips = byId(clip, LIMITS.marks)(source['clips'], `${path}.clips`);
  const placements = byId(placement, LIMITS.marks)(source['placements'], `${path}.placements`);
  for (const placed of Object.values(placements)) {
    if (!Object.hasOwn(clips, placed.clip)) fail(`${path}.placements.${placed.id}`, 'its clip is not there');
  }
  for (const found of Object.values(clips)) {
    if (Object.values(found.events).some((e) => e.staff >= props.clefs.length)) fail(`${path}.clips.${found.id}`, 'a note has no staff');
  }
  return { ...props, clips, placements };
};

export function validateSong(value: unknown): Validated<Song> {
  return validated(() => {
    const source = object(value, 'song');
    const props = shape<SongProps>(SONG_PROPS)(source, 'song');
    const tracks = byId(track, LIMITS.tracks)(source['tracks'], 'song.tracks');
    let notes = 0;
    for (const found of Object.values(tracks)) {
      for (const each of Object.values(found.clips)) notes += Object.keys(each.events).length;
    }
    if (notes > LIMITS.notes) fail('song.tracks', `more than ${LIMITS.notes} notes`);
    return { ...props, tracks };
  });
}

/** Some of the song's properties, the same ones before and after. */
const someProps: Check<Partial<SongProps>> = (value, path) => {
  const source = object(value, path);
  const result: Record<string, unknown> = {};
  for (const [name, check] of Object.entries(SONG_PROPS) as [string, Check<unknown>][]) {
    if (Object.hasOwn(source, name)) result[name] = check(source[name], `${path}.${name}`);
  }
  return result as Partial<SongProps>;
};

const RECORDS: Readonly<Record<RecordKind, Check<{ readonly id: string }>>> = {
  clip: clipProps,
  placement,
  event: noteEvent,
  tuplet,
  slur,
};

const op: Check<Op> = (value, path) => {
  const source = object(value, path);
  const type = oneOf('song', 'track', 'record', 'bars')(source['type'], `${path}.type`);
  if (type === 'song') {
    const before = someProps(source['before'], `${path}.before`);
    const after = someProps(source['after'], `${path}.after`);
    if (Object.keys(before).sort().join() !== Object.keys(after).sort().join()) fail(path, 'before and after are about different things');
    return { type, before, after };
  }
  if (type === 'bars') {
    const count = integer(-LIMITS.bars, LIMITS.bars)(source['count'], `${path}.count`);
    if (count === 0) fail(`${path}.count`, 'no bars');
    return {
      type,
      bar: integer(0, LIMITS.bars)(source['bar'], `${path}.bar`),
      count,
      at: time(source['at'], `${path}.at`),
      length: length(source['length'], `${path}.length`),
    };
  }

  const owner = id(source['track'], `${path}.track`);
  if (type === 'track') {
    const before = nullable(trackProps)(source['before'], `${path}.before`);
    const after = nullable(trackProps)(source['after'], `${path}.after`);
    if ((before === null && after === null) || [before, after].some((t) => t !== null && t.id !== owner)) fail(path, 'not this track');
    return { type, track: owner, before, after };
  }
  const kind = oneOf('clip', 'placement', 'event', 'tuplet', 'slur')(source['kind'], `${path}.kind`);
  const recordId = id(source['id'], `${path}.id`);
  const clipId = id(source['clip'], `${path}.clip`);
  const before = nullable(RECORDS[kind])(source['before'], `${path}.before`);
  const after = nullable(RECORDS[kind])(source['after'], `${path}.after`);
  if ((before === null && after === null) || [before, after].some((r) => r !== null && r.id !== recordId)) fail(path, 'not this record');
  return { type, kind, track: owner, clip: clipId, id: recordId, before, after } as Op;
};

/** The shape of edits. Whether they fit the song they are applied to is for `apply` to say: it throws when they don't. */
export function validateOps(value: unknown): Validated<readonly Op[]> {
  return validated(() => list(op, LIMITS.operations)(value, 'ops'));
}
