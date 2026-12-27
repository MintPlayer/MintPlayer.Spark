import type { Fraction, Meter, NoteEvent, Op, Pitch, PlacementRef, Slur, Song, Track, Tuplet } from '@mintplayer/music-model';
import {
  add, apply, barStart, compare, deleteBars, earliest, emptySong, enterNote, fraction, insertBars, invert, joinClips, makeUnique, moveClip, moveSteps, perform,
  placedIn, removeClip, repeatClip, setClipLength, splitClip, subtract, tracksOf, ZERO,
} from '@mintplayer/music-model';
import { buildScore } from '@mintplayer/music-notation';

// Spike S9 (docs/mintbeats_PRD.md §7): linked clips on a staff. The same music is written out in full by code of its own, and has to look and sound the same.

let made = 0;
const newId = () => `x${++made}`;
const f = (n: number, d = 1): Fraction => fraction(n, d);
const p = (step: number, octave = 4, alter = 0): Pitch => ({ step, octave, alter });

interface Recipe {
  readonly name: string;
  readonly meter?: Meter;
  readonly keys?: Song['keys'];
  readonly bars: number;
  readonly clefs?: Track['clefs'];
  readonly instrument?: string;
  /** The length of the clip, and where it is played. */
  readonly length: Fraction;
  readonly at: readonly Fraction[];
  /** [at, length, pitches, voice, staff] */
  readonly notes: readonly (readonly [Fraction, Fraction, readonly Pitch[], number?, number?])[];
  readonly slurs?: readonly (readonly [number, number])[];
  readonly tuplets?: readonly (readonly [Fraction, Fraction])[];
}

const RECIPES: readonly Recipe[] = [
  { name: 'one bar, four times', bars: 4, length: f(1), at: [f(0), f(1), f(2), f(3)], notes: [[f(0), f(1, 4), [p(0)]], [f(1, 4), f(1, 4), [p(2)]], [f(1, 2), f(1, 2), [p(4)]]] },
  { name: 'a note that runs past the clip', bars: 4, length: f(1), at: [f(0), f(1), f(3)], notes: [[f(0), f(1, 2), [p(0)]], [f(3, 4), f(3, 2), [p(4)]]] },
  { name: 'a tie over the bar line inside the clip', bars: 6, length: f(2), at: [f(0), f(2), f(4)], notes: [[f(3, 4), f(1, 2), [p(1), p(3)]], [f(7, 4), f(1), [p(5)]]] },
  { name: 'a whole note that fills the clip', bars: 3, length: f(1), at: [f(0), f(1), f(2)], notes: [[f(0), f(1), [p(4)]]] },
  { name: 'slurs, also over the bar line', bars: 6, length: f(2), at: [f(0), f(2), f(4)], notes: [[f(0), f(1, 4), [p(0)]], [f(1, 4), f(1, 4), [p(2)]], [f(3, 4), f(1, 4), [p(4)]], [f(1), f(1, 2), [p(5)]]], slurs: [[0, 1], [2, 3]] },
  { name: 'triplets', bars: 3, length: f(1), at: [f(0), f(1), f(2)], notes: [[f(0), f(1, 12), [p(0)]], [f(1, 12), f(1, 12), [p(1)]], [f(1, 6), f(1, 12), [p(2)]], [f(1, 2), f(1, 2), [p(4)]]], tuplets: [[f(0), f(1, 4)]] },
  { name: 'two voices and accidentals', bars: 4, length: f(1), at: [f(1), f(2), f(3)], notes: [[f(0), f(1, 2), [p(4, 5, 1)]], [f(1, 2), f(1, 4), [p(4, 5)]], [f(0), f(3, 4), [p(0, 4, 1)], 1]] },
  { name: 'a grand staff in 3/4 with a key change', meter: { bar: 0, beats: 3, unit: 4 }, keys: [{ bar: 0, fifths: 0, mode: 'major' }, { bar: 2, fifths: -3, mode: 'major' }], bars: 6, clefs: ['treble', 'bass'], length: f(3, 2), at: [f(0), f(3, 2), f(3)], notes: [[f(0), f(3, 4), [p(2, 5)]], [f(3, 4), f(3, 4), [p(5, 5)]], [f(1, 2), f(1, 2), [p(0, 3), p(4, 3)], 0, 1]], slurs: [[0, 1]] },
  { name: 'half a bar, so two places in one bar', bars: 3, length: f(1, 2), at: [f(0), f(1, 2), f(1), f(2)], notes: [[f(0), f(1, 8), [p(0)]], [f(1, 8), f(1, 8), [p(2)]], [f(1, 4), f(1, 2), [p(4)]]], slurs: [[0, 2]] },
  { name: 'drums, off the bar line', bars: 4, clefs: ['percussion'], instrument: 'drums:0', length: f(3, 4), at: [f(1, 4), f(1), f(7, 4)], notes: [[f(0), f(1, 8), [p(0, 2)]], [f(1, 4), f(1, 8), [p(2, 2)]], [f(5, 8), f(1, 4), [p(0, 2), p(2, 2)]]] },
];

