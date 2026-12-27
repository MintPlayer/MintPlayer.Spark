import type {
  Automated,
  Automation,
  AutomationPoint,
  ClipAudio,
  Chorus,
  ClipProps,
  Compressor,
  Distortion,
  Envelope,
  Ending,
  Equalizer,
  Filter,
  Fm,
  Key,
  Meter,
  NoteEvent,
  Oscillator,
  Phaser,
  Placement,
  PreciseCompressor,
  Repeat,
  Slur,
  SongMix,
  SongProps,
  Syllable,
  TempoMark,
  ModelPatch,
  OscillatorPatch,
  SynthPatch,
  TrackEffects,
  TrackProps,
  TrackTab,
  Tuplet,
  WarmCompressor,
} from '@mintplayer/music-model';
import {
  compare, DELAY_KINDS, MAX_FRET, MAX_OSCILLATORS, MAX_POINTS, MAX_STRINGS, MAX_SYLLABLE, MAX_VERSES, NO_AUTOMATION, NO_EFFECTS, rangeOf, REVERB_KINDS, SONG_MIX, SYNTH_MODELS, WAVES,
} from '@mintplayer/music-model';
import { LIMITS } from '../limits';
import type { Check } from './fields';
import { absent, boolean, fail, id, integer, length, list, nullable, number, oneOf, optional, pitches, shape, text, time } from './fields';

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

const songMix = shape<SongMix>({
  reverb: shape<SongMix['reverb']>({ kind: oneOf(...REVERB_KINDS), seconds: number(0.1, 20), volume: number(0, 1) }),
  // An echo that is as loud as the one before never ends.
  delay: shape<SongMix['delay']>({
    kind: oneOf(...DELAY_KINDS), quarters: number(0.05, 8), feedback: number(0, 0.9), volume: number(0, 1), tone: number(0, 1), flutter: number(0, 1),
  }),
});

export const SONG_PROPS: { readonly [K in keyof SongProps]: Check<SongProps[K]> } = {
  bars: integer(1, LIMITS.bars),
  tempos: inOrder(tempo, (t) => t.at[0] / t.at[1]),
  meters: inOrder(meter, (m) => m.bar),
  keys: inOrder(key, (k) => k.bar),
  repeats: list(repeat, LIMITS.repeats),
  mix: absent(songMix, SONG_MIX),
};

export const clef = oneOf('treble', 'bass', 'alto', 'tenor', 'percussion');

const equalizer = shape<Equalizer>({ low: number(-24, 24), mid: number(-24, 24), midHz: number(100, 10_000), high: number(-24, 24) });

const preciseCompressor = shape<PreciseCompressor>({
  kind: oneOf('precise'),
  threshold: number(-60, 0),
  ratio: number(1, 20),
  attack: number(0.1, 200),
  release: number(5, 2000),
  gain: number(0, 24),
  key: nullable(id),
});

const warmCompressor = shape<WarmCompressor>({ kind: oneOf('warm'), pressure: number(0, 1), speed: number(0, 1), gain: number(-24, 24), key: nullable(id) });
const compressor: Check<Compressor> = (value, path) => ((value as Partial<Compressor> | null)?.kind === 'warm' ? warmCompressor : preciseCompressor)(value, path);

const share = number(0, 1);
const effects = shape<TrackEffects>({
  equalizer: nullable(equalizer),
  compressor: nullable(compressor),
  distortion: nullable(shape<Distortion>({ drive: share, lowCut: share, level: number(-36, 12), mix: share })),
  chorus: nullable(shape<Chorus>({ rate: number(0, 20), depth: share, mix: share })),
  // At the full what goes in again would never end.
  phaser: nullable(shape<Phaser>({ rate: number(0, 20), feedback: number(0, 0.95), mix: share })),
  reverb: share,
  delay: share,
});

