import type { FitWay } from '@mintplayer/mercator-snap';
import { adjust, type Adjustment, type AdjustmentModel, type AdjustmentRefusal, type PointPair } from '@mintplayer/mercator-survey';

// What the table of pairs shows (docs/mercator_surveying_PRD.md D21): the pairs, one row each, and what the fit leaves at them. The
// same table serves FITPOINTS and paste special, so it knows nothing of either.

/** A pair as the form lists it: a key that tells it from the others, the name it shows, and its two places in drawing units. */
export interface FitPair {
  readonly key: string;
  readonly label: string;
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
}

/** One row of the table. A row of a pair without a fit has no distances. */
export interface FitRow {
  readonly key: string;
  readonly label: string;
  readonly used: boolean;
  readonly dx: number | null;
  readonly dy: number | null;
  readonly length: number | null;
  /** The distance left is more than the tolerance. */
  readonly outside: boolean;
  /** The pair to leave out first. */
  readonly suggested: boolean;
}

export type FitResult = Adjustment | AdjustmentRefusal;

/** The model a way of fitting means; null for a given scale that is no number above zero. */
export function modelOf(way: FitWay, scale: number | null): AdjustmentModel | null {
  switch (way) {
    case 'helmert':
      return { kind: 'helmert', scale: 1 };
    case 'helmertScale':
      return { kind: 'helmert', scale: 'free' };
    case 'helmertGiven':
      return scale !== null && scale > 0 ? { kind: 'helmert', scale } : null;
    case 'affine':
      return { kind: 'affine' };
  }
}

/** Fits the pairs that are not left out. Null while the model is not complete (a given scale that is no number). */
export function fitOf(pairs: readonly FitPair[], unused: ReadonlySet<string>, model: AdjustmentModel | null, tolerance: number | null): FitResult | null {
  if (model === null) return null;
  const given: PointPair[] = pairs.map((pair) => ({ number: pair.key, from: pair.from, to: pair.to, used: !unused.has(pair.key) }));
  return adjust(given, model, tolerance === null ? {} : { tolerance });
}

/** The rows for the pairs, with the distances the fit leaves when there is one. */
export function rowsOf(pairs: readonly FitPair[], unused: ReadonlySet<string>, result: FitResult | null): FitRow[] {
  const fit = result !== null && result.ok ? result : null;
  return pairs.map((pair, i) => {
    const residual = fit?.residuals[i];
    return {
      key: pair.key,
      label: pair.label,
      used: !unused.has(pair.key),
      dx: residual?.dx ?? null,
      dy: residual?.dy ?? null,
      length: residual?.length ?? null,
      outside: residual?.outside ?? false,
      suggested: fit !== null && fit.suggestion === pair.key,
    };
  });
}

/** The largest distance a fit leaves at a pair that took part; 0 without one. */
export const worstOf = (fit: Adjustment): number => fit.residuals.reduce((worst, r) => (r.used && r.length > worst ? r.length : worst), 0);
