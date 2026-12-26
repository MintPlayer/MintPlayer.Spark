import type { Clef, Fraction, NewId, Op, Pitch, Song, Track, VoiceRef } from '@mintplayer/music-model';
import {
  addTrack,
  apply,
  emptySong,
  enterNote,
  fraction,
  keyAt,
  makeTuplet,
  setKey,
  setMeter,
  setTempo,
  toDiatonic,
  toMidi,
  tracksOf,
} from '@mintplayer/music-model';
import { counter, random } from '@mintplayer/music-model/src/testing';

// For the specs of this library: songs made by chance, from what the formats can hold, and a form of a song that does not depend on ids.

interface Shape {
  readonly instrument: string;
  readonly clefs: readonly Clef[];
  readonly transpose: number;
}

/** No keyboard instrument with one staff: a reader of MIDI would split that one into two hands. */
const SHAPES: readonly Shape[] = [
  { instrument: 'gm:0', clefs: ['treble', 'bass'], transpose: 0 },
  { instrument: 'gm:73', clefs: ['treble'], transpose: 0 },
  { instrument: 'gm:71', clefs: ['treble'], transpose: -2 },
  { instrument: 'gm:65', clefs: ['treble'], transpose: -9 },
  { instrument: 'gm:24', clefs: ['treble'], transpose: -12 },
  { instrument: 'gm:42', clefs: ['bass'], transpose: 0 },
  { instrument: 'drums:0', clefs: ['percussion'], transpose: 0 },
];

const DRUM_STEPS: readonly (readonly [number, number])[] = [
  [36, 1],
  [38, 2],
  [42, 3],
];

export interface RandomOptions {
  readonly tracks?: number;
  readonly bars?: number;
}

/** A pitch in a range of its own for each staff and voice, so that two voices never play the same key at once. */
function pitchFor(chance: () => number, staff: number, voice: number, clef: Clef): Pitch {
  const base = (clef === 'bass' || staff === 1 ? 2 : 4) * 7 + (voice === 0 ? 7 : 0);
  const diatonic = base + Math.floor(chance() * 7);
  const roll = chance();
  const step = diatonic % 7;
  // Not B sharp or C flat: those are keys of the next range.
  const alter = roll < 0.1 && step !== 6 ? 1 : roll < 0.2 && step !== 0 ? -1 : 0;
  return { step, alter, octave: Math.floor(diatonic / 7) };
}

const drumPitch = (chance: () => number, voice: number): Pitch => {
  const key = voice === 0 ? DRUM_STEPS[1 + Math.floor(chance() * 2)][0] : 36;
  const spellings: Record<number, Pitch> = { 36: { step: 0, alter: 0, octave: 2 }, 38: { step: 1, alter: 0, octave: 2 }, 42: { step: 3, alter: 1, octave: 2 } };
  return spellings[key];
};

function fill(song: Song, ref: VoiceRef, shape: Shape, chance: () => number, newId: NewId): Song {
  let next = song;
  const edit = (ops: readonly Op[]) => (next = apply(next, ops));
  const clef = shape.clefs[ref.staff];
  const drums = clef === 'percussion';
  const pitch = () => (drums ? drumPitch(chance, ref.voice) : pitchFor(chance, ref.staff, ref.voice, clef));
  const note = (at: Fraction, length: Fraction) => {
    const pitches = [pitch()];
    if (!drums && chance() < 0.2) {
      const second = pitch();
      if (toDiatonic(second) !== toDiatonic(pitches[0]) && toMidi(second) !== toMidi(pitches[0])) pitches.push(second);
    }
    edit(enterNote(next, ref, { at, length, pitches, velocity: 40 + Math.floor(chance() * 80) }, newId));
  };

  let sixteenths = 0;
  const end = next.meters.reduce((sum, m, i) => sum + (((next.meters[i + 1]?.bar ?? next.bars) - m.bar) * 16 * m.beats) / m.unit, 0);
  while (sixteenths < end) {
    const roll = chance();
    // A triplet of eighths on a quarter that starts on one.
    if (roll < 0.1 && sixteenths % 4 === 0 && sixteenths + 4 <= end && !crossesBar(next, sixteenths, 4)) {
      const at = fraction(sixteenths, 16);
      edit(makeTuplet(next, ref, at, fraction(1, 4), 3, 2, newId));
      for (let i = 0; i < 3; i++) note(fraction(sixteenths * 3 + i * 4, 48), fraction(1, 12));
      sixteenths += 4;
      continue;
    }
    const length = [1, 2, 2, 4, 4, 4, 6, 8, 12][Math.floor(chance() * 9)];
    if (sixteenths + length > end) break;
    if (roll < 0.75) note(fraction(sixteenths, 16), fraction(length, 16));
    sixteenths += length;
  }
  return next;
}

