import { readFileSync } from 'node:fs';
import { Front, NoteFinder, Score } from './index';

// The TypeScript against the same numbers as the C# (tests/MintPlayer.NoteHearing.Tests): what PyTorch makes of a sound, and what `notesOf` of
// @mintplayer/music-transcribe makes of an answer. ../tools writes the fixtures.

const golden = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')) as T;
const range = (count: number, value: (i: number) => number): number[] => Array.from({ length: count }, (_, i) => Math.fround(value(i)));
const furthest = (a: readonly number[], b: readonly number[]): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

/** Filters with the shape of the real ones. */
function filters(): number[] {
  const hann = (i: number): number => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 256);
  const turn = (i: number): number => 2 * Math.PI * Math.floor(i / 36) * (0.12 + 0.0065 * (i % 36));
  const lowpass = (i: number): number => {
    const x = (Math.PI * (i - 127.5)) / 2;
    return ((0.5 * Math.sin(x)) / x) * (0.5 + 0.5 * Math.cos((Math.PI * (i - 127.5)) / 128));
  };
  return [
    ...range(9216, (i) => hann(Math.floor(i / 36)) * Math.cos(turn(i))),
    ...range(9216, (i) => hann(Math.floor(i / 36)) * Math.sin(turn(i))),
    ...range(256, lowpass),
    ...range(309, (i) => 0.05 + 0.001 * i),
  ];
}

it.each([
  ['plain', []],
  ['tilted', range(309, (i) => 6 * Math.sin(i * 0.05))],
] as const)('draws the picture of a sound as PyTorch does: %s', (name, offsets) => {
  const sound = range(43_844, (t) => 0.4 * Math.sin(t * 0.0627) + 0.2 * Math.sin(t * 0.2071 + 1) * Math.exp(-t / 9000) + 0.05 * Math.sin(t * 1.37) + 0.01 * Math.sin(t * t * 0.00003));
  const expected = golden<{ step: number; plain: number[]; tilted: number[] }>('sound_picture_golden.json');
  const picture = new Front(filters()).picture(sound, [...offsets]).filter((_, i) => i % expected.step === 0);
  expect(picture.length).toBe(expected[name].length);
  expect(furthest(picture, expected[name])).toBeLessThan(2e-3);
});

interface Case {
  readonly frames: number;
  readonly seed: number;
  readonly onset: number;
  readonly frame: number;
  readonly shortest: number;
  readonly notes: number[][];
  readonly truth: number[][];
  readonly hits: number[];
}

/** Notes at random places that fade, over a floor of noise, as ../tools/generate_note_goldens.mjs makes them. */
function answers({ frames, seed }: Case): { notes: Float32Array; onsets: Float32Array } {
  let state = seed;
  const next = (): number => (state = (state * 16807) % 2147483647) / 2147483647;
  const notes = new Float32Array(frames * 88);
  const onsets = new Float32Array(frames * 88);
  for (let i = 0; i < notes.length; i++) {
    notes[i] = next() * 0.3;
    onsets[i] = next() * 0.2;
  }
  for (let n = 0; n < frames; n++) {
    const key = Math.floor(next() * 88);
    const from = Math.floor(next() * frames);
    const length = 3 + Math.floor(next() * 40);
    const level = 0.4 + next() * 0.6;
    const clear = next();
    for (let f = from; f < Math.min(frames, from + length); f++) notes[f * 88 + key] = Math.max(notes[f * 88 + key], level * (1 - (f - from) / (2 * length)));
    if (clear >= 0.7) continue;
    onsets[from * 88 + key] = level;
    if (from + 1 < frames) onsets[(from + 1) * 88 + key] = level * 0.8;
  }
  return { notes, onsets };
}

it('finds the notes that the app finds, and scores them alike', () => {
  for (const c of golden<Case[]>('notes_golden.json')) {
    const { notes, onsets } = answers(c);
    const found = NoteFinder.find([...notes], [...onsets], c.frames, c.onset, c.frame, c.shortest);
    expect(found.length).toBe(c.notes.length);
    expect(furthest(found.flatMap((n) => [n.key, n.start, n.end, n.level]), c.notes.flat())).toBeLessThan(1e-9);
    [0.05, 0.1].forEach((tolerance, i) => {
      const score = new Score();
      score.add(c.truth.map((t) => t[0]), c.truth.map((t) => t[1]), found.map((n) => n.key), found.map((n) => n.start), tolerance);
      expect([score.right, score.truth, score.heard]).toEqual([c.hits[i], c.truth.length, c.notes.length]);
    });
  }
});
