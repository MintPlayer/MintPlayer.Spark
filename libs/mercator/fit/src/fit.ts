// Straight lines and arcs through points, by regression (docs/mercator_3d_views_PRD.md D48).

export type Place = readonly [x: number, y: number];

/** A straight line through `c` in the direction `d`, of length 1. */
export interface FittedLine {
  readonly kind: 'line';
  readonly c: Place;
  readonly d: Place;
  /** How far the points are from it, as the root of the mean square. */
  readonly rms: number;
}

export interface FittedArc {
  readonly kind: 'arc';
  readonly c: Place;
  readonly r: number;
  readonly rms: number;
}

export type Fitted = FittedLine | FittedArc;

/** Square to the line (total least squares), so an upright line is as good as a level one. Null when the points have no direction. */
export function lineThrough(points: readonly Place[]): FittedLine | null {
  const n = points.length;
  let [mx, my] = [0, 0];
  for (const [x, y] of points) {
    mx += x / n;
    my += y / n;
  }
  let [xx, xy, yy] = [0, 0, 0];
  for (const [x, y] of points) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  if (!(xx + yy > 0)) return null;
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const small = (xx + yy) / 2 - Math.hypot((xx - yy) / 2, xy);
  return { kind: 'line', c: [mx, my], d: [Math.cos(angle), Math.sin(angle)], rms: Math.sqrt(Math.max(0, small) / n) };
}

/** The circle with the least squared distances: Gauss-Newton from one that is near. Null when it doesn't come to rest on a circle. */
export function circleThrough(points: readonly Place[], start: { readonly c: Place; readonly r: number }): FittedArc | null {
  let [x, y] = start.c;
  let { r } = start;
  for (let step = 0; step < 12; step++) {
    const m = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    for (const [px, py] of points) {
      const far = Math.hypot(px - x, py - y) || 1e-9;
      const row = [(px - x) / far, (py - y) / far, 1, far - r];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i][j] += row[i] * row[j];
    }
    for (let i = 0; i < 3; i++) {
      if (Math.abs(m[i][i]) < 1e-12) return null;
      for (let j = 0; j < 3; j++) {
        if (j === i) continue;
        const times = m[j][i] / m[i][i];
        for (let k = i; k < 4; k++) m[j][k] -= times * m[i][k];
      }
    }
    const by = [0, 1, 2].map((i) => m[i][3] / m[i][i]);
    x += by[0];
    y += by[1];
    r += by[2];
    if (Math.hypot(...by) < 1e-7) break;
  }
  if (!(r > 0) || !Number.isFinite(x + y + r)) return null;
  return { kind: 'arc', c: [x, y], r, rms: Math.sqrt(points.reduce((sum, p) => sum + (Math.hypot(p[0] - x, p[1] - y) - r) ** 2, 0) / points.length) };
}

/** The circle through three points; null when they lie on a line. */
export function circleOf(a: Place, b: Place, c: Place): { readonly c: Place; readonly r: number } | null {
  const [bx, by, cx, cy] = [b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]];
  const twice = 2 * (bx * cy - by * cx);
  if (Math.abs(twice) < 1e-9 * (bx * bx + by * by + cx * cx + cy * cy)) return null;
  const [bb, cc] = [bx * bx + by * by, cx * cx + cy * cy];
  const [x, y] = [(cy * bb - by * cc) / twice, (bx * cc - cx * bb) / twice];
  return { c: [a[0] + x, a[1] + y], r: Math.hypot(x, y) };
}

/** How far a point is beside it, with a side: positive to the left of a line, and outside a circle. */
export const beside = (shape: Fitted, [x, y]: Place): number =>
  shape.kind === 'line' ? (y - shape.c[1]) * shape.d[0] - (x - shape.c[0]) * shape.d[1] : Math.hypot(x - shape.c[0], y - shape.c[1]) - shape.r;

/** How far along it a point is, from the line's own middle or from where a circle begins, to the right of its centre. */
export const along = (shape: Fitted, [x, y]: Place): number =>
  shape.kind === 'line' ? (x - shape.c[0]) * shape.d[0] + (y - shape.c[1]) * shape.d[1] : Math.atan2(y - shape.c[1], x - shape.c[0]) * shape.r;

/** The place that far along it. */
export function placeAt(shape: Fitted, far: number): Place {
  if (shape.kind === 'line') return [shape.c[0] + shape.d[0] * far, shape.c[1] + shape.d[1] * far];
  return [shape.c[0] + shape.r * Math.cos(far / shape.r), shape.c[1] + shape.r * Math.sin(far / shape.r)];
}
