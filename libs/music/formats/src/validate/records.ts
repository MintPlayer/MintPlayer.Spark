import type {
  ClipAudio,
  ClipProps,
  Ending,
  Key,
  Meter,
  NoteEvent,
  Placement,
  Repeat,
  Slur,
  SongProps,
  TempoMark,
  TrackProps,
  Tuplet,
} from '@mintplayer/music-model';
import { LIMITS } from '../limits';
import type { Check } from './fields';
import { boolean, fail, id, integer, length, list, nullable, number, oneOf, optional, pitches, shape, text, time } from './fields';

// The records of a song, one check for each.

export const tempo = shape<TempoMark>({ at: time, bpm: number(1, 1000) });

export const meter = shape<Meter>({
  bar: integer(0, LIMITS.bars),
  beats: integer(1, 64),
  unit: (value, path) => ([1, 2, 4, 8, 16, 32, 64].includes(value as number) ? (value as number) : fail(path, 'not a note value')),
});

export const key = shape<Key>({ bar: integer(0, LIMITS.bars), fifths: integer(-7, 7), mode: oneOf('major', 'minor') });

const ending = shape<Ending>({
  from: integer(0, LIMITS.bars),
  to: integer(0, LIMITS.bars),
  passes: list(integer(1, LIMITS.repeatTimes), LIMITS.repeatTimes),
});

export const repeat = shape<Repeat>({
  from: integer(0, LIMITS.bars),
  to: integer(0, LIMITS.bars),
  times: integer(1, LIMITS.repeatTimes),
  endings: list(ending, LIMITS.repeatTimes),
});

/** A map of the song: in order, each later than the one before. */
function inOrder<T>(check: Check<T>, place: (item: T) => number): Check<readonly T[]> {
  const items = list(check, LIMITS.marks, 1);
  return (value, path) => {
    const result = items(value, path);
    if (result.some((item, i) => i > 0 && place(item) <= place(result[i - 1]))) fail(path, 'not in order');
    if (place(result[0]) !== 0) fail(path, 'does not begin at the start');
    return result;
  };
}

export const SONG_PROPS: { readonly [K in keyof SongProps]: Check<SongProps[K]> } = {
  bars: integer(1, LIMITS.bars),
  tempos: inOrder(tempo, (t) => t.at[0] / t.at[1]),
  meters: inOrder(meter, (m) => m.bar),
  keys: inOrder(key, (k) => k.bar),
  repeats: list(repeat, LIMITS.repeats),
};

export const clef = oneOf('treble', 'bass', 'alto', 'tenor', 'percussion');

export const trackProps = shape<TrackProps>({
  id,
  order: number(-1e9, 1e9),
  name: text(LIMITS.nameLength),
  // That of a recording has its hash in it (`sampleInstrument`).
  instrument: text(100),
  clefs: list(clef, 2, 1),
  transpose: integer(-48, 48),
  volume: number(0, 1),
  pan: number(-1, 1),
  mute: boolean,
  solo: boolean,
});

export const noteEvent = shape<NoteEvent>({
  id,
  staff: integer(0, 1),
  voice: integer(0, 1),
  at: time,
  length,
  pitches,
  velocity: integer(1, 127),
  played: optional(shape<NonNullable<NoteEvent['played']>>({ offset: number(-4, 4), length: number(0, 1000) })),
});

export const tuplet = shape<Tuplet>({
  id,
  staff: integer(0, 1),
  voice: integer(0, 1),
  at: time,
  length,
  actual: integer(1, 64),
  normal: integer(1, 64),
});

export const slur = shape<Slur>({ id, from: id, to: id });

const audio = shape<ClipAudio>({
  file: (value, path) => (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : fail(path, 'not a file')),
  name: text(LIMITS.nameLength),
  seconds: number(0, 3600),
  start: number(0, 3600),
  volume: number(0, 2),
});

const anyClip = shape<ClipProps>({ id, length: nullable(length), audio: optional(audio) });

export const clipProps: Check<ClipProps> = (value, path) => {
  const props = anyClip(value, path);
  return props.audio !== undefined && props.length === null ? fail(path, 'a recording without a length') : props;
};

export const placement = shape<Placement>({ id, clip: id, at: time });
