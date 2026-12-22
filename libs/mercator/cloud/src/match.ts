import { cholesky, choleskyInverse, choleskySolve } from '@mintplayer/mercator-formats';

/**
 * Two scans matched where they overlap (docs/mercator_field_scans_PRD.md D25, S16), as the files document's proof did it (§5, "The proof"): the
 * one cut into cells of 25 cm, and the cells whose points lie on a plane kept; the other's points measured against the plane of their cell; then
 * the shift and the turn about the other's station that make them lie on each other best, in twelve steps of least squares that trust a point
 * the less the farther it lies off. What comes out is what the other scan's station would have to move by, with how certain that is.
 */

export type Vec3 = readonly [number, number, number];

/** The flat pieces of a scan, each the plane of a cell. Places are relative to `origin`, which keeps the numbers small. */
export interface ScanPlanes {
  readonly origin: Vec3;
  readonly size: number;
  /** A cell's code to its plane's index. */
  readonly index: ReadonlyMap<number, number>;
  /** Each plane's mean point, three numbers a plane. */
  readonly mean: Float64Array;
  /** Each plane's unit normal, three numbers a plane. */
  readonly normal: Float64Array;
  readonly count: number;
}

/** How the other scan has to move to lie on this one, and how well that is known. */
export interface ScanOverlap {
  /** East, north and up, in metres. */
  readonly shift: Vec3;
  /** About the other scan's station, in radians, counter-clockwise. */
  readonly turn: number;
  /** The covariance of east, north, up and the turn, 4 × 4 row by row: each plane counted as one observation, since a plane's points aren't independent. */
  readonly covariance: readonly number[];
  /** Points that lie on a plane of this one at the end, and the planes they lie on. */
  readonly hits: number;
  readonly planes: number;
  /** How far half the points lie from this one's planes, in metres: as placed, and after the move. */
  readonly before: number;
  readonly after: number;
  /**
   * How well the overlap fixes the plan and the turn: the least spread of the planes' directions in plan, 0 for a floor alone, up to 0.5 for walls
   * every way. And the height: the share of level planes, 0 to 1. A pair that doesn't fix one of them says nothing about it.
   */
  readonly fixesPlan: number;
  readonly fixesHeight: number;
}

const CELL = 0.25;
/** A cell is a plane when its points lie within this of it (their least spread) and spread at least this wide (their middle one). */
const THIN = 0.008;
const WIDE = 0.03;
const FEWEST = 12;
/** A point is matched within this of a plane: wide at first, narrow once the scans lie on each other. */
const REACH = 0.12;
const CLOSE = 0.04;
const WIDE_STEPS = 4;
const STEPS = 12;
/** The residual at which a point counts half (Cauchy's weight). */
const SOFT = 0.01;
/** Fewer points than this on the planes say nothing. */
const FEWEST_HITS = 2000;

/** The cell of a place relative to the origin, as one number; -1 beyond about a kilometre. */
function codeOf(x: number, y: number, z: number, size: number): number {
  const kx = Math.floor(x / size);
  const ky = Math.floor(y / size);
  const kz = Math.floor(z / size);
  if (Math.abs(kx) >= 4096 || Math.abs(ky) >= 4096 || Math.abs(kz) >= 2048) return -1;
  return (kx + 4096) * 67_108_864 + (ky + 4096) * 8192 + kz + 2048;
}

/** The planes of a scan: `points` are its places, three numbers a point, in metres. */
export function planesOf(points: ArrayLike<number>, origin: Vec3, size = CELL): ScanPlanes {
  // Per cell: n, Σx, Σy, Σz, Σxx, Σxy, Σxz, Σyy, Σyz, Σzz, of places within the cell, which keeps the sums small.
  const slots = new Map<number, number>();
  let sums = new Float64Array(10 * 4096);
  let used = 0;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const x = points[i] - origin[0];
    const y = points[i + 1] - origin[1];
    const z = points[i + 2] - origin[2];
    const code = codeOf(x, y, z, size);
    if (code < 0) continue;
    let slot = slots.get(code);
    if (slot === undefined) {
      slot = used++;
      slots.set(code, slot);
      if (used * 10 > sums.length) {
        const more = new Float64Array(sums.length * 2);
        more.set(sums);
        sums = more;
      }
    }
    const lx = x - Math.floor(x / size) * size;
    const ly = y - Math.floor(y / size) * size;
    const lz = z - Math.floor(z / size) * size;
    const o = slot * 10;
    sums[o]++;
    sums[o + 1] += lx;
    sums[o + 2] += ly;
    sums[o + 3] += lz;
    sums[o + 4] += lx * lx;
    sums[o + 5] += lx * ly;
    sums[o + 6] += lx * lz;
    sums[o + 7] += ly * ly;
    sums[o + 8] += ly * lz;
    sums[o + 9] += lz * lz;
  }
  const index = new Map<number, number>();
  const mean: number[] = [];
  const normal: number[] = [];
  for (const [code, slot] of slots) {
    const o = slot * 10;
    const n = sums[o];
    if (n < FEWEST) continue;
    const [mx, my, mz] = [sums[o + 1] / n, sums[o + 2] / n, sums[o + 3] / n];
    const spread = eigen3(
      sums[o + 4] / n - mx * mx,
      sums[o + 5] / n - mx * my,
      sums[o + 6] / n - mx * mz,
      sums[o + 7] / n - my * my,
      sums[o + 8] / n - my * mz,
      sums[o + 9] / n - mz * mz,
    );
    if (!(spread.values[0] < THIN * THIN && spread.values[1] > WIDE * WIDE)) continue;
    const kz = (code % 8192) - 2048;
    const ky = Math.floor(code / 8192) % 8192 - 4096;
    const kx = Math.floor(code / 67_108_864) - 4096;
    index.set(code, mean.length / 3);
    mean.push(kx * size + mx, ky * size + my, kz * size + mz);
    normal.push(...spread.least);
  }
  return { origin, size, index, mean: Float64Array.from(mean), normal: Float64Array.from(normal), count: mean.length / 3 };
}

