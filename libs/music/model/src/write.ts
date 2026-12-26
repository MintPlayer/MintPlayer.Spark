import type { Fraction } from './fraction';
import { add, compare, divide, earliest, equals, fraction, isMultiple, latest, multiply, subtract, timesIn, ZERO } from './fraction';
import type { Clip, Meter, NoteEvent, Tuplet } from './song';
import { barLength, beatLength, isCompound } from './song';

// How one voice is written in one bar: the note values, dots, ties and rests that the stored notes and the meter ask for (PRD D4).

/** One note head with its value, or one rest. */
export interface Written {
  /** The stored note; null for a rest. */
  readonly event: NoteEvent | null;
  /** From the start of the bar, as it sounds. */
  readonly at: Fraction;
  /** As it sounds: in a triplet, two thirds of what is written. */
  readonly length: Fraction;
  /** The value: 1 is a whole note, 4 a quarter. */
  readonly value: number;
  readonly dots: number;
  /** A rest that fills the bar, whatever the meter. */
  readonly wholeBar: boolean;
  readonly tieFrom: boolean;
  readonly tieTo: boolean;
  readonly tuplet: Tuplet | null;
}

/** The shortest value that is written: a 64th. Shorter notes come only from playing, and are drawn as this one. */
export const SHORTEST = 64;

/** The value and the dots of a length, or null when no single note has it. */
export function noteValue(length: Fraction): { readonly value: number; readonly dots: number } | null {
  const [n, d] = length;
  if ((d & (d - 1)) !== 0) return null;
  // n is 1, 3 or 7: no dot, one, or two. A double whole note isn't written.
  const dots = n === 1 ? 0 : n === 3 ? 1 : n === 7 ? 2 : -1;
  const value = d / 2 ** dots;
  return dots < 0 || value < 1 || value > SHORTEST ? null : { value, dots };
}

interface Grid {
  readonly half: Fraction | null;
  readonly beat: Fraction;
  readonly compound: boolean;
}

function gridOf(meter: Meter): Grid {
  const beat = beatLength(meter);
  const beats = timesIn(barLength(meter), beat);
  return { half: beats >= 4 && beats % 2 === 0 ? multiply(beat, fraction(beats / 2)) : null, beat, compound: isCompound(meter) };
}

/** The first multiple of `grid` after `from`. */
const nextMultiple = (from: Fraction, grid: Fraction): Fraction => multiply(grid, fraction(timesIn(from, grid) + 1));

const crosses = (from: Fraction, to: Fraction, grid: Fraction): boolean => compare(nextMultiple(from, grid), to) < 0;

/** Whether one note or rest may stand here, or whether it would hide where the beats are. */
function readable(from: Fraction, to: Fraction, dots: number, grid: Grid, rest: boolean): boolean {
  const length = subtract(to, from);
  const onBeat = isMultiple(from, grid.beat);
  const beatCrossed = crosses(from, to, grid.beat);
  const halfCrossed = grid.half !== null && crosses(from, to, grid.half);
  if (rest) {
    if (halfCrossed) return false;
    if (beatCrossed) return onBeat && isMultiple(length, grid.beat) && grid.half !== null && isMultiple(from, grid.half);
    if (dots > 0) return grid.compound && equals(length, grid.beat);
    return isMultiple(subtract(from, multiply(grid.beat, fraction(timesIn(from, grid.beat)))), length);
  }
  if (!beatCrossed) return true;
  if (grid.compound) return onBeat && isMultiple(length, grid.beat) && (!halfCrossed || from[0] === 0);
  if (from[0] === 0) return true;
  if (halfCrossed) return onBeat && dots === 0;
  // An off-beat quarter between two eighths reads well; anything longer is tied over the beat.
  return onBeat || (dots === 0 && compare(length, grid.beat) <= 0 && isMultiple(from, divide(length, fraction(2))));
}

interface Piece {
  readonly from: Fraction;
  readonly to: Fraction;
  readonly value: number;
  readonly dots: number;
}

