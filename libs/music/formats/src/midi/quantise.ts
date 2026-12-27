import { QUARTER, WHOLE } from '../ticks';

// From the times of a performance to written ones (spike S6). Each quarter takes the straight grid or the triplet one, whichever fits its notes
// better. A file that was played freely also releases its notes early or late, so their lengths are read against what follows them.

export interface PlayedNote {
  /** In the file's own ticks. */
  readonly tick: number;
  readonly duration: number;
}

export interface Grid {
  /** The shortest straight value: 8, 16, 32 or 64. */
  readonly value: number;
  readonly triplets: boolean;
}

export const DEFAULT_GRID: Grid = { value: 32, triplets: true };

export interface Placed {
  /** In the song's ticks. */
  readonly at: number;
  readonly length: number;
}

/** Note values from a 32nd to a whole note, plain ones first: with the cost of choosing one, so that a plain value wins over a rare one. */
const VALUES: readonly (readonly [number, number])[] = [
  [WHOLE, 0],
  [WHOLE / 2, 0],
  [WHOLE / 4, 0],
  [WHOLE / 8, 0],
  [WHOLE / 16, 0],
  [WHOLE / 32, 0.02],
  [(WHOLE * 3) / 4, 0.03],
  [(WHOLE * 3) / 8, 0.03],
  [(WHOLE * 3) / 16, 0.04],
  [(WHOLE * 3) / 32, 0.06],
  [WHOLE / 6, 0.06],
  [WHOLE / 12, 0.04],
  [WHOLE / 24, 0.06],
  [WHOLE / 48, 0.1],
];

/** How much of its written length a key is usually held down. */
const HELD = 0.93;
/** A file whose times are nearly all on the grid was written, not played. */
const EXACT_SHARE = 0.98;
/** From this many ticks in a quarter, one tick is too short to be heard. */
const FINE = 96;

/** The notes' times in the song's ticks, and whether any had to be moved. */
export function quantise(notes: readonly PlayedNote[], ticksPerQuarter: number, grid: Grid = DEFAULT_GRID): { notes: readonly Placed[]; moved: number } {
  const scale = QUARTER / ticksPerQuarter;
  const straight = WHOLE / grid.value;
  // Three in the time of two of the next longer value: with a 32nd grid, triplet 16ths.
  const triplet = (straight * 4) / 3;
  const isOnGrid = (time: number) => [straight, ...(grid.triplets ? [triplet] : [])].some((s) => Math.abs(time - Math.round(time / s) * s) <= 1);
  // Some programs end each note one tick early, so that it is released before the next one of the same key: 479 in place of 480.
  const endsOnGrid = (late: number) => notes.reduce((count, n) => count + (isOnGrid((n.tick + n.duration + late) * scale) ? 1 : 0), 0);
  const early = ticksPerQuarter >= FINE && endsOnGrid(1) >= notes.length * EXACT_SHARE && endsOnGrid(0) < endsOnGrid(1) ? 1 : 0;
  const times = notes.map((n) => [n.tick * scale, (n.tick + n.duration + early) * scale] as const);
  const beatOf = (time: number) => Math.floor((time + QUARTER / 16) / QUARTER);

  const beats = new Map<number, number[]>();
  for (const pair of times) {
    for (const time of pair) {
      const list = beats.get(beatOf(time));
      if (list === undefined) beats.set(beatOf(time), [time]);
      else list.push(time);
    }
  }
  const chosen = new Map<number, number>();
  for (const [beat, list] of beats) {
    const error = (step: number) => list.reduce((sum, t) => sum + Math.abs(t - Math.round(t / step) * step), 0);
    chosen.set(beat, grid.triplets && error(triplet) < error(straight) * 0.8 ? triplet : straight);
  }
  const snap = (time: number) => {
    // A time that lies on either grid stays there: two voices may divide one beat differently.
    const fits = [straight, ...(grid.triplets ? [triplet] : [])].find((s) => Math.abs(time - Math.round(time / s) * s) <= 1);
    const step = fits ?? chosen.get(beatOf(time)) ?? straight;
    return Math.round(Math.round(time / step) * step);
  };

  const onGrid = times.reduce((count, pair) => count + pair.filter((t) => Math.abs(t - snap(t)) <= 1).length, 0);
  const exact = onGrid >= times.length * 2 * EXACT_SHARE;
  const starts = times.map(([start]) => snap(start));
  const onsets = [...new Set(starts)].sort((a, b) => a - b);

  let moved = 0;
  const placed = times.map(([start, end], i): Placed => {
    const at = starts[i];
    const written = exact ? Math.max(snap(end) - at, straight) : lengthOf(at, end - start, onsets, straight);
    if (Math.abs(at - start) > 1 || Math.abs(written - (end - start)) > 1) moved++;
    return { at, length: written };
  });
  return { notes: placed, moved };
}

/** The first onset after a time, by halving the list. */
function after(onsets: readonly number[], time: number): number {
  let low = 0;
  let high = onsets.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (onsets[middle] > time) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * The written length of a note that was held this long. A note is usually released a little before the next one that follows it, so an onset near
 * that moment is the best guess; a plain value is the other one.
 */
function lengthOf(at: number, held: number, onsets: readonly number[], shortest: number): number {
  const wanted = held / HELD;
  const off = (length: number) => Math.abs(Math.log(held / (length * HELD)));
  let best = shortest;
  let cost = Infinity;
  const offer = (length: number, extra: number) => {
    if (length < shortest) return;
    const found = off(length) + extra;
    if (found < cost) [best, cost] = [length, found];
  };
  for (const [value, extra] of VALUES) offer(value, extra);
  // Onsets around the moment of release, and the sum of values that reaches them.
  for (let i = after(onsets, at + wanted * 0.75); i < onsets.length && onsets[i] <= at + wanted * 1.3; i++) offer(onsets[i] - at, -0.04);
  return best;
}
