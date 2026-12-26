// The spike's song model: exact fractions, spelled pitch, bars that are always full.

export interface Frac { n: number; d: number }
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
export const frac = (n: number, d = 1): Frac => {
  const g = gcd(n, d) || 1;
  return { n: n / g, d: d / g };
};
export const add = (a: Frac, b: Frac) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Frac, b: Frac) => frac(a.n * b.d - b.n * a.d, a.d * b.d);
export const cmp = (a: Frac, b: Frac) => a.n * b.d - b.n * a.d;
export const num = (a: Frac) => a.n / a.d;

export type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export interface Pitch { step: Step; alter: -2 | -1 | 0 | 1 | 2; octave: number }
export const diatonic = (p: Pitch) => p.octave * 7 + STEPS.indexOf(p.step);
export const pitchOfDiatonic = (d: number, alter: Pitch['alter'] = 0): Pitch => ({
  step: STEPS[((d % 7) + 7) % 7],
  alter,
  octave: Math.floor(d / 7),
});

export type Clef = 'treble' | 'bass' | 'percussion';
/** VexFlow's key line: 1 is the bottom staff line, 5 the top one. */
export const CLEF_SHIFT: Record<Clef, number> = { treble: 0, bass: 6, percussion: 0 };
export const lineOf = (p: Pitch, clef: Clef) => (diatonic(p) - 28) / 2 + CLEF_SHIFT[clef];
export const diatonicOfLine = (line: number, clef: Clef) => Math.round((line - CLEF_SHIFT[clef]) * 2) + 28;

export type Base = 'w' | 'h' | 'q' | '8' | '16' | '32';
export const BASES: Base[] = ['w', 'h', 'q', '8', '16', '32'];
const BASE_DEN: Record<Base, number> = { w: 1, h: 2, q: 4, '8': 8, '16': 16, '32': 32 };

export interface Note {
  id: string;
  pos: Frac; // from the bar's start, in whole notes
  base: Base;
  dots: 0 | 1 | 2;
  /** Sorted low to high. Empty means a rest. */
  pitches: Pitch[];
  /** Tied to the next note of the same voice. */
  tie?: boolean;
  /** A clef change just before this note (voice 0 only). */
  clef?: Clef;
  /** Members of a triplet share this id (3 in the time of 2). */
  tuplet?: string;
}

export const lengthOf = (base: Base, dots: number, triplet: boolean): Frac => {
  const f = frac((1 << (dots + 1)) - 1, BASE_DEN[base] * (1 << dots));
  return triplet ? frac(f.n * 2, f.d * 3) : f;
};
export const noteLength = (note: Note) => lengthOf(note.base, note.dots, note.tuplet !== undefined);

export interface StaffBar {
  voices: Note[][];
  /** A clef change at this bar line. */
  clef?: Clef;
  /** Beam group size; defaults to one beat. */
  beamGroup?: Frac;
  rev: number;
}
export interface Staff { clef: Clef; bars: StaffBar[] }
export interface Track { name: string; staves: Staff[] }
export interface Measure { time: [number, number]; key: string }
export interface Slur { from: string; to: string }
export interface Song { tracks: Track[]; measures: Measure[]; slurs: Slur[] }

let revision = 0;
let ids = 0;
export const nextRev = () => ++revision;
export const nextId = (prefix = 'n') => `${prefix}${++ids}`;

