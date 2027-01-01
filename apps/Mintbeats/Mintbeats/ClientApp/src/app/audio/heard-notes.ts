import { findInstrument } from '@mintplayer/music-bank';
import type { PlayedKey } from '@mintplayer/music-formats';
import { placeTake } from '@mintplayer/music-formats';
import type { ClipAudio, Fraction, NewId, Op, Song } from '@mintplayer/music-model';
import {
  add, addTrack, apply, barAt, barLength, barStart, fraction, meterAt, placeAudio, placedIn, removeClip, removeTrack, setKey, setMeter, setTempo, toNumber, tracksOf,
} from '@mintplayer/music-model';
import type { Beat, HeardNote } from '@mintplayer/music-transcribe';
import { keyOf } from '@mintplayer/music-transcribe';
import { newTrack } from '../editor/editor.service';
import type { ImportPlan, ImportRefusalCode } from '../files/song-files';
import { bytesOf, noteCount, recordCount, SERVER_LIMITS } from '../files/song-files';

// The notes that were heard in a recording, as edits of the song (docs/mintbeats_PRD.md D75).

/** The parts of a whole note at which a recording can begin. */
const PART = 64;
/** Seconds that a recording may be out of time: less than anybody hears. */
const CLOSE = 0.01;

export interface HeardSound {
  readonly file: string;
  readonly name: string;
  readonly seconds: number;
}

export interface HeardChoice {
  readonly notes: readonly HeardNote[];
  /** The tempo of the recording, and a second at which a bar of it begins. */
  readonly beat: Beat;
  /** The bar to put it in, when the recording is not in the song yet. */
  readonly bar: number;
  /** The song takes the tempo of the recording, which is put where its beats are those of the song. */
  readonly together: boolean;
}

/** Nobody has written anything in the song or given it a key. */
const hasNoKey = (song: Song): boolean => noteCount(song) === 0 && song.keys.length === 1 && song.keys[0].fifths === 0 && song.keys[0].mode === 'major';

/** Nobody has written anything in the song or given it another meter than a new song has. */
const hasNoMeter = (song: Song): boolean => noteCount(song) === 0 && song.meters.length === 1 && song.meters[0].beats === 4 && song.meters[0].unit === 4;

/** Where a recording is in the song: the first place. */
function placeOf(song: Song, file: string) {
  return tracksOf(song)
    .flatMap((track) => placedIn(song, track))
    .filter((p) => p.clip.audio?.file === file)
    .reduce<ReturnType<typeof placedIn>[number] | null>((first, p) => (first === null || toNumber(p.start) < toNumber(first.start) ? p : first), null);
}

/**
 * Where a recording goes so that its second `origin` is heard at `at`, and with which second it begins. When a bar begins before the recording does,
 * the recording comes in later, at a time that can be written, without what would have been before that.
 */
function beginning(origin: number, bpm: number, at: Fraction): { readonly at: Fraction; readonly start: number } {
  const late = -origin > CLOSE ? Math.ceil(((-origin * bpm) / 240) * PART) : 0;
  return { at: late === 0 ? at : add(at, fraction(late, PART)), start: Math.max(0, (late / PART) * (240 / bpm) + origin) };
}

/** The second of a recording at which the last of its bars begins that has the first note; one that is a little early belongs to the bar after it. */
function originOf(song: Song, at: Fraction, beat: Beat, first: number): number {
  const quarter = 60 / beat.bpm;
  const length = toNumber(barLength(meterAt(song, barAt(song, at)))) * 4 * quarter;
  return beat.first + Math.floor((first - beat.first + quarter / 4) / length) * length;
}

const tempoAt = (song: Song, at: Fraction): number => song.tempos.findLast((t) => toNumber(t.at) <= toNumber(at))?.bpm ?? song.tempos[0].bpm;