const TRACK = { id: 't', order: 0, name: 'T', instrument: 'gm:0', clefs: ['treble'] as Track['clefs'], transpose: 0, volume: 1, pan: 0, mute: false, solo: false };

function linked(r: Recipe): Song {
  const events: NoteEvent[] = r.notes.map(([at, length, pitches, voice = 0, staff = 0], i) => ({ id: `e${i}`, at, length, pitches, voice, staff, velocity: 80 }));
  const slurs: Slur[] = (r.slurs ?? []).map(([from, to], i) => ({ id: `s${i}`, from: `e${from}`, to: `e${to}` }));
  const tuplets: Tuplet[] = (r.tuplets ?? []).map(([at, length], i) => ({ id: `u${i}`, at, length, staff: 0, voice: 0, actual: 3, normal: 2 }));
  const by = <T extends { readonly id: string }>(list: readonly T[]): Record<string, T> => Object.fromEntries(list.map((x) => [x.id, x]));
  return {
    ...emptySong(r.bars),
    ...(r.meter && { meters: [r.meter] }),
    ...(r.keys && { keys: r.keys }),
    tracks: {
      t: {
        ...TRACK,
        clefs: r.clefs ?? TRACK.clefs,
        instrument: r.instrument ?? TRACK.instrument,
        clips: { c: { id: 'c', length: r.length, events: by(events), tuplets: by(tuplets), slurs: by(slurs) } },
        placements: by(r.at.map((at, i) => ({ id: `p${i}`, clip: 'c', at }))),
      },
    },
  };
}

/** The same music as one clip that is as long as the song: every note written out at its own place, cut where its clip ends. */
function writtenOut(song: Song): Song {
  const tracks = Object.values(song.tracks).map((track) => {
    const clip = { id: 'all', length: null, events: {} as Record<string, NoteEvent>, tuplets: {} as Record<string, Tuplet>, slurs: {} as Record<string, Slur> };
    for (const place of Object.values(track.placements)) {
      const from = track.clips[place.clip];
      const stop = from.length === null ? barStart(song, song.bars) : add(place.at, from.length);
      const own = (id: string) => `${place.id}.${id}`;
      for (const e of Object.values(from.events)) {
        const at = add(place.at, e.at);
        if (compare(at, stop) >= 0) continue;
        clip.events[own(e.id)] = { ...e, id: own(e.id), at, length: subtract(earliest(add(at, e.length), stop), at) };
      }
      for (const t of Object.values(from.tuplets)) {
        const at = add(place.at, t.at);
        if (compare(at, stop) < 0) clip.tuplets[own(t.id)] = { ...t, id: own(t.id), at };
      }
      for (const s of Object.values(from.slurs)) {
        if (clip.events[own(s.from)] && clip.events[own(s.to)]) clip.slurs[own(s.id)] = { id: own(s.id), from: own(s.from), to: own(s.to) };
      }
    }
    return { ...track, clips: { all: clip }, placements: { one: { id: 'one', clip: 'all', at: ZERO } } } as Track;
  });
  return { ...song, tracks: Object.fromEntries(tracks.map((t) => [t.id, t])) };
}

/** What is on the page, without the names of the notes. */
function looks(song: Song): string {
  const score = buildScore(song);
  const bars = score.bars.map(({ content: _content, staves, ...bar }) => ({
    ...bar,
    staves: staves.map((s) => ({ ...s, voices: s.voices.map((v) => v.map((g) => ({ ...g, event: g.event === null, tuplet: g.tuplet === null ? null : { ...g.tuplet, id: '' } }))) })),
  }));
  const slurs = score.slurs.map(({ id: _id, from: _from, to: _to, ...slur }) => JSON.stringify(slur)).sort();
  return JSON.stringify([bars, slurs]);
}
const sounds = (song: Song): string => JSON.stringify(perform(song).notes.map(({ event: _event, ...n }) => n).map((n) => JSON.stringify(n)).sort());

let failures = 0;
function same(what: string, a: Song, b: Song): void {
  const wrong = [looks(a) === looks(b) ? '' : 'looks', sounds(a) === sounds(b) ? '' : 'sounds'].filter(Boolean);
  if (wrong.length > 0) {
    failures++;
    console.log(`  WRONG (${wrong.join(', ')}): ${what}`);
  }
}

