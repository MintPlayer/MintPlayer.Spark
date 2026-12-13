// The pairs a fit starts from (docs/mercator_surveying_PRD.md D21, D31): points that have the same number on both sides. A number
// that occurs more than once on a side is named and not guessed, because the wrong one would give a fit that looks right.

export interface NumberedPoint {
  readonly number: string;
  readonly x: number;
  readonly y: number;
}

export interface NumberedPair {
  readonly number: string;
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
}

/** A number that cannot pair: it occurs `count` times on `side`. */
export interface AmbiguousNumber {
  readonly number: string;
  readonly side: 'from' | 'to';
  readonly count: number;
}

export interface PairedNumbers {
  readonly pairs: readonly NumberedPair[];
  readonly ambiguous: readonly AmbiguousNumber[];
  /** The numbers of `from` that `to` has none of: they are not a problem, but the user may want to know. */
  readonly unmatched: number;
}

const grouped = (points: readonly NumberedPoint[]): Map<string, NumberedPoint[]> => {
  const groups = new Map<string, NumberedPoint[]>();
  for (const point of points) {
    if (point.number === '') continue;
    const group = groups.get(point.number);
    if (group === undefined) groups.set(point.number, [point]);
    else group.push(point);
  }
  return groups;
};

const BY_NUMBER = new Intl.Collator('en', { numeric: true });

/** Pairs the points by number, in the numbers' order (2 before 10). A point without a number takes no part. */
export function pairByNumber(from: readonly NumberedPoint[], to: readonly NumberedPoint[]): PairedNumbers {
  const sources = grouped(from);
  const targets = grouped(to);
  const pairs: NumberedPair[] = [];
  const ambiguous: AmbiguousNumber[] = [];
  let unmatched = 0;
  for (const [number, group] of [...sources].sort(([a], [b]) => BY_NUMBER.compare(a, b))) {
    const other = targets.get(number);
    if (other === undefined) {
      unmatched++;
      continue;
    }
    if (group.length > 1) ambiguous.push({ number, side: 'from', count: group.length });
    if (other.length > 1) ambiguous.push({ number, side: 'to', count: other.length });
    if (group.length === 1 && other.length === 1) pairs.push({ number, from: [group[0].x, group[0].y], to: [other[0].x, other[0].y] });
  }
  return { pairs, ambiguous, unmatched };
}