/** The notes as they were played, counted in quarter notes from the second `origin`. */
const playedKeys = (notes: readonly HeardNote[], origin: number, bpm: number): readonly PlayedKey[] =>
  notes.map((n): PlayedKey => {
    const [from, to] = [((n.from - origin) * bpm) / 60, ((n.to - origin) * bpm) / 60];
    return { key: n.key, velocity: Math.round(Math.min(120, 35 + 90 * n.level)), from, to, until: to };
  });

/** The first of the server's limits that the song is over, when these edits made it. */
function refusalOf(song: Song, ops: readonly Op[]): Extract<ImportPlan, { readonly refusal: unknown }> | null {
  const refuse = (code: ImportRefusalCode, limit: number) => ({ refusal: { code, limit } });
  if (tracksOf(song).length > SERVER_LIMITS.tracks) return refuse('tooManyTracks', SERVER_LIMITS.tracks);
  if (tracksOf(song).some((track) => recordCount(track) > SERVER_LIMITS.recordsPerTrack)) return refuse('tooManyRecords', SERVER_LIMITS.recordsPerTrack);
  if (song.bars > SERVER_LIMITS.bars) return refuse('tooManyBars', SERVER_LIMITS.bars);
  if (tracksOf(song).reduce((sum, t) => sum + bytesOf(t), 0) > SERVER_LIMITS.songBytes) return refuse('songTooLarge', SERVER_LIMITS.songBytes);
  if (ops.length > SERVER_LIMITS.changes) return refuse('tooManyChanges', SERVER_LIMITS.changes);
  return null;
}

/** Puts the recording in the song so that its second `origin` is heard at `at`. */
function layAudio(song: Song, sound: HeardSound, origin: number, bpm: number, at: Fraction, newId: NewId): readonly Op[] {
  const there = placeOf(song, sound.file);
  const ops: Op[] = [];
  let next = song;
  const go = (more: readonly Op[]): void => {
    ops.push(...more);
    next = apply(next, more);
  };
  let track = there?.track.id;
  if (there !== null) go(removeClip(song, { track: there.track.id, placement: there.placement.id }));
  const piano = findInstrument('gm:0');
  if (track === undefined && piano !== undefined) {
    // Only the track itself, without the empty clip that notes are written in.
    const made = addTrack(next, newTrack(piano, sound.name), newId).slice(0, 1);
    go(made);
    if (made[0].type === 'track') track = made[0].track;
  }
  if (track === undefined) return ops;
  const place = beginning(origin, bpm, at);
  const audio: ClipAudio = { file: sound.file, name: there?.clip.audio?.name ?? sound.name, seconds: sound.seconds, start: place.start, volume: there?.clip.audio?.volume ?? 1 };
  go(placeAudio(next, track, place.at, audio, newId));
  return ops;
}

/** The edits that put the notes on a piano track of their own, called `name`. Null when there are none. */
export function placeHeard(before: Song, sound: HeardSound, { notes, beat, bar, together }: HeardChoice, name: string, newId: NewId): (ImportPlan & { readonly track?: string }) | null {
  const piano = findInstrument('gm:0');
  if (notes.length === 0 || piano === undefined) return null;
  // The meter goes first: it says where the bars are.
  const meter = together && beat.inBar !== undefined && beat.inBar !== 4 && hasNoMeter(before) ? setMeter(before, { bar: 0, beats: beat.inBar, unit: 4 }) : [];
  const song = apply(before, meter);
  const there = placeOf(song, sound.file);
  const at = barStart(song, there === null ? Math.min(bar, song.bars - 1) : barAt(song, there.start));
  const origin = originOf(song, at, beat, notes[0].from);

  const ops: Op[] = [...meter];
  let next = song;
  const go = (more: readonly Op[]): void => {
    ops.push(...more);
    next = apply(next, more);
  };
  if (together) {
    go(setTempo(next, at, beat.bpm));
    go(layAudio(next, sound, origin, beat.bpm, at, newId));
  }
  // Before the notes, which are spelled by it.
  const key = hasNoKey(song) ? keyOf(notes) : null;
  if (key !== null) go(setKey(next, { bar: 0, ...key }));
  const made = addTrack(next, newTrack(piano, name), newId);
  go(made);
  const track = made[0].type === 'track' ? made[0].track : '';
  const placed = placeTake(next, track, at, playedKeys(notes, origin, beat.bpm), newId);
  if (placed === null) return null;
  go(placed.ops);
  return refusalOf(next, ops) ?? { ops, track: placed.track };
}

