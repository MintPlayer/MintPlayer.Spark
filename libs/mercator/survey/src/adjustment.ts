// The least-squares core of the adjustments (docs/mercator_surveying_PRD.md D21): a Helmert transformation in the plane, with the scale
// free, fixed or 1, and an affine one. Pairs of points go in; the matrix, the parameters a surveyor reads and a residual per point come
// out. Nothing is removed by itself: the caller marks a pair as not taking part and computes again.

export type PlanePoint = readonly [x: number, y: number];

/** The same six numbers as the CAD's `Similarity`: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type PlaneMatrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export interface PointPair {
  /** The point's number, free text. */
  readonly number: string;
  readonly from: PlanePoint;
  readonly to: PlanePoint;
  /** False: the pair is left out of the computation, but its residual is still shown. */
  readonly used: boolean;
}

export type AdjustmentModel =
  /** Four parameters; a fixed scale (1 for none) leaves three. */
  | { readonly kind: 'helmert'; readonly scale: 'free' | number }
  | { readonly kind: 'affine' };

export interface AdjustmentOptions {
  /** Metres: a residual longer than this is marked as outside. */
  readonly tolerance?: number;
}

export interface HelmertParameters {
  readonly kind: 'helmert';
  readonly translation: PlanePoint;
  /** Radians, counter-clockwise from the first axis to the second. */
  readonly rotation: number;
  readonly scale: number;
}

export interface AffineParameters {
  readonly kind: 'affine';
  readonly translation: PlanePoint;
  /** Radians: where the source's first axis points to. */
  readonly rotation: number;
  readonly scaleX: number;
  readonly scaleY: number;
  /** Radians: how far the image of the second axis is from a right angle to the first. */
  readonly skew: number;
  /** The determinant is negative: the plane is turned over. */
  readonly mirrored: boolean;
}

/** What the fit leaves at a point: the transformed `from` minus `to`. */
export interface PointResidual {
  readonly number: string;
  readonly used: boolean;
  readonly dx: number;
  readonly dy: number;
  readonly length: number;
  readonly outside: boolean;
}

export interface Adjustment {
  readonly ok: true;
  readonly model: AdjustmentModel;
  readonly matrix: PlaneMatrix;
  readonly parameters: HelmertParameters | AffineParameters;
  readonly residuals: readonly PointResidual[];
  /** Pairs that took part. */
  readonly used: number;
  readonly unknowns: number;
  /** 2·used − unknowns. */
  readonly redundancy: number;
  /** The standard deviation of unit weight, in the unit of the coordinates; null without redundancy. */
  readonly sigma0: number | null;
  readonly tolerance: number | null;
  /**
   * The used point to leave out first: the one with the largest residual. Null when no point is outside a tolerance, for a largest
   * one there always is and it says nothing by itself, or when none can be left out.
   */
  readonly suggestion: string | null;
}

export type RefusalReason = 'too-few-points' | 'coincident-points' | 'collinear-points' | 'not-finite' | 'invalid-scale';

export interface AdjustmentRefusal {
  readonly ok: false;
  readonly reason: RefusalReason;
  /** Pairs the model needs at least, and the pairs that took part. */
  readonly needed: number;
  readonly given: number;
}

const unknownsOf = (model: AdjustmentModel): number => (model.kind === 'affine' ? 6 : model.scale === 'free' ? 4 : 3);
const neededOf = (model: AdjustmentModel): number => (model.kind === 'affine' ? 3 : 2);

const finite = (p: PlanePoint): boolean => Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Below this the points lie on one spot, in metres. */
const COINCIDENT = 1e-9;
/**
 * Below this the points lie on one line: the square of how wide they lie for how long, so a thousandth. Measured points are
 * never exactly on a line, and an affine would blow up their few millimetres into a scale across it.
 */
const COLLINEAR = 1e-6;

const refusal = (reason: RefusalReason, model: AdjustmentModel, given: number): AdjustmentRefusal => ({ ok: false, reason, needed: neededOf(model), given });

/** What is wrong with how centred points lie: on one spot, or on one line; null when they spread. */
function degenerate(points: readonly PlanePoint[]): 'coincident-points' | 'collinear-points' | null {
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const [x, y] of points) {
    xx += x * x;
    xy += x * y;
    yy += y * y;
  }
  const spread = xx + yy;
  if (Math.sqrt(spread / points.length) < COINCIDENT) return 'coincident-points';
  return (xx * yy - xy * xy) / (spread * spread) < COLLINEAR ? 'collinear-points' : null;
}

