import type { Fraction, Fragment, NewId, NoteEvent, Op, Slur, Song, SongProps, Track, Tuplet } from '@mintplayer/music-model';
import type { Mp3About } from '@mintplayer/music-mp3';
import { add, barAt, barStart, clipProps, compare, earliest, equals, removeTrack, subtract, trackProps, tracksOf, ZERO } from '@mintplayer/music-model';

// What import and export work out without a page or a server: the edits that put an imported song into the open one, the limits the server has,
// and the names and texts of exported files (docs/mintbeats_PRD.md D25-D27).

/** The server's quotas and limits (MintbeatsQuotas.cs, MintbeatsLimits). An import that would be refused is not made at all. */
export const SERVER_LIMITS = {
  tracks: 32,
  recordsPerTrack: 20_000,
  bars: 2_000,
  changes: 40_000,
  songBytes: 4 * 1024 * 1024,
} as const;

export type ImportRefusalCode = 'tooManyTracks' | 'tooManyRecords' | 'tooManyBars' | 'tooManyChanges' | 'songTooLarge';

export type ImportPlan =
  | { readonly ops: readonly Op[] }
  | { readonly refusal: { readonly code: ImportRefusalCode; readonly limit: number } };

/** A limit as a text says it: the size of a song in MB. */
export const limitShown = (code: string, limit: number): number => (code === 'songTooLarge' ? Math.round(limit / (1024 * 1024)) : limit);

export const noteCount = (song: Song): number =>
  Object.values(song.tracks).reduce((sum, track) => sum + Object.values(track.clips).reduce((n, clip) => n + Object.keys(clip.events).length, 0), 0);

/** Where the last note of a song ends. */
function endOf(song: Song): Fraction {
  let end: Fraction = ZERO;
  for (const track of Object.values(song.tracks)) {
    for (const placement of Object.values(track.placements)) {
      for (const event of Object.values(track.clips[placement.clip]?.events ?? {})) {
        const stop = add(placement.at, add(event.at, event.length));
        if (compare(stop, end) > 0) end = stop;
      }
    }
  }
  return end;
}

/** The bars it takes to hold what ends at `end`, with the song's own time signatures. */
function barsFor(song: Song, end: Fraction): number {
  const last = barAt(song, end);
  return compare(barStart(song, last), end) === 0 ? last : last + 1;
}

const SHARED = ['bars', 'tempos', 'meters', 'keys', 'repeats'] as const;

/** A track of the imported song as edits that add it, with ids of its own: the same file may be imported twice. */
function addImported(track: Track, order: number, newId: NewId): readonly Op[] {
  const id = newId();
  const clipIds = new Map(Object.keys(track.clips).map((clip) => [clip, newId()]));
  const ops: Op[] = [{ type: 'track', track: id, before: null, after: { ...trackProps(track), id, order } }];
  for (const clip of Object.values(track.clips)) {
    const to = clipIds.get(clip.id) as string;
    ops.push({ type: 'record', kind: 'clip', track: id, clip: to, id: to, before: null, after: { ...clipProps(clip), id: to } });
  }
  for (const placement of Object.values(track.placements)) {
    const clip = clipIds.get(placement.clip);
    if (clip === undefined) continue;
    const to = newId();
    ops.push({ type: 'record', kind: 'placement', track: id, clip, id: to, before: null, after: { ...placement, id: to, clip } });
  }
  for (const clip of Object.values(track.clips)) {
    const to = clipIds.get(clip.id) as string;
    const eventIds = new Map<string, string>();
    for (const event of Object.values(clip.events)) {
      const eventId = newId();
      eventIds.set(event.id, eventId);
      ops.push({ type: 'record', kind: 'event', track: id, clip: to, id: eventId, before: null, after: { ...event, id: eventId } });
    }
    for (const tuplet of Object.values(clip.tuplets)) {
      const tupletId = newId();
      ops.push({ type: 'record', kind: 'tuplet', track: id, clip: to, id: tupletId, before: null, after: { ...tuplet, id: tupletId } });
    }
    for (const slur of Object.values(clip.slurs)) {
      const [from, until] = [eventIds.get(slur.from), eventIds.get(slur.to)];
      if (from === undefined || until === undefined) continue;
      const slurId = newId();
      ops.push({ type: 'record', kind: 'slur', track: id, clip: to, id: slurId, before: null, after: { id: slurId, from, to: until } });
    }
  }
  return ops;
}

