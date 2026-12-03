import { distance, TAU, type Point, type Vec2 } from './geometry';

// Splines through fit points (SPLINE, PRD §5.37 M5d): a drawing tool stores the NURBS as well as the fit points,
// because a renderer draws a spline from its control points and knots (with only fit points it draws chords).

/** A B-spline: its degree, its knots (degree + control points + 1 of them) and its control points. */
export interface InterpolatedSpline {
  readonly degree: number;
  readonly knots: readonly number[];
  readonly controlPoints: readonly Vec2[];
}

/** The span of `u` in the knots: the k with knots[k] <= u < knots[k + 1], held in [degree, count - 1] (Piegl and Tiller, A2.1). */
function findSpan(degree: number, count: number, u: number, knots: readonly number[]): number {
  let k = degree;
  while (k < count - 1 && u >= knots[k + 1]) k++;
  return k;
}

/** The degree + 1 basis functions that are not zero at `u`, in span `k` (A2.2). */
function basisFunctions(k: number, u: number, degree: number, knots: readonly number[]): number[] {
  const n = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  n[0] = 1;
  for (let j = 1; j <= degree; j++) {
    left[j] = u - knots[k + 1 - j];
    right[j] = knots[k + j] - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denominator = right[r + 1] + left[j - r];
      const temp = denominator === 0 ? 0 : n[r] / denominator;
      n[r] = saved + right[r + 1] * temp;
      saved = left[j - r] * temp;
    }
    n[j] = saved;
  }
  return n;
}