/**
 * Matches another scan's points to these planes: how it has to move, about `pivot` (its station), to lie on them. Null when too few of its points
 * lie on them. At most `most` of its points are used, evenly through them.
 */
export function matchScans(planes: ScanPlanes, points: ArrayLike<number>, pivot: Vec3, most = 150_000): ScanOverlap | null {
  const [ox, oy, oz] = planes.origin;
  const total = Math.floor(points.length / 3);
  const stride = Math.max(1, Math.floor(total / most));
  const count = Math.ceil(total / stride);
  const q = new Float64Array(count * 3);
  for (let i = 0, k = 0; i < total; i += stride, k++) {
    q[k * 3] = points[i * 3] - ox;
    q[k * 3 + 1] = points[i * 3 + 1] - oy;
    q[k * 3 + 2] = points[i * 3 + 2] - oz;
  }
  const px = pivot[0] - ox;
  const py = pivot[1] - oy;
  let shift = [0, 0, 0];
  let turn = 0;
  let before = Number.NaN;
  let last: Step | null = null;
  for (let step = 0; step < STEPS; step++) {
    const reach = step === 0 ? REACH : step < WIDE_STEPS ? REACH : CLOSE;
    const found = measure(planes, q, count, px, py, shift, turn, reach);
    if (step === 0) {
      if (found.hits < FEWEST_HITS) return null;
      before = median(found.distances);
    }
    if (found.hits < FEWEST_HITS) return null;
    last = found;
    const l = cholesky(4, ridged(found.matrix));
    if (l === null) return null;
    const delta = choleskySolve(4, l, found.vector.map((v) => -v));
    shift = [shift[0] + delta[0], shift[1] + delta[1], shift[2] + delta[2]];
    turn += delta[3];
  }
  // Where the scans lie now: what is left, and how certain the move is, from the planes as observations.
  const end = measure(planes, q, count, px, py, shift, turn, CLOSE);
  if (end.hits < FEWEST_HITS || last === null) return null;
  const covariance = planeCovariance(end);
  return {
    shift: [shift[0], shift[1], shift[2]],
    turn,
    covariance,
    hits: end.hits,
    planes: end.planes.size,
    before,
    after: median(end.distances),
    fixesPlan: end.fixesPlan,
    fixesHeight: end.fixesHeight,
  };
}

interface PlaneSum {
  weight: number;
  residual: number;
  mx: number;
  my: number;
  nx: number;
  ny: number;
  nz: number;
}

interface Step {
  hits: number;
  distances: Float64Array;
  matrix: Float64Array;
  vector: Float64Array;
  planes: Map<number, PlaneSum>;
  fixesPlan: number;
  fixesHeight: number;
}