const line = (what: Automated): Check<readonly AutomationPoint[]> => {
  const [low, high] = rangeOf(what);
  const points = list(shape<AutomationPoint>({ at: time, value: number(low, high) }), MAX_POINTS);
  return (value, path) => {
    const result = points(value, path);
    return result.every((p, i) => i === 0 || compare(p.at, result[i - 1].at) > 0) ? result : fail(path, 'not in order');
  };
};

const automation = shape<Automation>({ volume: line('volume'), pan: line('pan'), reverb: line('reverb'), delay: line('delay') });

const envelope = shape<Envelope>({ attack: number(0, 20), decay: number(0, 20), sustain: number(0, 1), release: number(0, 20) });

/** Wide enough for every sound the editor makes, and no wider than the engine plays without trouble. */
const oscillatorPatch = shape<OscillatorPatch>({
  kind: oneOf('oscillators'),
  gain: number(0, 1),
  oscillators: list(
    shape<Oscillator>({ wave: oneOf(...WAVES), level: number(0, 1), semitones: number(-48, 48), detune: number(-100, 100), pan: number(-1, 1) }),
    MAX_OSCILLATORS,
    1,
  ),
  noise: number(0, 1),
  fm: optional(shape<Fm>({ ratio: number(0.1, 32), index: number(0, 32), decay: number(0, 20), sustainIndex: number(0, 32) })),
  amp: envelope,
  filter: shape<Filter>({ cutoff: number(20, 20_000), keyTrack: number(0, 1), envelope: number(-8, 8), resonance: number(0.5, 20) }),
  filterEnvelope: envelope,
  vibrato: optional(shape<NonNullable<OscillatorPatch['vibrato']>>({ rate: number(0, 20), cents: number(0, 200), delay: number(0, 10) })),
  sweep: optional(shape<NonNullable<OscillatorPatch['sweep']>>({ rate: number(0, 20), octaves: number(0, 6) })),
});

const part = number(0, 1);
const modelPatch = shape<ModelPatch>({
  kind: oneOf('model'),
  model: oneOf(...SYNTH_MODELS),
  gain: part,
  harmonics: part,
  timbre: part,
  morph: part,
  envelope: shape<ModelPatch['envelope']>({ pitch: number(-1, 1), timbre: number(-1, 1), morph: number(-1, 1), decay: number(0, 20) }),
  amp: envelope,
  gate: part,
});
const synth: Check<SynthPatch> = (value, path) => ((value as Partial<SynthPatch> | null)?.kind === 'model' ? modelPatch(value, path) : oscillatorPatch(value, path));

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
  effects: absent(effects, NO_EFFECTS),
  automation: absent(automation, NO_AUTOMATION),
  synth: absent(nullable(synth), null),
  tab: nullable(shape<TrackTab>({ tuning: list(integer(0, 127), MAX_STRINGS, 1), capo: integer(0, MAX_FRET), view: oneOf('staff', 'tab', 'both') })),
});

const syllable = shape<Syllable>({
  verse: integer(1, MAX_VERSES),
  text: text(MAX_SYLLABLE * 2),
  hyphen: optional(boolean),
  extend: optional(boolean),
});

const lyrics: Check<readonly Syllable[]> = (value, path) => {
  const result = list(syllable, MAX_VERSES, 1)(value, path);
  return result.every((s, i) => i === 0 || s.verse > result[i - 1].verse) ? result : fail(path, 'not one syllable for each verse');
};

export const noteEvent = shape<NoteEvent>({
  id,
  staff: integer(0, 1),
  voice: integer(0, 1),
  at: time,
  length,
  pitches,
  velocity: integer(1, 127),
  played: optional(shape<NonNullable<NoteEvent['played']>>({ offset: number(-4, 4), length: number(0, 1000) })),
  lyrics: optional(lyrics),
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

export const placement = shape<Placement>({ id, clip: id, at: time, verse: optional(integer(1, MAX_VERSES)) });
