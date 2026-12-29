import { findInstrument } from '@mintplayer/music-bank';
import type { PlayedKey } from '@mintplayer/music-formats';
import { placeTake } from '@mintplayer/music-formats';
import type { ClipAudio, Fraction, NewId, Op, Song } from '@mintplayer/music-model';
import { add, addTrack, apply, barAt, barLength, barStart, fraction, meterAt, placeAudio, placedIn, removeClip, setKey, setMeter, setTempo, toNumber, tracksOf } from '@mintplayer/music-model';
import type { Beat, HeardNote } from '@mintplayer/music-transcribe';
import { keyOf } from '@mintplayer/music-transcribe';
import { newTrack } from '../editor/editor.service';
import type { ImportPlan } from '../files/song-files';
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
  // A bar that begins before the recording does: the recording comes in later, at a time that can be written, without what would have been before that.
  const late = -origin > CLOSE ? Math.ceil(((-origin * bpm) / 240) * PART) : 0;
  const start = Math.max(0, (late / PART) * (240 / bpm) + origin);
  const audio: ClipAudio = { file: sound.file, name: there?.clip.audio?.name ?? sound.name, seconds: sound.seconds, start, volume: there?.clip.audio?.volume ?? 1 };
  go(placeAudio(next, track, late === 0 ? at : add(at, fraction(late, PART)), audio, newId));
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
  // The last bar of the recording that begins before its first note does; one that is a little early belongs to the bar after it.
  const quarter = 60 / beat.bpm;
  const length = toNumber(barLength(meterAt(song, barAt(song, at)))) * 4 * quarter;
  const origin = beat.first + Math.floor((notes[0].from - beat.first + quarter / 4) / length) * length;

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
  const keys = notes.map((n): PlayedKey => {
    const [from, to] = [(n.from - origin) / quarter, (n.to - origin) / quarter];
    return { key: n.key, velocity: Math.round(Math.min(120, 35 + 90 * n.level)), from, to, until: to };
  });
  const placed = placeTake(next, track, at, keys, newId);
  if (placed === null) return null;
  go(placed.ops);

  if (tracksOf(next).length > SERVER_LIMITS.tracks) return { refusal: { code: 'tooManyTracks', limit: SERVER_LIMITS.tracks } };
  if (recordCount(next.tracks[placed.track]) > SERVER_LIMITS.recordsPerTrack) return { refusal: { code: 'tooManyRecords', limit: SERVER_LIMITS.recordsPerTrack } };
  if (next.bars > SERVER_LIMITS.bars) return { refusal: { code: 'tooManyBars', limit: SERVER_LIMITS.bars } };
  if (tracksOf(next).reduce((sum, t) => sum + bytesOf(t), 0) > SERVER_LIMITS.songBytes) return { refusal: { code: 'songTooLarge', limit: SERVER_LIMITS.songBytes } };
  if (ops.length > SERVER_LIMITS.changes) return { refusal: { code: 'tooManyChanges', limit: SERVER_LIMITS.changes } };
  return { ops, track: placed.track };
}
