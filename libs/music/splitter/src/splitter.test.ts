import { readFileSync } from 'node:fs';
import { Spectrum, SplitWindows } from './index';

// The TypeScript against the same numbers as the C# (tests/MintPlayer.MusicSplitter.Tests): what PyTorch makes of a sound.

interface Golden {
  readonly samples: number;
  readonly firstFrame: number;
  readonly step: number;
  readonly mix: number[];
  readonly loudness: number[];
}

const golden = JSON.parse(readFileSync(new URL('../fixtures/spectrum_golden.json', import.meta.url), 'utf8')) as Golden;
const sound = (count: number, value: (t: number) => number): number[] => Array.from({ length: count }, (_, t) => Math.fround(value(t)));
const left = (count: number): number[] => sound(count, (t) => 0.4 * Math.sin(t * 0.0627) + 0.2 * Math.sin(t * 0.2071 + 1) * Math.exp(-t / 90000) + 0.01 * Math.sin(t * t * 0.000003));
const right = (count: number): number[] => sound(count, (t) => 0.3 * Math.sin(t * 0.0313 + 2) + 0.05 * Math.sin(t * 1.37) + 0.02);
const furthest = (a: readonly number[], b: readonly number[]): number => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0);

it('draws the pictures of a sound as PyTorch does', () => {
  const mix = new Spectrum().mix(left(golden.samples), right(golden.samples), golden.firstFrame);
  const some = (numbers: readonly number[]): number[] => numbers.filter((_, i) => i % golden.step === 0);
  expect(some(mix).length).toBe(golden.mix.length);
  expect(furthest(some(mix), golden.mix)).toBeLessThan(1e-5);
  expect(furthest(some(Spectrum.loudness(mix)), golden.loudness)).toBeLessThan(1e-4);
});

it('makes the same sound again of all windows of a recording', () => {
  const samples = 230_000; // two windows
  const [l, r] = [left(samples), right(samples)];
  const [toLeft, toRight] = [new Array<number>(samples).fill(0), new Array<number>(samples).fill(0)];
  const spectrum = new Spectrum();
  expect(SplitWindows.count(samples)).toBe(2);
  for (let w = 0; w < 2; w++) {
    const first = SplitWindows.firstFrame(w);
    spectrum.addSound(spectrum.mix(l, r, first), 0, SplitWindows.Edge, SplitWindows.Edge + SplitWindows.Kept, first, toLeft, toRight);
  }
  // The highest tone is left out, so it is not exact.
  expect(furthest(toLeft, l)).toBeLessThan(1e-3);
  expect(furthest(toRight, r)).toBeLessThan(1e-3);
});
