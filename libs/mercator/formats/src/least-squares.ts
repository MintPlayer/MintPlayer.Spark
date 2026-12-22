/**
 * Least squares on small dense systems (docs/mercator_field_scans_PRD.md D25, D37): the normal equations of a match of two scans (4 unknowns) and
 * of the adjustment of a job's stations (4 a station). A symmetric positive definite matrix is factored as L·Lᵀ (Cholesky), row by row, n × n
 * numbers in a plain array.
 */

/** The factor L of a symmetric positive definite matrix, lower triangle, row by row; null when the matrix isn't positive definite. */
export function cholesky(n: number, matrix: ArrayLike<number>): Float64Array | null {
  const l = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i * n + j];
      for (let k = 0; k < j; k++) sum -= l[i * n + k] * l[j * n + k];
      if (i === j) {
        // A pivot that isn't clearly positive: the unknowns aren't all fixed by what was measured.
        if (!(sum > 1e-300)) return null;
        l[i * n + i] = Math.sqrt(sum);
      } else l[i * n + j] = sum / l[j * n + j];
    }
  }
  return l;
}

/** x such that L·Lᵀ·x = b. */
export function choleskySolve(n: number, l: Float64Array, b: ArrayLike<number>): Float64Array {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= l[i * n + k] * y[k];
    y[i] = sum / l[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= l[k * n + i] * x[k];
    x[i] = sum / l[i * n + i];
  }
  return x;
}

/** The inverse of L·Lᵀ, row by row: the covariance of what normal equations with that matrix solve for, up to the variance of unit weight. */
export function choleskyInverse(n: number, l: Float64Array): Float64Array {
  const inverse = new Float64Array(n * n);
  const unit = new Float64Array(n);
  for (let column = 0; column < n; column++) {
    unit.fill(0);
    unit[column] = 1;
    const x = choleskySolve(n, l, unit);
    for (let row = 0; row < n; row++) inverse[row * n + column] = x[row];
  }
  return inverse;
}

/** Normal equations being added to: Aᵀ·P·A and Aᵀ·P·ℓ, one observation at a time. */
export class NormalEquations {
  readonly matrix: Float64Array;
  readonly vector: Float64Array;
  /** The sum of the weighted squares of the observations themselves, for the variance of unit weight. */
  squares = 0;
  observations = 0;

  constructor(readonly unknowns: number) {
    this.matrix = new Float64Array(unknowns * unknowns);
    this.vector = new Float64Array(unknowns);
  }

  /**
   * One observation: `value` ≈ Σ coefficients[k]·x[at[k]], with `weight` (1 / σ²). Only the unknowns it names: an observation of two stations
   * names their eight.
   */
  add(at: readonly number[], coefficients: readonly number[], value: number, weight: number): void {
    const n = this.unknowns;
    for (let a = 0; a < at.length; a++) {
      const wa = weight * coefficients[a];
      if (wa === 0) continue;
      this.vector[at[a]] += wa * value;
      for (let b = 0; b < at.length; b++) this.matrix[at[a] * n + at[b]] += wa * coefficients[b];
    }
    this.squares += weight * value * value;
    this.observations++;
  }
}

/** What least squares made of the observations: the unknowns, their covariance, and how well the observations agree with their weights. */
export interface Solution {
  readonly values: Float64Array;
  /** Row by row, already times the variance of unit weight when `scaled`. */
  readonly covariance: Float64Array;
  /** Σ p·v² over the observations: what is left of them after the solution. */
  readonly residual: number;
  /** Observations less unknowns. */
  readonly redundancy: number;
  /** residual / redundancy: about 1 when the weights tell the truth; NaN without any redundancy. */
  readonly varianceFactor: number;
}

/** Solves normal equations; null when what was measured doesn't fix every unknown. */
export function solveNormal(equations: NormalEquations, scaled = false): Solution | null {
  const n = equations.unknowns;
  const l = cholesky(n, equations.matrix);
  if (l === null) return null;
  const values = choleskySolve(n, l, equations.vector);
  let fitted = 0;
  for (let i = 0; i < n; i++) fitted += values[i] * equations.vector[i];
  // Σ p·v² = ℓᵀPℓ − xᵀAᵀPℓ, and never below 0 for rounding.
  const residual = Math.max(0, equations.squares - fitted);
  const redundancy = equations.observations - n;
  const varianceFactor = redundancy > 0 ? residual / redundancy : Number.NaN;
  const covariance = choleskyInverse(n, l);
  if (scaled && Number.isFinite(varianceFactor)) for (let i = 0; i < covariance.length; i++) covariance[i] *= varianceFactor;
  return { values, covariance, residual, redundancy, varianceFactor };
}