/** Solves the square system `a·x = b` (x, b of points) by Gaussian elimination with partial pivoting; a is destroyed. */
function solve(a: number[][], b: Vec2[]): Vec2[] {
  const n = b.length;
  const x = b.map((p): Vec2 => [p[0], p[1]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    if (Math.abs(a[pivot][col]) < 1e-14) throw new Error('The fit points have no spline through them.');
    [a[col], a[pivot]] = [a[pivot], a[col]];
    [x[col], x[pivot]] = [x[pivot], x[col]];
    for (let row = col + 1; row < n; row++) {
      const factor = a[row][col] / a[col][col];
      if (factor === 0) continue;
      for (let c = col; c < n; c++) a[row][c] -= factor * a[col][c];
      x[row] = [x[row][0] - factor * x[col][0], x[row][1] - factor * x[col][1]];
    }
  }
  for (let row = n - 1; row >= 0; row--) {
    let [sx, sy] = x[row];
    for (let c = row + 1; c < n; c++) {
      sx -= a[row][c] * x[c][0];
      sy -= a[row][c] * x[c][1];
    }
    x[row] = [sx / a[row][row], sy / a[row][row]];
  }
  return x;
}

/** The chord-length parameters of the points, from 0, one per point, and the length of the whole way (closed: back to the first). */
function chordParameters(points: readonly Point[], closed: boolean): { t: number[]; total: number } {
  const t = [0];
  for (let i = 1; i < points.length; i++) t.push(t[i - 1] + distance(points[i - 1], points[i]));
  const total = closed ? t[t.length - 1] + distance(points[points.length - 1], points[0]) : t[t.length - 1];
  return { t, total };
}

/**
 * The cubic spline through the points, as a B-spline. Parameters by chord length. An open spline is clamped, with its
 * knots by averaging the parameters and its control points from the global interpolation (Piegl and Tiller, A9.1); the
 * ends have no conditions beyond that (AutoCAD's default, "not a knot" too). Two points give a line (degree 1), three a
 * parabola (degree 2): a cubic needs four.
 *
 * A closed spline (three points or more) is periodic: its knots are the parameters repeated one period on, its
 * control points the first n + 3 of a cycle, and the n equations C(tᵢ) = Pᵢ are solved cyclically. The curve is then
 * C² where its ends meet, with the same tangent and curvature there, as AutoCAD's closed spline is.
 */
export function interpolateSpline(points: readonly Point[], closed: boolean): InterpolatedSpline {
  if (points.length < 2) throw new Error('A spline needs two points or more.');
  const wrap = closed && points.length >= 3;
  const { t, total } = chordParameters(points, wrap);
  if (!(total > 0)) throw new Error('A spline needs points that differ.');
  for (let i = 1; i < points.length; i++) if (!(t[i] > t[i - 1])) throw new Error('A spline needs points that differ.');
  return wrap ? periodic(points, t, total) : clamped(points, t, total);
}

function clamped(points: readonly Point[], t: readonly number[], total: number): InterpolatedSpline {
  const count = points.length;
  const degree = Math.min(3, count - 1);
  const parameters = t.map((value) => value / total);
  const knots: number[] = new Array<number>(degree + 1).fill(0);
  for (let j = 1; j <= count - 1 - degree; j++) {
    let sum = 0;
    for (let i = j; i < j + degree; i++) sum += parameters[i];
    knots.push(sum / degree);
  }
  knots.push(...new Array<number>(degree + 1).fill(1));
  const matrix = parameters.map((u) => {
    const row = new Array<number>(count).fill(0);
    const span = findSpan(degree, count, u, knots);
    basisFunctions(span, u, degree, knots).forEach((value, j) => (row[span - degree + j] = value));
    return row;
  });
  const controlPoints = solve(matrix, points.map((p): Vec2 => [p[0], p[1]]));
  return { degree, knots, controlPoints };
}

function periodic(points: readonly Point[], t: readonly number[], total: number): InterpolatedSpline {
  const n = points.length;
  const degree = 3;
  // The parameter of point i, past either end of the first period: one period on or back.
  const parameterOf = (i: number): number => t[((i % n) + n) % n] + Math.floor(i / n) * total;
  const knots: number[] = [];
  for (let j = 0; j < n + 2 * degree + 1; j++) knots.push(parameterOf(j - degree));
  const count = n + degree;
  const matrix = t.map((u) => {
    const row = new Array<number>(n).fill(0);
    const span = findSpan(degree, count, u, knots);
    // Control point j and j + n are the one point.
    basisFunctions(span, u, degree, knots).forEach((value, j) => (row[(span - degree + j) % n] += value));
    return row;
  });
  const cycle = solve(matrix, points.map((p): Vec2 => [p[0], p[1]]));
  const controlPoints = Array.from({ length: count }, (_, j) => cycle[j % n]);
  return { degree, knots, controlPoints };
}

/** The point of a (non-rational) B-spline at parameter `u`, held to the span the knots define. */
export function evaluateSpline(spline: InterpolatedSpline, u: number): Vec2 {
  const { degree, knots, controlPoints } = spline;
  const lo = knots[degree];
  const hi = knots[controlPoints.length];
  const clamped = Math.min(hi, Math.max(lo, u));
  const span = findSpan(degree, controlPoints.length, clamped, knots);
  const basis = basisFunctions(span, clamped, degree, knots);
  let x = 0;
  let y = 0;
  basis.forEach((value, j) => {
    const control = controlPoints[span - degree + j];
    x += value * control[0];
    y += value * control[1];
  });
  return [x, y];
}

/**
 * A spline through the points as a polyline, for a preview: `chords` per span between two fit points (at least 8 over
 * the whole), the closed one back to its start.
 */
export function splineOutline(points: readonly Point[], closed: boolean, chords = 16): Vec2[] {
  if (points.length < 2) return points.map((p): Vec2 => [p[0], p[1]]);
  const spline = interpolateSpline(points, closed);
  const lo = spline.knots[spline.degree];
  const hi = spline.knots[spline.controlPoints.length];
  const spans = closed && points.length >= 3 ? points.length : points.length - 1;
  const steps = Math.max(8, chords * spans);
  const outline: Vec2[] = [];
  for (let i = 0; i <= steps; i++) outline.push(evaluateSpline(spline, lo + ((hi - lo) * i) / steps));
  return outline;
}

/**
 * An ellipse's points, as an elliptical arc is stored: from the centre, the major axis as a vector to its end and the
 * ratio of the minor to the major, between the parameters `start` and `end` (counter-clockwise; equal or a full turn
 * make the whole ellipse), in `chords` chords per turn, at least 4.
 */
export function ellipseOutline(center: Point, major: Point, ratio: number, start: number, end: number, chords = 64): Vec2[] {
  let sweep = end - start;
  while (sweep <= 1e-12) sweep += TAU;
  while (sweep > TAU + 1e-12) sweep -= TAU;
  const steps = Math.max(4, Math.ceil((chords * sweep) / TAU));
  // The minor axis is the major turned a quarter, as its ratio long.
  const minor: Vec2 = [-major[1] * ratio, major[0] * ratio];
  const outline: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const parameter = start + (sweep * i) / steps;
    const c = Math.cos(parameter);
    const s = Math.sin(parameter);
    outline.push([center[0] + major[0] * c + minor[0] * s, center[1] + major[1] * c + minor[1] * s]);
  }
  return outline;
}
