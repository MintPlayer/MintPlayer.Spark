import { describe, expect, it } from 'vitest';
import { cholesky, choleskyInverse, choleskySolve, NormalEquations, solveNormal } from './least-squares';

// Least squares on small dense systems (docs/mercator_field_scans_PRD.md D25, D37).

describe('cholesky', () => {
  // The textbook matrix whose factor is whole numbers.
  const a = [4, 12, -16, 12, 37, -43, -16, -43, 98];

  it('factors a symmetric positive definite matrix, solves with it and inverts it', () => {
    const l = cholesky(3, a)!;
    expect(Array.from(l)).toEqual([2, 0, 0, 6, 1, 0, -8, 5, 3]);
    // A·[1, 2, 3]
    expect(Array.from(choleskySolve(3, l, [-20, -43, 192])).map((v) => Number(v.toFixed(12)))).toEqual([1, 2, 3]);
    const inverse = choleskyInverse(3, l);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const product = [0, 1, 2].reduce((sum, k) => sum + a[i * 3 + k] * inverse[k * 3 + j], 0);
        expect(product).toBeCloseTo(i === j ? 1 : 0, 9);
      }
    }
  });

  it('refuses a matrix that is not positive definite: an unknown nothing fixes', () => {
    expect(cholesky(2, [1, 1, 1, 1])).toBeNull();
    expect(cholesky(2, [0, 0, 0, 1])).toBeNull();
  });
});

describe('normal equations', () => {
  it('fit a weighted line, with the covariance and the variance factor of the closed form', () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = [1.1, 2.9, 5.2, 6.8, 9.1];
    const weights = [1, 2, 1, 2, 1];
    const equations = new NormalEquations(2);
    xs.forEach((x, i) => equations.add([0, 1], [1, x], ys[i], weights[i]));
    const solution = solveNormal(equations)!;
    // The closed form of weighted least squares for y = a + b·x.
    const [sw, swx, swy, swxx, swxy] = xs.reduce(([a, b, c, d, e], x, i) => [a + weights[i], b + weights[i] * x, c + weights[i] * ys[i], d + weights[i] * x * x, e + weights[i] * x * ys[i]], [0, 0, 0, 0, 0]);
    const det = sw * swxx - swx * swx;
    const b = (sw * swxy - swx * swy) / det;
    const a = (swy - b * swx) / sw;
    expect(solution.values[0]).toBeCloseTo(a, 12);
    expect(solution.values[1]).toBeCloseTo(b, 12);
    expect(solution.covariance[0]).toBeCloseTo(swxx / det, 12);
    expect(solution.covariance[3]).toBeCloseTo(sw / det, 12);
    const residual = xs.reduce((sum, x, i) => sum + weights[i] * (ys[i] - a - b * x) ** 2, 0);
    expect(solution.residual).toBeCloseTo(residual, 10);
    expect(solution.redundancy).toBe(3);
    expect(solution.varianceFactor).toBeCloseTo(residual / 3, 10);
    expect(solveNormal(equations, true)!.covariance[0]).toBeCloseTo((swxx / det) * (residual / 3), 12);
  });

  it('add only to the unknowns an observation names', () => {
    const equations = new NormalEquations(4);
    equations.add([1, 3], [1, -1], 0.5, 4);
    expect(Array.from(equations.matrix)).toEqual([0, 0, 0, 0, 0, 4, 0, -4, 0, 0, 0, 0, 0, -4, 0, 4]);
    expect(Array.from(equations.vector)).toEqual([0, 2, 0, -2]);
  });

  it('give nothing for unknowns that what was measured does not fix', () => {
    const equations = new NormalEquations(2);
    equations.add([0, 1], [1, 1], 2, 1);
    equations.add([0, 1], [2, 2], 4, 1);
    expect(solveNormal(equations)).toBeNull();
  });
});