/** The linear part [a, b, c, d] that takes the centred `from` points to the centred `to` points, which spread enough for the model. */
function solve(model: AdjustmentModel, u: readonly PlanePoint[], w: readonly PlanePoint[]): readonly [number, number, number, number] {
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  let dot = 0;
  let cross = 0;
  let uxwx = 0;
  let uxwy = 0;
  let uywx = 0;
  let uywy = 0;
  for (let i = 0; i < u.length; i++) {
    const [ux, uy] = u[i];
    const [wx, wy] = w[i];
    sxx += ux * ux;
    sxy += ux * uy;
    syy += uy * uy;
    dot += ux * wx + uy * wy;
    cross += ux * wy - uy * wx;
    uxwx += ux * wx;
    uxwy += ux * wy;
    uywx += uy * wx;
    uywy += uy * wy;
  }
  const spread = sxx + syy;
  if (model.kind === 'helmert') {
    if (model.scale === 'free') return [dot / spread, cross / spread, -cross / spread, dot / spread];
    // With the scale given only the angle is left, and it has a closed form.
    const angle = Math.atan2(cross, dot);
    const a = model.scale * Math.cos(angle);
    const b = model.scale * Math.sin(angle);
    return [a, b, -b, a];
  }
  const det = sxx * syy - sxy * sxy;
  // Centred, the two columns of the normal equations are independent 2×2 systems with the same matrix.
  return [(syy * uxwx - sxy * uywx) / det, (syy * uxwy - sxy * uywy) / det, (sxx * uywx - sxy * uxwx) / det, (sxx * uywy - sxy * uxwy) / det];
}

const centroid = (points: readonly PlanePoint[]): PlanePoint => [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length];

/** An angle brought into (−π, π]. */
const wrapped = (angle: number): number => {
  const turn = Math.PI * 2;
  const a = angle - turn * Math.round(angle / turn);
  return a <= -Math.PI ? a + turn : a;
};

function parametersOf(model: AdjustmentModel, [a, b, c, d, e, f]: PlaneMatrix): HelmertParameters | AffineParameters {
  if (model.kind === 'helmert') return { kind: 'helmert', translation: [e, f], rotation: Math.atan2(b, a), scale: Math.hypot(a, b) };
  const rotation = Math.atan2(b, a);
  const mirrored = a * d - b * c < 0;
  // A right angle between the images of the axes is no skew; a turned-over plane has it the other way round.
  const skew = wrapped(Math.atan2(d, c) - rotation - (mirrored ? -Math.PI / 2 : Math.PI / 2));
  return { kind: 'affine', translation: [e, f], rotation, scaleX: Math.hypot(a, b), scaleY: Math.hypot(c, d), skew, mirrored };
}

/**
 * Fits `model` through the pairs that take part, by least squares and with equal weights. Reduced to the centroids first, so that
 * coordinates of hundreds of thousands of metres lose no digits. Refuses, with the reason, when there are too few pairs or they
 * don't fix the model; no numbers are made up then.
 */
export function adjust(pairs: readonly PointPair[], model: AdjustmentModel, options: AdjustmentOptions = {}): Adjustment | AdjustmentRefusal {
  const taking = pairs.filter((pair) => pair.used);
  if (model.kind === 'helmert' && model.scale !== 'free' && !(Number.isFinite(model.scale) && model.scale > 0)) return refusal('invalid-scale', model, taking.length);
  if (taking.some((pair) => !finite(pair.from) || !finite(pair.to))) return refusal('not-finite', model, taking.length);
  if (taking.length < neededOf(model)) return refusal('too-few-points', model, taking.length);

  const fromCentre = centroid(taking.map((pair) => pair.from));
  const toCentre = centroid(taking.map((pair) => pair.to));
  const centred = (p: PlanePoint, centre: PlanePoint): PlanePoint => [p[0] - centre[0], p[1] - centre[1]];
  const from = taking.map((pair) => centred(pair.from, fromCentre));
  const to = taking.map((pair) => centred(pair.to, toCentre));
  // Targets on one spot or line are as bad: the drawing would collapse onto it.
  const faults = [degenerate(from), degenerate(to)];
  if (faults.includes('coincident-points')) return refusal('coincident-points', model, taking.length);
  if (model.kind === 'affine' && faults.includes('collinear-points')) return refusal('collinear-points', model, taking.length);
  const [a, b, c, d] = solve(model, from, to);
  const matrix: PlaneMatrix = [a, b, c, d, toCentre[0] - (a * fromCentre[0] + c * fromCentre[1]), toCentre[1] - (b * fromCentre[0] + d * fromCentre[1])];

  const tolerance = options.tolerance ?? null;
  const residuals: PointResidual[] = pairs.map(({ number, from, to, used }) => {
    const [ux, uy] = centred(from, fromCentre);
    // Through the centroids, not the matrix's translation, which has lost digits at Lambert coordinates.
    const dx = a * ux + c * uy + toCentre[0] - to[0];
    const dy = b * ux + d * uy + toCentre[1] - to[1];
    const length = Math.hypot(dx, dy);
    return { number, used, dx, dy, length, outside: tolerance !== null && length > tolerance };
  });

  const unknowns = unknownsOf(model);
  const redundancy = 2 * taking.length - unknowns;
  const squares = residuals.reduce((sum, r) => sum + (r.used ? r.dx * r.dx + r.dy * r.dy : 0), 0);
  const sigma0 = redundancy > 0 ? Math.sqrt(squares / redundancy) : null;

  let suggestion: string | null = null;
  if (taking.length - 1 >= neededOf(model) && residuals.some((r) => r.used && r.outside)) {
    suggestion = residuals.filter((r) => r.used).reduce((best, r) => (r.length > best.length ? r : best)).number;
  }

  return { ok: true, model, matrix, parameters: parametersOf(model, matrix), residuals, used: taking.length, unknowns, redundancy, sigma0, tolerance, suggestion };
}