export const recordCount = (track: Track): number =>
  Object.keys(track.placements).length +
  Object.values(track.clips).reduce(
    (n, clip) => n + 1 + Object.keys(clip.events).length + Object.keys(clip.tuplets).length + Object.keys(clip.slurs).length,
    0,
  );

/** About what the server will store of a track. */
export const bytesOf = (track: Track): number => new TextEncoder().encode(JSON.stringify(track)).length;

/** Tracks that a file gives no name are called after their instrument. */
export const withNames = (song: Song, nameOf: (instrument: string) => string): Song => ({
  ...song,
  tracks: Object.fromEntries(Object.entries(song.tracks).map(([id, track]) => [id, track.name.trim() === '' ? { ...track, name: nameOf(track.instrument) } : track])),
});

/**
 * The edits that bring `imported` into `current`. Its tracks are added. A song with no notes at all also takes over its bars, tempo, time and key
 * signatures and repeats, and its empty tracks are replaced; a song with notes keeps its own and only grows when the new tracks are longer.
 */
export function planImport(current: Song, imported: Song, newId: NewId): ImportPlan {
  const empty = noteCount(current) === 0;
  const kept = empty ? [] : tracksOf(current);
  const added = tracksOf(imported);
  const refuse = (code: ImportRefusalCode, limit: number): ImportPlan => ({ refusal: { code, limit } });

  if (kept.length + added.length > SERVER_LIMITS.tracks) return refuse('tooManyTracks', SERVER_LIMITS.tracks);
  if (added.some((track) => recordCount(track) > SERVER_LIMITS.recordsPerTrack)) return refuse('tooManyRecords', SERVER_LIMITS.recordsPerTrack);
  const bars = empty ? imported.bars : Math.max(current.bars, barsFor(current, endOf(imported)));
  if (bars > SERVER_LIMITS.bars) return refuse('tooManyBars', SERVER_LIMITS.bars);
  if ([...kept, ...added].reduce((sum, track) => sum + bytesOf(track), 0) > SERVER_LIMITS.songBytes) {
    return refuse('songTooLarge', SERVER_LIMITS.songBytes);
  }

  const ops: Op[] = [];
  if (empty) {
    for (const track of tracksOf(current)) ops.push(...removeTrack(current, track.id));
    const names = SHARED.filter((name) => JSON.stringify(current[name]) !== JSON.stringify(imported[name]));
    const pick = (song: Song): Partial<SongProps> => Object.fromEntries(names.map((name) => [name, song[name]]));
    if (names.length > 0) ops.push({ type: 'song', before: pick(current), after: pick(imported) });
  } else if (bars > current.bars) {
    ops.push({ type: 'song', before: { bars: current.bars }, after: { bars } });
  }
  let order = Math.max(-1, ...kept.map((track) => track.order));
  for (const track of added) ops.push(...addImported(track, ++order, newId));

  if (ops.length > SERVER_LIMITS.changes) return refuse('tooManyChanges', SERVER_LIMITS.changes);
  return { ops };
}

// Export.

export type SoundFormat = 'wav' | 'mp3' | 'opus';
export type ExportFormat = 'pdf' | 'musicxml' | 'midi' | 'abc' | SoundFormat;

export const isSound = (format: ExportFormat): format is SoundFormat => format === 'wav' || format === 'mp3' || format === 'opus';

export const EXPORTS: Readonly<Record<ExportFormat, { readonly extension: string; readonly type: string }>> = {
  pdf: { extension: '.pdf', type: 'application/pdf' },
  musicxml: { extension: '.musicxml', type: 'application/vnd.recordare.musicxml+xml' },
  midi: { extension: '.mid', type: 'audio/midi' },
  abc: { extension: '.abc', type: 'text/vnd.abc' },
  wav: { extension: '.wav', type: 'audio/wav' },
  mp3: { extension: '.mp3', type: 'audio/mpeg' },
  opus: { extension: '.opus', type: 'audio/ogg; codecs=opus' },
};

/** What the MP3 worker is asked. */
export interface Mp3Request {
  readonly channels: readonly Float32Array[];
  readonly sampleRate: number;
  readonly kbits: number;
  readonly about: Mp3About;
}

/** What an MP3 file says about itself: a song with licensed sounds or notes carries its credits along (D24). */
export const mp3About = (title: string, composer: string, notes: readonly string[]): Mp3About => ({
  title,
  composer,
  comment: notes.filter((line) => line !== '').join('; '),
});

