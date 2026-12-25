import { lineThrough, type FittedLine, type Place } from './fit';

// What the points round a point say about it: which way its surface goes, how far apart they are, and where that surface is halfway the strip.

export interface Points {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  /** How deep in the strip each point lies. A wall that crosses the strip at an angle is a band without it. */
  readonly depth?: ArrayLike<number>;
}

export interface Surface {
  /** Where the surface of each point is halfway the strip. */
  readonly places: readonly Place[];
  /** Square to the surface, of length 1; null where the points show no direction. */
  readonly normals: readonly (Place | null)[];
  /** How far apart the points on this surface are. */
  readonly spacing: Float64Array;
  /** How far the points lie beside a smooth surface: the scanner's noise and the plaster's. */
  readonly rough: number;
}

/** Looked for in this order: the smallest circle with enough points says it. In metres. */
const REACH = [0.03, 0.06, 0.12, 0.24] as const;
const ENOUGH = 7;

export function surfaceOf({ x, y, depth }: Points): Surface {
  const count = x.length;
  const middle = depth === undefined ? 0 : (least(depth) + most(depth)) / 2;
  const grids = REACH.map((reach) => new Grid(x, y, reach));
  const normals: (Place | null)[] = [];
  const places: Place[] = [];
  const spacing = new Float64Array(count);
  const rough: number[] = [];
  for (let i = 0; i < count; i++) {
    const here: Place = [x[i], y[i]];
    let [tilt, flat]: [Place | null, FittedLine | null] = [null, null];
    // The smallest circle that shows a direction: a larger one goes round corners, and in a smaller one a rough surface is as wide as it is long.
    for (const [k, reach] of REACH.entries()) {
      const near = grids[k].near(here, reach);
      if (spacing[i] === 0 || spacing[i] > reach) spacing[i] = (2 * reach) / Math.max(1, near.length);
      if (near.length < ENOUGH) continue;
      spacing[i] = Math.min(spacing[i], (2 * reach) / near.length);
      tilt = tiltOf(near, x, y, depth, middle);
      flat = lineThrough(tilt === null ? near.map((j) => [x[j], y[j]]) : near.map((j) => moved(x[j], y[j], depth![j] - middle, tilt!)));
      if (flat !== null && flat.rms < 0.22 * reach && flat.rms < 0.02) break;
      flat = null;
    }
        normals.push(flat === null ? null : [-flat.d[1], flat.d[0]]);
    places.push(flat !== null && tilt !== null ? moved(x[i], y[i], depth![i] - middle, tilt) : here);
    if (flat !== null) rough.push(flat.rms);
  }
  rough.sort((a, b) => a - b);
  return { places, normals, spacing, rough: rough[Math.floor(rough.length * 0.4)] ?? 0 };
}

/** How far a surface moves aside for each unit of depth; null when it stands square in the strip, or can't be told. */
function tiltOf(near: readonly number[], x: ArrayLike<number>, y: ArrayLike<number>, depth: ArrayLike<number> | undefined, middle: number): Place | null {
  if (depth === undefined) return null;
  const n = near.length;
  const mean = [0, 0, 0];
  for (const i of near) [x[i], y[i], depth[i] - middle].forEach((value, axis) => (mean[axis] += value / n));
  const m = [0, 0, 0, 0, 0, 0];
  for (const i of near) {
    const [a, b, c] = [x[i] - mean[0], y[i] - mean[1], depth[i] - middle - mean[2]];
    [a * a, a * b, a * c, b * b, b * c, c * c].forEach((value, at) => (m[at] += value / n));
  }
  const [nx, ny, nz] = thinnest(m);
  const flat = nx * nx + ny * ny;
  // Below 3 degrees it is noise; beyond 60 the surface faces the viewer and has no line in the strip.
  if (flat < 0.25 || nz * nz < 0.003 * flat) return null;
  return [(-nx * nz) / flat, (-ny * nz) / flat];
}

const moved = (x: number, y: number, deeper: number, tilt: Place): Place => [x - tilt[0] * deeper, y - tilt[1] * deeper];

/** The direction in which a cloud of points is thinnest, from its six covariances: the smallest eigenvector, by the inverse. */
function thinnest([xx, xy, xz, yy, yz, zz]: readonly number[]): readonly [number, number, number] {
  const lift = 1e-9 + 1e-6 * (xx + yy + zz);
  const [a, d, f] = [xx + lift, yy + lift, zz + lift];
  // The matrix's own inverse, but for its size, which doesn't matter: its largest direction is the smallest here.
  const inverse = [d * f - yz * yz, xz * yz - xy * f, xy * yz - xz * d, a * f - xz * xz, xy * xz - a * yz, a * d - xy * xy];
  let v: readonly [number, number, number] = [0.5773, 0.5774, 0.5773];
  for (let step = 0; step < 8; step++) {
    const w = [inverse[0] * v[0] + inverse[1] * v[1] + inverse[2] * v[2], inverse[1] * v[0] + inverse[3] * v[1] + inverse[4] * v[2], inverse[2] * v[0] + inverse[4] * v[1] + inverse[5] * v[2]];
    const long = Math.hypot(...w);
    if (!(long > 0)) return v;
    v = [w[0] / long, w[1] / long, w[2] / long];
  }
  return v;
}

class Grid {
  private readonly cells = new Map<number, number[]>();

  constructor(
    private readonly x: ArrayLike<number>,
    private readonly y: ArrayLike<number>,
    private readonly cell: number,
  ) {
    for (let i = 0; i < x.length; i++) {
      const key = this.key(x[i], y[i], 0, 0);
      const found = this.cells.get(key);
      if (found === undefined) this.cells.set(key, [i]);
      else found.push(i);
    }
  }

  near([x, y]: Place, reach: number): number[] {
    const found: number[] = [];
    for (let a = -1; a < 2; a++)
      for (let b = -1; b < 2; b++) for (const i of this.cells.get(this.key(x, y, a, b)) ?? []) if (Math.hypot(this.x[i] - x, this.y[i] - y) < reach) found.push(i);
    return found;
  }

  private key(x: number, y: number, a: number, b: number): number {
    return (Math.floor(x / this.cell) + a) * 67_108_859 + Math.floor(y / this.cell) + b;
  }
}

function least(values: ArrayLike<number>): number {
  let found = Infinity;
  for (let i = 0; i < values.length; i++) found = Math.min(found, values[i]);
  return found;
}

function most(values: ArrayLike<number>): number {
  let found = -Infinity;
  for (let i = 0; i < values.length; i++) found = Math.max(found, values[i]);
  return found;
}
