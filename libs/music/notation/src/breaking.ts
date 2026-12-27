import type { Measurement, SystemLayout } from './geometry';
import { SPACE, STAFF_HEIGHT } from './geometry';
import type { StaffInfo } from './score';

// Our own line breaking and vertical layout. Pure numbers: no drawing.

export interface BreakOptions {
  /** The width to fill. */
  readonly width: number;
  /** New lines are filled to this share of the width, so that an edit has room to grow. */
  readonly fill?: number;
  /** An old break is kept while its line still fits and is at least this full. */
  readonly keepAbove?: number;
  /** At most so many bars on a line, for small screens (PRD D15); null for as many as fit. */
  readonly barsPerLine?: number | null;
  /** What the first line starts further to the right: on paper, the names of the parts stand before it. */
  readonly indent?: number;
}

/** Room for the brace at the left, and a little at the right. */
export const LEFT = 2.5 * SPACE;
export const RIGHT = SPACE;

const natural = (bars: readonly Measurement[], first: number, end: number): number =>
  bars.slice(first, end).reduce((sum, m) => sum + m.width, bars[first].startExtra);

/**
 * Greedy packing that holds on to the previous breaks ("sticky"): an edit breaks anew only from the line that no longer fits,
 * and stops as soon as a new break meets an old one. Returns the first bar of every line.
 */
export function breakLines(bars: readonly Measurement[], options: BreakOptions, previous: readonly number[] = []): readonly number[] {
  const { fill = 0.9, keepAbove = 0.6, barsPerLine = null, indent = 0 } = options;
  const most = barsPerLine ?? Infinity;
  const old = new Set(previous);
  const starts: number[] = [];
  let first = 0;
  while (first < bars.length) {
    const space = options.width - LEFT - RIGHT - (first === 0 ? indent : 0);
    starts.push(first);
    const at = previous.indexOf(first);
    const oldEnd = at < 0 ? undefined : (previous[at + 1] ?? bars.length);
    if (oldEnd !== undefined && oldEnd <= bars.length && oldEnd - first <= most) {
      const used = natural(bars, first, oldEnd);
      const full = barsPerLine !== null ? oldEnd - first === most : used >= space * keepAbove;
      if (used <= space && (oldEnd === bars.length || full)) {
        first = oldEnd;
        continue;
      }
    }
    let end = first + 1;
    let used = natural(bars, first, end);
    while (end < bars.length && end - first < most && used + bars[end].width <= space * (barsPerLine === null ? fill : 1)) {
      used += bars[end].width;
      end++;
      // Back in step with the old breaks.
      if (barsPerLine === null && old.has(end) && used >= space * keepAbove) break;
    }
    first = end;
  }
  return starts;
}

/** The distance between two staves of one track, and between two tracks, beyond what their notes need. */
const STAFF_GAP = 0;
const TRACK_GAP = SPACE;

export function layoutSystems(
  bars: readonly Measurement[],
  staves: readonly StaffInfo[],
  starts: readonly number[],
  options: BreakOptions,
): readonly SystemLayout[] {
  const { barsPerLine = null, indent = 0 } = options;
  let y = 0;
  return starts.map((first, index) => {
    const left = LEFT + (index === 0 ? indent : 0);
    const space = options.width - left - RIGHT;
    const end = starts[index + 1] ?? bars.length;
    const own = bars.slice(first, end);
    const used = natural(bars, first, end);
    const total = own.reduce((sum, m) => sum + m.width, 0);
    // A last line that is mostly empty stays short.
    const share = barsPerLine === null ? 1 : Math.min(1, (end - first) / barsPerLine);
    const short = end === bars.length && used < space * (barsPerLine === null ? 0.6 : share);
    const target = !short ? space : barsPerLine === null ? used : Math.max(used, space * share);
    const extra = Math.max(0, target - used);
    const widths = own.map((m, i) => m.width + (i === 0 ? m.startExtra : 0) + (extra * m.width) / total);

    const staffTops: number[] = [];
    const wordTops: number[] = [];
    let cursor = 0;
    staves.forEach((staff, k) => {
      if (k > 0) cursor += staff.staff === 0 ? TRACK_GAP : STAFF_GAP;
      cursor += Math.max(...own.map((m) => m.above[k]));
      staffTops.push(cursor);
      cursor += STAFF_HEIGHT + Math.max(...own.map((m) => m.below[k]));
      wordTops.push(cursor);
      cursor += Math.max(...own.map((m) => m.words[k]));
    });
    const width = left + widths.reduce((sum, w) => sum + w, 0) + RIGHT;
    const system = { first, end, widths, staffTops, wordTops, x: left, y, width, height: cursor + SPACE };
    y += system.height;
    return system;
  });
}