export const pitch = (text: string): Pitch => {
  const m = /^([A-G])(##|bb|#|b)?(\d)$/.exec(text);
  if (!m) throw new Error(`Bad pitch ${text}`);
  const alter = ({ '##': 2, '#': 1, b: -1, bb: -2 } as Record<string, Pitch['alter']>)[m[2] ?? ''] ?? 0;
  return { step: m[1] as Step, alter, octave: Number(m[3]) };
};
export const sortPitches = (p: Pitch[]) => p.sort((a, b) => diatonic(a) - diatonic(b) || a.alter - b.alter);

/** Writes positions from the order and lengths of the notes. */
export function place(notes: Note[]): Note[] {
  let pos = frac(0);
  for (const note of notes) {
    note.pos = pos;
    pos = add(pos, noteLength(note));
  }
  return notes;
}
export const voiceLength = (notes: Note[]) => notes.reduce((sum, n) => add(sum, noteLength(n)), frac(0));

export function staffList(song: Song) {
  return song.tracks.flatMap((track, t) => track.staves.map((staff, s) => ({ track, staff, t, s })));
}

/** mulberry32: the same song and edits on every run. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Random = () => number;
const int = (r: Random, n: number) => Math.floor(r() * n);
const one = <T>(r: Random, items: T[]) => items[int(r, items.length)];

interface Part { low: number; high: number; chords: number; subdivide: number; drums?: boolean }

function randomPitches(r: Random, part: Part): Pitch[] {
  const d = part.low + int(r, part.high - part.low);
  const alter = r() < 0.08 ? one<Pitch['alter']>(r, [-1, 1]) : 0;
  const list = [pitchOfDiatonic(d, alter)];
  if (r() < part.chords) {
    list.push(pitchOfDiatonic(d + 2));
    if (r() < 0.5) list.push(pitchOfDiatonic(d + (r() < 0.2 ? 3 : 4)));
  }
  return sortPitches(list);
}

function randomBeat(r: Random, part: Part): Note[] {
  const make = (base: Base, extra: Partial<Note> = {}): Note => ({
    id: nextId(), pos: frac(0), base, dots: 0, pitches: r() < 0.1 ? [] : randomPitches(r, part), ...extra,
  });
  const x = r();
  if (x < part.subdivide * 0.2) return [make('16'), make('16'), make('16'), make('16')];
  if (x < part.subdivide * 0.3) {
    const tuplet = nextId('t');
    return [make('8', { tuplet }), make('8', { tuplet }), make('8', { tuplet })];
  }
  if (x < part.subdivide) return [make('8'), make('8')];
  return [make('q')];
}

function randomVoice(r: Random, part: Part, beats: number): Note[] {
  const notes: Note[] = [];
  for (let b = 0; b < beats; b++) notes.push(...randomBeat(r, part));
  return place(notes);
}

function drumBar(beats: number): Note[][] {
  const hat = () => ({ id: nextId(), pos: frac(0), base: '8' as Base, dots: 0 as const, pitches: [pitch('G5')] });
  const up = place(Array.from({ length: beats * 2 }, hat));
  const down = place(Array.from({ length: beats }, (_, i) => ({
    id: nextId(), pos: frac(0), base: 'q' as Base, dots: 0 as const, pitches: [pitch(i % 2 ? 'C5' : 'F4')],
  })));
  return [up, down];
}

/** The benchmark song: 4 tracks (5 staves), 100 bars, key and time changes, ties and slurs. */
export function randomSong(bars = 100, seed = 1): Song {
  const r = rng(seed);
  const measures: Measure[] = Array.from({ length: bars }, (_, i) => ({
    time: i >= 48 && i < 56 ? [3, 4] : [4, 4],
    key: i >= 66 ? 'Bb' : i >= 32 ? 'D' : 'C',
  }));
  const parts: [string, [Clef, Part][]][] = [
    ['Piano', [['treble', { low: 28, high: 40, chords: 0.35, subdivide: 0.6 }], ['bass', { low: 16, high: 26, chords: 0.3, subdivide: 0.3 }]]],
    ['Violin', [['treble', { low: 29, high: 42, chords: 0, subdivide: 0.7 }]]],
    ['Bass', [['bass', { low: 14, high: 24, chords: 0, subdivide: 0.4 }]]],
    ['Drums', [['percussion', { low: 31, high: 39, chords: 0, subdivide: 0.5, drums: true }]]],
  ];
  const tracks: Track[] = parts.map(([name, staves]) => ({
    name,
    staves: staves.map(([clef, part]) => ({
      clef,
      bars: measures.map((m) => ({
        rev: nextRev(),
        voices: part.drums ? drumBar(m.time[0]) : [randomVoice(r, part, m.time[0])],
      })),
    })),
  }));
  const slurs: Slur[] = [];
  const violin = tracks[1].staves[0].bars;
  for (let i = 2; i < bars - 1; i += 7) {
    const a = violin[i].voices[0].find((n) => n.pitches.length);
    const b = [...violin[i + (i % 2)].voices[0]].reverse().find((n) => n.pitches.length);
    if (a && b && a !== b) slurs.push({ from: a.id, to: b.id });
    const last = tracks[2].staves[0].bars[i].voices[0].at(-1)!;
    const first = tracks[2].staves[0].bars[i + 1].voices[0][0];
    if (last.pitches.length && !last.tuplet && !first.tuplet) {
      last.tie = true;
      first.pitches = last.pitches.map((p) => ({ ...p }));
    }
  }
  return { tracks, measures, slurs };
}

export interface Edit { bar: number; staff: number; kind: string }

/** One random edit that keeps the bar full, as D14 asks. */
export function randomEdit(song: Song, r: Random, bar = int(r, song.measures.length)): Edit {
  const staves = staffList(song);
  const staff = int(r, staves.length);
  const staffBar = staves[staff].staff.bars[bar];
  const voice = one(r, staffBar.voices);
  const i = int(r, voice.length);
  const note = voice[i];
  const fresh = () => [pitchOfDiatonic(staves[staff].staff.clef === 'bass' ? 18 + int(r, 7) : 29 + int(r, 9))];
  let kind: string;
  const roll = int(r, 6);
  if (!note.pitches.length) {
    note.pitches = fresh();
    kind = 'rest to note';
  } else if (roll === 0) {
    const shift = one(r, [-2, -1, 1, 2]);
    note.pitches = note.pitches.map((p) => pitchOfDiatonic(diatonic(p) + shift, p.alter));
    kind = 'move pitch';
  } else if (roll === 1) {
    note.pitches[0] = { ...note.pitches[0], alter: note.pitches[0].alter === 0 ? 1 : 0 };
    kind = 'accidental';
  } else if (roll === 2) {
    const top = diatonic(note.pitches[note.pitches.length - 1]);
    if (note.pitches.length < 4) note.pitches.push(pitchOfDiatonic(top + one(r, [1, 2])));
    else note.pitches.pop();
    kind = 'chord';
  } else if (roll === 3 && !note.tuplet && !note.dots && BASES.indexOf(note.base) < 4) {
    const base = BASES[BASES.indexOf(note.base) + 1];
    voice.splice(i, 1, { ...note, base, tie: false }, { id: nextId(), pos: frac(0), base, dots: 0, pitches: fresh(), tie: note.tie });
    place(voice);
    kind = 'split';
  } else if (roll === 4 && !note.tuplet && !note.dots && voice[i + 1] && !voice[i + 1].tuplet && !voice[i + 1].dots
    && voice[i + 1].base === note.base && !voice[i + 1].clef && note.base !== 'w') {
    voice.splice(i, 2, { ...note, base: BASES[BASES.indexOf(note.base) - 1], tie: voice[i + 1].tie });
    place(voice);
    kind = 'merge';
  } else {
    note.pitches = [];
    note.tie = false;
    kind = 'delete';
  }
  sortPitches(note.pitches);
  staffBar.rev = nextRev();
  return { bar, staff, kind };
}