/** The other scan's points, moved, against the planes: the normal equations of the next step, and what each plane says. */
function measure(planes: ScanPlanes, q: Float64Array, count: number, px: number, py: number, shift: readonly number[], turn: number, reach: number): Step {
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const matrix = new Float64Array(16);
  const vector = new Float64Array(4);
  const distances: number[] = [];
  const perPlane = new Map<number, PlaneSum>();
  let weights = 0;
  let pxx = 0;
  let pxy = 0;
  let pyy = 0;
  let level = 0;
  for (let k = 0; k < count; k++) {
    const rx = q[k * 3] - px;
    const ry = q[k * 3 + 1] - py;
    // Turned about the pivot, then shifted; m is the moved point relative to the pivot.
    const mx = c * rx - s * ry + shift[0];
    const my = s * rx + c * ry + shift[1];
    const x = mx + px;
    const y = my + py;
    const z = q[k * 3 + 2] + shift[2];
    const plane = planes.index.get(codeOf(x, y, z, planes.size));
    if (plane === undefined) continue;
    const nx = planes.normal[plane * 3];
    const ny = planes.normal[plane * 3 + 1];
    const nz = planes.normal[plane * 3 + 2];
    const d = (x - planes.mean[plane * 3]) * nx + (y - planes.mean[plane * 3 + 1]) * ny + (z - planes.mean[plane * 3 + 2]) * nz;
    if (!(Math.abs(d) < reach)) continue;
    distances.push(Math.abs(d));
    const w = 1 / (1 + (d / SOFT) ** 2);
    const j = [nx, ny, nz, -my * nx + mx * ny];
    for (let a = 0; a < 4; a++) {
      vector[a] += w * j[a] * d;
      for (let b = 0; b < 4; b++) matrix[a * 4 + b] += w * j[a] * j[b];
    }
    weights += w;
    pxx += w * nx * nx;
    pxy += w * nx * ny;
    pyy += w * ny * ny;
    level += w * nz * nz;
    const sum = perPlane.get(plane) ?? { weight: 0, residual: 0, mx: 0, my: 0, nx, ny, nz };
    sum.weight += w;
    sum.residual += w * d;
    sum.mx += w * mx;
    sum.my += w * my;
    perPlane.set(plane, sum);
  }
  // The least eigenvalue of the planes' spread of directions in plan.
  const [a, b, d] = weights > 0 ? [pxx / weights, pxy / weights, pyy / weights] : [0, 0, 0];
  const fixesPlan = (a + d) / 2 - Math.sqrt(((a - d) / 2) ** 2 + b * b);
  return { hits: distances.length, distances: Float64Array.from(distances), matrix, vector, planes: perPlane, fixesPlan, fixesHeight: weights > 0 ? level / weights : 0 };
}

/** The covariance of the move with each plane one observation: its mean residual, at its mean point; the variance from how those scatter. */
function planeCovariance(step: Step): number[] {
  const matrix = new Float64Array(16);
  let squares = 0;
  for (const sum of step.planes.values()) {
    const mx = sum.mx / sum.weight;
    const my = sum.my / sum.weight;
    const residual = sum.residual / sum.weight;
    const j = [sum.nx, sum.ny, sum.nz, -my * sum.nx + mx * sum.ny];
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) matrix[a * 4 + b] += j[a] * j[b];
    squares += residual * residual;
  }
  const redundancy = step.planes.size - 4;
  const l = cholesky(4, ridged(matrix));
  if (l === null || redundancy <= 0) return Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? Number.POSITIVE_INFINITY : 0));
  const inverse = choleskyInverse(4, l);
  return Array.from(inverse, (value) => (value * squares) / redundancy);
}

/** A matrix with a trace of a hair added to its diagonal, so that an unknown nothing fixes stays 0 rather than failing the solve. */
function ridged(matrix: Float64Array): Float64Array {
  const out = Float64Array.from(matrix);
  for (let i = 0; i < 4; i++) out[i * 5] += 1e-9;
  return out;
}

function median(values: Float64Array): number {
  if (values.length === 0) return Number.NaN;
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The eigenvalues of a symmetric 3 × 3 matrix, least first, and the unit eigenvector of the least (Jacobi's rotations): the normal of a cell's
 * points is the direction they spread least in.
 */
export function eigen3(a00: number, a01: number, a02: number, a11: number, a12: number, a22: number): { readonly values: Vec3; readonly least: Vec3 } {
  const a = [
    [a00, a01, a02],
    [a01, a11, a12],
    [a02, a12, a22],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-30) break;
    for (const [p, r] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ]) {
      if (Math.abs(a[p][r]) < 1e-300) continue;
      const theta = (a[r][r] - a[p][p]) / (2 * a[p][r]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const kp = a[k][p];
        const kr = a[k][r];
        a[k][p] = c * kp - s * kr;
        a[k][r] = s * kp + c * kr;
      }
      for (let k = 0; k < 3; k++) {
        const pk = a[p][k];
        const rk = a[r][k];
        a[p][k] = c * pk - s * rk;
        a[r][k] = s * pk + c * rk;
      }
      for (let k = 0; k < 3; k++) {
        const kp = v[k][p];
        const kr = v[k][r];
        v[k][p] = c * kp - s * kr;
        v[k][r] = s * kp + c * kr;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  const [least] = order;
  const length = Math.hypot(v[0][least], v[1][least], v[2][least]);
  return {
    values: [a[order[0]][order[0]], a[order[1]][order[1]], a[order[2]][order[2]]],
    least: [v[0][least] / length, v[1][least] / length, v[2][least] / length],
  };
}
