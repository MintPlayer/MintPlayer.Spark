// Our own line breaking and vertical layout. Pure numbers: no VexFlow, no DOM.
import type { Measurement } from './engrave';

export interface System {
  first: number;
  end: number; // one past the last bar
  widths: number[];
  /** Top line of every staff, from the system's own top. */
  staffTops: number[];
  height: number;
  y: number;
}

export interface LayoutOptions {
  width: number;
  left: number;
  /** New systems are filled to this share of the width, so that an edit has room to grow. */
  fill: number;
  /** Keep the old breaks while a system still fits and is at least this full. */
  keepAbove: number;
}

const RIGHT = 10;

const natural = (m: Measurement[], first: number, end: number) => {
  let sum = m[first].startExtra;
  for (let i = first; i < end; i++) sum += m[i].width;
  return sum;
};

/**
 * Greedy packing that holds on to the previous breaks ("sticky"): an edit re-breaks only from the system
 * that no longer fits, and stops as soon as a new break meets an old one.
 */
export function breakLines(m: Measurement[], options: LayoutOptions, previous: number[] = []): number[] {
  const space = options.width - options.left - RIGHT;
  const old = new Set(previous);
  const starts: number[] = [];
  let first = 0;
  while (first < m.length) {
    starts.push(first);
    const at = previous.indexOf(first);
    const oldEnd = at < 0 ? undefined : previous[at + 1] ?? m.length;
    if (oldEnd !== undefined && oldEnd <= m.length) {
      const used = natural(m, first, oldEnd);
      if (used <= space && (oldEnd === m.length || used >= space * options.keepAbove)) {
        first = oldEnd;
        continue;
      }
    }
    let end = first + 1;
    let used = m[first].startExtra + m[first].width;
    while (end < m.length && used + m[end].width <= space * options.fill) {
      used += m[end].width;
      end++;
      if (old.has(end) && used >= space * options.keepAbove) break; // back in step with the old breaks
    }
    first = end;
  }
  return starts;
}

export function systemsFor(m: Measurement[], starts: number[], options: LayoutOptions): System[] {
  const space = options.width - options.left - RIGHT;
  let y = 10;
  return starts.map((first, s) => {
    const end = starts[s + 1] ?? m.length;
    const min = m.slice(first, end);
    const used = natural(m, first, end);
    const total = min.reduce((sum, x) => sum + x.width, 0);
    const last = end === m.length;
    const extra = last && used < space * 0.6 ? 0 : Math.max(0, space - used);
    const widths = min.map((x, i) => x.width + (i === 0 ? x.startExtra : 0) + (extra * x.width) / total);
    const staffTops: number[] = [];
    let cursor = 0;
    for (let k = 0; k < min[0].above.length; k++) {
      cursor += Math.max(...min.map((x) => x.above[k]));
      staffTops.push(cursor);
      cursor += 4 * 10 + Math.max(...min.map((x) => x.below[k]));
    }
    const system = { first, end, widths, staffTops, height: cursor + 10, y };
    y += system.height;
    return system;
  });
}