function crossesBar(song: Song, sixteenths: number, length: number): boolean {
  let at = 0;
  for (let bar = 0; bar < song.bars; bar++) {
    const meter = song.meters.findLast((m) => m.bar <= bar) ?? song.meters[0];
    at += (16 * meter.beats) / meter.unit;
    if (sixteenths < at) return sixteenths + length > at;
  }
  return true;
}

function withSlur(song: Song, ref: VoiceRef, newId: NewId): Song {
  const clip = song.tracks[ref.track].clips[ref.clip];
  const events = Object.values(clip.events)
    .filter((e) => e.staff === ref.staff && e.voice === ref.voice)
    .sort((a, b) => a.at[0] / a.at[1] - b.at[0] / b.at[1]);
  if (events.length < 3) return song;
  const id = newId();
  const slur = { id, from: events[0].id, to: events[2].id };
  return apply(song, [{ type: 'record', kind: 'slur', track: ref.track, clip: ref.clip, id, before: null, after: slur }]);
}

export function randomSong(seed: number, options: RandomOptions = {}): Song {
  const chance = random(seed);
  const newId = counter(`r${seed}-`);
  const bars = options.bars ?? 4 + Math.floor(chance() * 4);
  let song = emptySong(bars);
  const edit = (ops: readonly Op[]) => (song = apply(song, ops));

  edit(setKey(song, { bar: 0, fifths: Math.floor(chance() * 9) - 4, mode: chance() < 0.3 ? 'minor' : 'major' }));
  if (chance() < 0.4) edit(setKey(song, { bar: 2, fifths: keyAt(song, 0).fifths === 1 ? 2 : 1, mode: 'major' }));
  if (chance() < 0.4) edit(setMeter(song, { bar: 0, beats: 3, unit: 4 }));
  if (chance() < 0.3) edit(setMeter(song, { bar: 2, beats: 6, unit: 8 }));
  edit(setTempo(song, [0, 1], 60 + Math.floor(chance() * 100)));
  if (chance() < 0.4) edit(setTempo(song, [5, 4], 80.5));

  const count = options.tracks ?? 1 + Math.floor(chance() * 3);
  for (let i = 0; i < count; i++) {
    const shape = SHAPES[Math.floor(chance() * SHAPES.length)];
    const props = { name: `Part ${i + 1}`, volume: 0.8, pan: i === 0 ? 0 : -0.5, mute: false, solo: false, ...shape };
    const ops = addTrack(song, props, newId);
    edit(ops);
    const [added, clip] = ops as readonly Extract<Op, { type: 'record' | 'track' }>[];
    const track = added.track;
    const clipId = (clip as { readonly id: string }).id;
    for (let staff = 0; staff < shape.clefs.length; staff++) {
      for (let voice = 0; voice < 2; voice++) {
        if (voice === 1 && chance() < 0.6) continue;
        const ref = { track, clip: clipId, staff, voice };
        song = fill(song, ref, shape, chance, newId);
        if (chance() < 0.5) song = withSlur(song, ref, newId);
      }
    }
  }

  if (song.bars >= 4 && chance() < 0.5) {
    const endings =
      chance() < 0.5
        ? [
            { from: 2, to: 3, passes: [1] },
            { from: 3, to: 4, passes: [2] },
          ]
        : [];
    song = { ...song, repeats: [{ from: chance() < 0.5 ? 0 : 1, to: 4, times: 2, endings }] };
  }
  return song;
}

const time = (value: Fraction): string => `${value[0]}/${value[1]}`;

function canonicalTrack(track: Track) {
  const clips = Object.values(track.clips);
  const events = clips.flatMap((c) => Object.values(c.events));
  const name = new Map(events.map((e) => [e.id, `${e.staff}.${e.voice}@${time(e.at)}`]));
  return {
    name: track.name,
    instrument: track.instrument,
    clefs: track.clefs,
    transpose: track.transpose,
    volume: track.volume,
    pan: track.pan,
    events: events
      .map((e) => {
        const pitches = e.pitches.map((p) => `${p.step}:${p.alter}:${p.octave}`).sort();
        return `${name.get(e.id)} ${time(e.length)} ${pitches.join(' ')} v${e.velocity}`;
      })
      .sort(),
    tuplets: clips
      .flatMap((c) => Object.values(c.tuplets))
      .map((t) => `${t.staff}.${t.voice}@${time(t.at)} ${time(t.length)} ${t.actual}:${t.normal}`)
      .sort(),
    slurs: clips
      .flatMap((c) => Object.values(c.slurs))
      .map((s) => `${name.get(s.from)}-${name.get(s.to)}`)
      .sort(),
  };
}

/** A song without its ids: two songs that hold the same give the same. */
export function canonical(song: Song) {
  return {
    bars: song.bars,
    tempos: song.tempos.map((t) => `${time(t.at)}=${t.bpm}`),
    meters: song.meters.map((m) => `${m.bar}:${m.beats}/${m.unit}`),
    keys: song.keys.map((k) => `${k.bar}:${k.fifths} ${k.mode}`),
    repeats: song.repeats,
    tracks: tracksOf(song).map(canonicalTrack),
  };
}
