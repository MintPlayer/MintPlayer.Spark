/** A PDF matrix `[a b c d e f]`: x' = a x + c y + e, y' = b x + d y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `first` applied first, then `second` (the order of PDF's `cm`: a new `cm` is applied before the current matrix). */
export function multiply(first: Matrix, second: Matrix): Matrix {
  return [
    first[0] * second[0] + first[1] * second[2],
    first[0] * second[1] + first[1] * second[3],
    first[2] * second[0] + first[3] * second[2],
    first[2] * second[1] + first[3] * second[3],
    first[4] * second[0] + first[5] * second[2] + second[4],
    first[4] * second[1] + first[5] * second[3] + second[5],
  ];
}

/** The curves of an arc, ready to be written as `c` operators. */
export interface ArcCurves {
  /** Where the arc starts. */
  readonly startX: number;
  readonly startY: number;
  /** Where it ends (the end of the last curve). */
  readonly endX: number;
  readonly endY: number;
  /** Six numbers per curve: x1 y1 x2 y2 x3 y3. */
  readonly curves: number[];
}

/**
 * The largest radial error of one cubic that approximates a circular arc of `angle` radians, on a circle of radius 1, with the usual
 * handle length k = 4/3 tan(angle/4). The curve is symmetric, so half of it is sampled. For a quarter circle it is 2.7e-4.
 */
export function arcPieceError(angle: number): number {
  const h = Math.abs(angle) / 2;
  const k = (4 / 3) * Math.tan(Math.abs(angle) / 4);
  const c = Math.cos(h);
  const s = Math.sin(h);
  // control points of the arc from -h to +h
  const x0 = c;
  const y0 = -s;
  const x1 = c + k * s;
  const y1 = -s + k * c;
  const x2 = x1;
  const y2 = -y1;
  const x3 = c;
  const y3 = s;
  let worst = 0;
  for (let i = 1; i <= 16; i++) {
    const t = i / 32;
    const u = 1 - t;
    const x = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    const y = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    worst = Math.max(worst, Math.abs(Math.hypot(x, y) - 1));
  }
  return worst;
}

/**
 * An elliptical arc as cubic B\u00e9ziers (annotation PRD F4: "arcs turned into B\u00e9ziers with a given tolerance").
 * `start` and `sweep` are in radians on the ellipse before it is rotated by `rotation`; a negative sweep runs clockwise.
 * `tolerance` is the largest distance, in drawing units, that a curve may lie from the true arc. The fewest curves that meet it
 * are used, never one over 90 degrees.
 */
export function arcToBeziers(cx: number, cy: number, rx: number, ry: number, rotation: number, start: number, sweep: number, tolerance: number): ArcCurves {
  const cosR = Math.cos(rotation);
  const sinR = Math.sin(rotation);
  const point = (u: number, v: number): [number, number] => [cx + rx * cosR * u - ry * sinR * v, cy + rx * sinR * u + ry * cosR * v];
  const [startX, startY] = point(Math.cos(start), Math.sin(start));
  const curves: number[] = [];
  if (sweep === 0) {
    return { startX, startY, endX: startX, endY: startY, curves };
  }
  const total = Math.abs(sweep);
  const radius = Math.max(Math.abs(rx), Math.abs(ry));
  let pieces = Math.max(1, Math.ceil(total / (Math.PI / 2) - 1e-9));
  while (pieces < 512 && arcPieceError(total / pieces) * radius > tolerance) {
    pieces++;
  }
  const step = sweep / pieces;
  const k = (4 / 3) * Math.tan(step / 4);
  let endX = startX;
  let endY = startY;
  for (let i = 0; i < pieces; i++) {
    const a0 = start + step * i;
    const a1 = a0 + step;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const [x1, y1] = point(c0 - k * s0, s0 + k * c0);
    const [x2, y2] = point(c1 + k * s1, s1 - k * c1);
    const [x3, y3] = point(c1, s1);
    curves.push(x1, y1, x2, y2, x3, y3);
    endX = x3;
    endY = y3;
  }
  return { startX, startY, endX, endY, curves };
}