/** Cuts a stretch into values that can be written: at the middle of the bar first, then at a beat, then at ever smaller parts of one. */
function split(from: Fraction, to: Fraction, grid: Grid, rest: boolean): readonly Piece[] {
  const whole = noteValue(subtract(to, from));
  if (whole !== null && readable(from, to, whole.dots, grid, rest)) return [{ from, to, ...whole }];
  const levels = [...(grid.half === null ? [] : [grid.half]), grid.beat];
  let part = grid.compound ? divide(grid.beat, fraction(3)) : divide(grid.beat, fraction(2));
  while (part[1] <= SHORTEST) {
    levels.push(part);
    part = divide(part, fraction(2));
  }
  for (const level of levels) {
    const cut = nextMultiple(from, level);
    if (compare(cut, to) < 0) return [...split(from, cut, grid, rest), ...split(cut, to, grid, rest)];
  }
  return [{ from, to, ...(whole ?? { value: SHORTEST, dots: 0 }) }];
}

/** A stretch of the bar that is written in one way: as it is, or inside a tuplet. */
interface Region {
  readonly from: Fraction;
  readonly to: Fraction;
  readonly tuplet: Tuplet | null;
}

function regionsOf(tuplets: readonly Tuplet[], from: Fraction, to: Fraction): readonly Region[] {
  const regions: Region[] = [];
  let at = from;
  for (const tuplet of [...tuplets].sort((a, b) => compare(a.at, b.at))) {
    const end = add(tuplet.at, tuplet.length);
    // One that the meter cuts in two can't be written as a tuplet; its notes are still there.
    if (compare(tuplet.at, at) < 0 || compare(end, to) > 0) continue;
    if (compare(at, tuplet.at) < 0) regions.push({ from: at, to: tuplet.at, tuplet: null });
    regions.push({ from: tuplet.at, to: end, tuplet });
    at = end;
  }
  if (compare(at, to) < 0) regions.push({ from: at, to, tuplet: null });
  return regions;
}

export const eventsOf = (clip: Clip, staff: number, voice: number): readonly NoteEvent[] =>
  Object.values(clip.events)
    .filter((e) => e.staff === staff && e.voice === voice)
    .sort((a, b) => compare(a.at, b.at));

/**
 * Writes one voice of one staff in the bar that starts at `start` in the clip. `events` are the voice's notes in their order. A second voice without
 * notes in the bar gives nothing; the first gives a rest.
 */
export function writeBar(events: readonly NoteEvent[], tuplets: readonly Tuplet[], start: Fraction, meter: Meter, voice = 0): readonly Written[] {
  const end = add(start, barLength(meter));
  const inBar = events.filter((e) => compare(e.at, end) < 0 && compare(add(e.at, e.length), start) > 0);
  if (inBar.length === 0) {
    if (voice > 0) return [];
    return [{ event: null, at: ZERO, length: barLength(meter), value: 1, dots: 0, wholeBar: true, tieFrom: false, tieTo: false, tuplet: null }];
  }

  const written: Written[] = [];
  const barGrid = gridOf(meter);
  for (const region of regionsOf(tuplets, start, end)) {
    const { tuplet } = region;
    // Inside a tuplet time runs from its own start, at the speed of what is written.
    const origin = tuplet === null ? start : region.from;
    const ratio = tuplet === null ? fraction(1) : fraction(tuplet.actual, tuplet.normal);
    const grid: Grid = tuplet === null ? barGrid : { half: null, beat: divide(multiply(tuplet.length, ratio), fraction(tuplet.actual)), compound: false };
    const put = (event: NoteEvent | null, from: Fraction, to: Fraction) => {
      const inner = (time: Fraction) => multiply(subtract(time, origin), ratio);
      for (const piece of split(inner(from), inner(to), grid, event === null)) {
        const at = add(origin, divide(piece.from, ratio));
        const length = divide(subtract(piece.to, piece.from), ratio);
        written.push({
          event,
          at: subtract(at, start),
          length,
          value: piece.value,
          dots: piece.dots,
          wholeBar: false,
          tieFrom: event !== null && compare(event.at, at) < 0,
          tieTo: event !== null && compare(add(event.at, event.length), add(at, length)) > 0,
          tuplet,
        });
      }
    };

    let at = region.from;
    for (const event of inBar) {
      const from = latest(event.at, at);
      const to = earliest(add(event.at, event.length), region.to);
      if (compare(from, to) >= 0) continue;
      if (compare(at, from) < 0) put(null, at, from);
      put(event, from, to);
      at = to;
    }
    if (compare(at, region.to) < 0) put(null, at, region.to);
  }
  return written;
}