/** One part of a recording that was split. */
export interface SplitPart {
  readonly audio: HeardSound;
  /** The instrument's id in the bank. */
  readonly instrument: string;
  /** What the track with its notes is called; the one with its sound has the name of `audio`. */
  readonly notesName: string;
  /** None for drums, which the app can't write yet. */
  readonly notes: readonly HeardNote[];
}

/**
 * The edits that put the parts of a recording in the song, in its place: for each part a track with its sound, and one with its notes. The notes are
 * silent at first, because the sound plays the same. Null when there are no parts.
 */
export function placeParts(before: Song, whole: HeardSound, parts: readonly SplitPart[], { beat, bar, together }: Omit<HeardChoice, 'notes'>, newId: NewId): (ImportPlan & { readonly track?: string }) | null {
  if (parts.length === 0) return null;
  const ops: Op[] = [];
  let next = before;
  const go = (more: readonly Op[]): void => {
    ops.push(...more);
    next = apply(next, more);
  };
  const notes = parts.flatMap((part) => part.notes).sort((a, b) => a.from - b.from);
  // The meter goes first: it says where the bars are.
  if (together && beat.inBar !== undefined && beat.inBar !== 4 && hasNoMeter(before)) go(setMeter(before, { bar: 0, beats: beat.inBar, unit: 4 }));
  const there = placeOf(next, whole.file);
  let at = there?.start ?? barStart(next, Math.min(bar, next.bars - 1));
  // Without another tempo the parts lie where the whole did, and their notes beside them.
  let origin = there?.clip.audio?.start ?? 0;
  let bpm = tempoAt(next, at);
  if (together) {
    at = barStart(next, barAt(next, at));
    origin = originOf(next, at, beat, notes[0]?.from ?? beat.first);
    bpm = beat.bpm;
    go(setTempo(next, at, bpm));
  }
  const key = notes.length > 0 && hasNoKey(before) ? keyOf(notes) : null;
  if (key !== null) go(setKey(next, { bar: 0, ...key }));
  if (there !== null) go(removeClip(next, { track: there.track.id, placement: there.placement.id }));

  let first: string | undefined;
  const place = beginning(origin, bpm, at);
  // Notes are written from the beginning of a bar, which the recording need not be at.
  const line = barStart(next, barAt(next, at));
  const zero = origin - (toNumber(at) - toNumber(line)) * (240 / bpm);
  for (const part of parts) {
    const instrument = findInstrument(part.instrument);
    if (instrument === undefined) continue;
    // Only the track itself, without the empty clip that notes are written in.
    const sounding = addTrack(next, newTrack(instrument, part.audio.name), newId).slice(0, 1);
    go(sounding);
    const track = sounding[0].type === 'track' ? sounding[0].track : '';
    first ??= track;
    go(placeAudio(next, track, place.at, { ...part.audio, start: place.start, volume: there?.clip.audio?.volume ?? 1 }, newId));
    // What was cut off with the beginning of the recording has no notes either.
    const kept = part.notes.filter((n) => n.from >= origin - 60 / bpm / 4);
    if (kept.length === 0) continue;
    const silent = addTrack(next, { ...newTrack(instrument, part.notesName), mute: true }, newId);
    go(silent);
    const placed = placeTake(next, silent[0].type === 'track' ? silent[0].track : '', line, playedKeys(kept, zero, bpm), newId);
    if (placed !== null) go(placed.ops);
  }
  if (first === undefined) return null;
  // The track of the whole recording had nothing else.
  if (there !== null && Object.keys(next.tracks[there.track.id].placements).length === 0) go(removeTrack(next, there.track.id));
  return refusalOf(next, ops) ?? { ops, track: first };
}
