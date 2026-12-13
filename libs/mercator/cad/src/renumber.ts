import { numberSortKey, stepNumber } from './point-numbers';

// Giving points other numbers (docs/mercator_surveying_PRD.md D5): counting on from a number, or by adding an amount. Pure: who
// the points are, and in which order, is the caller's.

/** What happens when a new number belongs to another point already: it is skipped, or used a second time. */
export type ExistingNumbers = 'skip' | 'use';

export type RenumberRule =
  /** `first`, and then `step` further for each point. `skip` passes over a number that exists. */
  | { readonly by: 'count'; readonly first: string; readonly step: number; readonly existing: ExistingNumbers }
  /** Each number `offset` further. With `skip`, a point whose new number exists keeps its own. */
  | { readonly by: 'offset'; readonly offset: number; readonly existing: ExistingNumbers };

export interface NumberedPoint {
  readonly handle: string;
  readonly number: string;
}

export interface Renumbered {
  /** The new numbers by handle, of the points whose number changes. */
  readonly numbers: ReadonlyMap<string, string>;
  /** How many points could not get a new number: they keep theirs. */
  readonly kept: number;
}

/** The points as people count them: `P2` before `P10`. Those without a number come last, as they were. */
export function inNumberOrder<T extends NumberedPoint>(points: readonly T[]): T[] {
  const keyed = points.map((point) => ({ point, key: numberSortKey(point.number) }));
  keyed.sort((a, b) => (a.key === '' || b.key === '' ? Number(a.key === '') - Number(b.key === '') : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return keyed.map(({ point }) => point);
}

/** The points' new numbers, in their order. `taken` tells whether a number belongs to a point that is not among them. */
export function renumber(points: readonly NumberedPoint[], rule: RenumberRule, taken: (number: string) => boolean): Renumbered {
  return rule.by === 'count' ? counted(points, rule, taken) : moved(points, rule, taken);
}

function counted(points: readonly NumberedPoint[], rule: Extract<RenumberRule, { by: 'count' }>, taken: (number: string) => boolean): Renumbered {
  if (!Number.isSafeInteger(rule.step) || rule.step === 0) throw new RangeError(`A step is a whole number other than 0, not ${rule.step}.`);
  // A first number without digits starts counting behind it, as a new point's does (`nextNumber`).
  const following = (number: string): string | null => (/\d/u.test(number) ? stepNumber(number, rule.step) : `${number}1`);
  const numbers = new Map<string, string>();
  let next: string | null = rule.first;
  let kept = 0;
  for (const point of points) {
    while (next !== null && rule.existing === 'skip' && taken(next)) next = following(next);
    // Counting down ended at 0.
    if (next === null) {
      kept++;
      continue;
    }
    if (next !== point.number) numbers.set(point.handle, next);
    next = following(next);
  }
  return { numbers, kept };
}

function moved(points: readonly NumberedPoint[], rule: Extract<RenumberRule, { by: 'offset' }>, taken: (number: string) => boolean): Renumbered {
  const numbers = new Map<string, string>();
  const wanting = new Map<string, NumberedPoint[]>();
  const keeping: NumberedPoint[] = [];
  for (const point of points) {
    const number = stepNumber(point.number, rule.offset);
    if (number === null || (rule.existing === 'skip' && taken(number))) {
      keeping.push(point);
      continue;
    }
    numbers.set(point.handle, number);
    const others = wanting.get(number);
    if (others === undefined) wanting.set(number, [point]);
    else others.push(point);
  }
  // A point that keeps its number holds it: whoever wanted that one keeps their own too, and so on.
  if (rule.existing === 'skip') {
    for (const point of keeping) {
      if (point.number === '') continue;
      const others = wanting.get(point.number) ?? [];
      wanting.delete(point.number);
      for (const other of others) {
        numbers.delete(other.handle);
        keeping.push(other);
      }
    }
  }
  return { numbers, kept: keeping.length };
}

type At = readonly [number, number];

const apart = (a: At, b: At): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * A shape's corners in the order its points are counted in: from the corner nearest to `near`, and around a closed shape
 * clockwise or the other way. An open one is followed from the end nearest to `near`.
 */
export function cornersFrom(corners: readonly At[], closed: boolean, near: At, clockwise: boolean): At[] {
  const ring = [...corners];
  const isClosed = closed || (ring.length > 2 && apart(ring[0], ring[ring.length - 1]) === 0);
  if (!isClosed) return ring.length > 1 && apart(ring[ring.length - 1], near) < apart(ring[0], near) ? ring.reverse() : ring;
  if (ring.length > 1 && apart(ring[0], ring[ring.length - 1]) === 0) ring.pop();
  // From the first corner, so that coordinates of a hundred thousand metres lose no digits in the products.
  const [x, y] = ring[0] ?? [0, 0];
  const area = ring.reduce((sum, a, i) => {
    const b = ring[(i + 1) % ring.length];
    return sum + (a[0] - x) * (b[1] - y) - (b[0] - x) * (a[1] - y);
  }, 0);
  if (area > 0 === clockwise) ring.reverse();
  const start = ring.reduce((best, corner, i) => (apart(corner, near) < apart(ring[best], near) ? i : best), 0);
  return [...ring.slice(start), ...ring.slice(0, start)];
}

/**
 * The points that stand on the corners, one per corner and in their order, and how many corners have none. Of several points on
 * one corner, the first counts: the others are not the shape's.
 */
export function pointsOnCorners<T extends { readonly x: number; readonly y: number }>(corners: readonly At[], points: readonly T[], tolerance: number): { readonly points: T[]; readonly empty: number } {
  const found: (T | undefined)[] = corners.map(() => undefined);
  for (const point of points) {
    const at = corners.findIndex((corner, i) => found[i] === undefined && Math.abs(corner[0] - point.x) <= tolerance && Math.abs(corner[1] - point.y) <= tolerance);
    if (at >= 0) found[at] = point;
  }
  const on = found.filter((point): point is T => point !== undefined);
  return { points: on, empty: corners.length - on.length };
}
