import type { Fraction } from './fraction';
import { compare, toNumber } from './fraction';

// What of a track changes along the song (docs/mintbeats_PRD.md D67): a line through points, for its volume, its pan and what it sends to the reverb and
// the delay. A track without points for one of them has the value of its slider from start to end.

export const AUTOMATED = ['volume', 'pan', 'reverb', 'delay'] as const;
export type Automated = (typeof AUTOMATED)[number];

export interface AutomationPoint {
  /** In the score, so a repeat plays the same line again. */
  readonly at: Fraction;
  /** In the unit of the slider: 0 to 1, or -1 to 1 for the pan. */
  readonly value: number;
}

/** The points of each line, in order, no two at the same time. */
export type Automation = { readonly [K in Automated]: readonly AutomationPoint[] };

export const NO_AUTOMATION: Automation = { volume: [], pan: [], reverb: [], delay: [] };

/** On one line. The server's limit for a track's own data has room for four such lines. */
export const MAX_POINTS = 200;

export const rangeOf = (what: Automated): readonly [low: number, high: number] => (what === 'pan' ? [-1, 1] : [0, 1]);

/** Which lines a track has. */
export const automatedOf = (automation: Automation): readonly Automated[] => AUTOMATED.filter((what) => automation[what].length > 0);

/** A line in plain numbers. Two points at the same time are a jump: the second one counts from there on. */
export interface LinePoint {
  readonly at: number;
  readonly value: number;
}

/** The height of a line: straight between its points, and level before the first and after the last. */
export function lineAt(points: readonly LinePoint[], at: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle].at <= at) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return points[0].value;
  const before = points[low - 1];
  if (low === points.length) return before.value;
  const after = points[low];
  return before.value + ((after.value - before.value) * (at - before.at)) / (after.at - before.at);
}

const plain = (points: readonly AutomationPoint[]): readonly LinePoint[] => points.map((p) => ({ at: toNumber(p.at), value: p.value }));

/** The value at a time of the score, or null when there is no line. */
export const automationAt = (points: readonly AutomationPoint[], at: Fraction): number | null => (points.length === 0 ? null : lineAt(plain(points), toNumber(at)));

/** With a point, in place of one at the same time. */
export const withPoint = (points: readonly AutomationPoint[], point: AutomationPoint): readonly AutomationPoint[] =>
  [...withoutPoint(points, point.at), point].sort((a, b) => compare(a.at, b.at));

export const withoutPoint = (points: readonly AutomationPoint[], at: Fraction): readonly AutomationPoint[] => points.filter((p) => compare(p.at, at) !== 0);

/** Each line changed by the same function; null when it says so for one of them. */
export function mapLines(automation: Automation, change: (points: readonly AutomationPoint[]) => readonly AutomationPoint[] | null): Automation | null {
  const next: { -readonly [K in Automated]: Automation[K] } = { ...automation };
  for (const what of AUTOMATED) {
    const points = change(automation[what]);
    if (points === null) return null;
    next[what] = points;
  }
  return next;
}

/** Without the points from `from` up to `to`, and such that nothing changes from `to` on. The same object when there are none. */
export function clearLines(automation: Automation, from: Fraction, to: Fraction): Automation {
  const isInside = (p: AutomationPoint): boolean => compare(p.at, from) >= 0 && compare(p.at, to) < 0;
  if (!AUTOMATED.some((what) => automation[what].some(isInside))) return automation;
  return mapLines(automation, (points) => {
    if (!points.some(isInside)) return points;
    const rest = points.filter((p) => !isInside(p));
    return rest.some((p) => compare(p.at, to) === 0) ? rest : withPoint(rest, { at: to, value: automationAt(points, to) as number });
  }) as Automation;
}