/** A file name that every system takes: no paths, no control or reserved characters, not too long. */
export function fileName(title: string, format: ExportFormat): string {
  const base = title
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '')
    .slice(0, 80)
    .trim();
  const safe = base === '' || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? 'song' : base;
  return safe + EXPORTS[format].extension;
}

/** One track as a selection of everything in it, with times from the start of the song. Null when it has no notes. */
export function trackFragment(track: Track): Fragment | null {
  const events: NoteEvent[] = [];
  const tuplets: Tuplet[] = [];
  const slurs: Slur[] = [];
  let length: Fraction = ZERO;
  for (const placement of Object.values(track.placements)) {
    const clip = track.clips[placement.clip];
    if (clip === undefined) continue;
    const own = (id: string): string => `${placement.id}/${id}`;
    // What lies behind the end of a clip is not in the song (D47).
    const isIn = (time: Fraction): boolean => clip.length === null || compare(time, clip.length) < 0;
    const cut = (end: Fraction): Fraction => (clip.length === null ? end : earliest(end, clip.length));
    for (const event of Object.values(clip.events)) {
      if (!isIn(event.at)) continue;
      const at = add(placement.at, event.at);
      const stop = add(placement.at, cut(add(event.at, event.length)));
      events.push({ ...event, id: own(event.id), at, length: subtract(stop, at) });
      if (compare(stop, length) > 0) length = stop;
    }
    for (const tuplet of Object.values(clip.tuplets)) {
      if (equals(cut(add(tuplet.at, tuplet.length)), add(tuplet.at, tuplet.length))) tuplets.push({ ...tuplet, id: own(tuplet.id), at: add(placement.at, tuplet.at) });
    }
    for (const slur of Object.values(clip.slurs)) if (isIn(clip.events[slur.to].at)) slurs.push({ id: own(slur.id), from: own(slur.from), to: own(slur.to) });
  }
  if (events.length === 0) return null;
  events.sort((a, b) => compare(a.at, b.at));
  return { length, events, tuplets, slurs };
}

/** One part of a song on its own, for the player of it; all of them without a track. */
export function partOf(song: Song, track: string | undefined): Song {
  const one = track === undefined ? undefined : song.tracks[track];
  return one === undefined ? song : { ...song, tracks: { [one.id]: one } };
}

/** Why the whole of a track can't be written as ABC, or null when it may work: the writer has the last word. */
export function abcObstacle(song: Song): 'meters' | 'keys' | null {
  if (song.meters.length > 1) return 'meters';
  if (song.keys.length > 1) return 'keys';
  return null;
}

const oneLine = (text: string): string => text.replace(/[\r\n%]+/g, ' ').trim();

/** The writer's text with the title, composer and tempo in its header, and the credits as comments, which ABC readers pass over. */
export function abcFile(
  text: string,
  about: { readonly title: string; readonly composer: string; readonly bpm: number; readonly comments: readonly string[] },
): string {
  const [first, ...rest] = text.split('\n');
  const header = [`T:${oneLine(about.title)}`, ...(oneLine(about.composer) ? [`C:${oneLine(about.composer)}`] : [])];
  const at = rest.findIndex((line) => line.startsWith('K:'));
  rest.splice(at < 0 ? 0 : at, 0, `Q:1/4=${Math.round(about.bpm)}`);
  return [first, ...header, ...rest.join('\n').split('\n')].join('\n').replace(/\n*$/, '\n') + about.comments.map((c) => `% ${oneLine(c)}\n`).join('');
}

// The origin of an import (D27).

export const DECLARATIONS = ['own', 'publicDomain', 'licensed', 'permission', 'private'] as const;
export type Declaration = (typeof DECLARATIONS)[number];

export interface Origin {
  readonly source: string;
  readonly url: string;
  readonly licence: string;
  readonly composer: string;
  readonly arranger: string;
  /** `YYYY-MM-DD`, or empty. */
  readonly date: string;
  readonly declaration: string;
}

/** The names of the Song's attributes that hold the origin. */
export const ORIGIN_ATTRIBUTES: Readonly<Record<keyof Origin, string>> = {
  source: 'OriginSource',
  url: 'OriginUrl',
  licence: 'OriginLicence',
  composer: 'Composer',
  arranger: 'Arranger',
  date: 'OriginDate',
  declaration: 'OriginDeclaration',
};

/** A link to show on a page: only one to the web. */
export const webLink = (url: string | null | undefined): string | null => (url && /^https?:\/\/\S+$/i.test(url.trim()) ? url.trim() : null);