for (const recipe of RECIPES) {
  const song = linked(recipe);
  const voice = { track: 't', clip: 'c', staff: 0, voice: 0 };
  same(`${recipe.name}: as it is`, song, writtenOut(song));
  const edits: readonly (readonly [string, readonly Op[]])[] = [
    ['a note written in it', enterNote(song, voice, { at: f(1, 4), length: f(1, 8), pitches: [p(6)] }, newId)],
    ['a note moved', moveSteps(song, { track: 't', clip: 'c', events: new Set(['e0']) }, 2)],
    ['a note over its end', enterNote(song, voice, { at: subtract(recipe.length, f(1, 8)), length: f(1), pitches: [p(3)] }, newId)],
  ];
  for (const [what, ops] of edits) {
    const after = apply(song, ops);
    const clip = after.tracks['t'].clips['c'];
    if (JSON.stringify(clip.length) !== JSON.stringify(recipe.length)) (failures++, console.log(`  WRONG: ${what} changed the length of a linked clip`));
    same(`${recipe.name}: ${what}`, after, writtenOut(after));
  }
  console.log(`${recipe.name}: checked`);
}

// Random commands on clips: nothing overlaps or is left over, undo brings back exactly what was, and what should sound does.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (song: Song, from: number, to: number): string =>
  JSON.stringify(perform(song).notes.filter((n) => n.at >= from && n.at < to).map((n) => [n.midi, n.at - from, Math.min(n.length, to - n.at)]).sort());

let commands = 0;
const counts = new Map<string, number>();
for (let seed = 1; seed <= 200; seed++) {
  const next = random(seed);
  const whole = (max: number) => Math.floor(next() * max);
  const recipe = RECIPES[whole(5)];
  let song = linked(recipe);
  const history: { readonly before: Song; readonly ops: readonly Op[] }[] = [];
  for (let i = 0; i < 15; i++) {
    const track = tracksOf(song)[0];
    const places = placedIn(song, track);
    if (places.length === 0) break;
    const placed = places[whole(places.length)];
    const ref: PlacementRef = { track: 't', placement: placed.placement.id };
    const beat = (max: number) => f(whole(max * 4), 4);
    const kinds: readonly (readonly [string, () => readonly Op[]])[] = [
      ['split', () => splitClip(song, ref, add(placed.start, beat(3)), newId)],
      ['join', () => joinClips(song, ref, newId)],
      ['repeat', () => repeatClip(song, ref, 1 + whole(3), newId)],
      ['move', () => moveClip(song, ref, beat(song.bars), newId)],
      ['copy', () => moveClip(song, ref, beat(song.bars), newId, true)],
      ['remove', () => (places.length > 2 ? removeClip(song, ref) : [])],
      ['unique', () => makeUnique(song, ref, newId)],
      ['length', () => setClipLength(song, ref, add(f(1, 4), beat(3)), newId)],
      ['insert bars', () => insertBars(song, whole(song.bars + 1), 1, newId)],
      ['delete bars', () => deleteBars(song, whole(song.bars), 1, newId)],
    ];
    const [name, make] = kinds[whole(kinds.length)];
    const ops = make();
    if (ops.length === 0) continue;
    const before = song;
    const after = apply(song, ops);
    commands++;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    const wrong = (what: string) => (failures++, console.log(`  WRONG: seed ${seed}, ${name}: ${what}`));
    const now = placedIn(after, tracksOf(after)[0]);
    now.forEach((q, k) => {
      if (k > 0 && compare(now[k - 1].end, q.start) > 0) wrong('two clips overlap');
      if (compare(q.end, barStart(after, after.bars)) > 0) wrong('a clip runs past the song');
    });
    for (const clip of Object.values(after.tracks['t'].clips)) if (!now.some((q) => q.clip.id === clip.id)) wrong('a clip is played nowhere');
    if (JSON.stringify(sorted(apply(after, invert(ops)))) !== JSON.stringify(sorted(before))) wrong('undo brings back something else');
    same(`seed ${seed}, ${name}`, after, writtenOut(after));
    const [from, to] = [(placed.start[0] / placed.start[1]) * 4, (placed.end[0] / placed.end[1]) * 4];
    if (name === 'unique' && sounds(before) !== sounds(after)) wrong('it sounds different');
    if (name === 'repeat') {
      const copy = between(after, to, to + (to - from));
      if (copy !== between(before, from, to)) wrong('the copy sounds different');
    }
    if (name === 'move' || name === 'copy') {
      const moved = now.find((q) => (name === 'move' ? q.placement.id === ref.placement : !before.tracks['t'].placements[q.placement.id] && q.uses > 1));
      if (moved === undefined) {
        if (name === 'move') wrong('it is gone');
      } else {
        const at = (moved.start[0] / moved.start[1]) * 4;
        if (between(after, at, at + to - from) !== between(before, from, to)) wrong('it sounds different');
      }
    }
    history.push({ before, ops });
    song = after;
  }
  for (const { before, ops } of history.toReversed()) {
    song = apply(song, invert(ops));
    if (JSON.stringify(sorted(song)) !== JSON.stringify(sorted(before))) (failures++, console.log(`  WRONG: seed ${seed}: undoing all`));
  }
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]));
}

console.log(`${RECIPES.length} songs, ${commands} random commands (${[...counts].map(([k, v]) => `${k} ${v}`).join(', ')}): ${failures} wrong`);
process.exitCode = failures === 0 ? 0 : 1;
