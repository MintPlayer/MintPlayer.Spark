import { type Body, NONE, type Vec3 } from './body';
import { type Feature, featuresOf } from './features';
import { type Facing, type LineKind, type LineOptions, viewLines } from './lines';

// A view as shapes (docs/mercator_3d_views_PRD.md D14, S4): the pieces of its lines put together again, as lines, arcs and parts of
// ellipses at true size. A circle in the model is one circle on the sheet, or one ellipse where it is seen at an angle.

interface Shape {
  readonly body: number;
  /** The feature it shows, in the body's own list; NONE for the outline of a round surface, which belongs to the view. */
  readonly feature: number;
  readonly kind: LineKind;
  readonly hidden: boolean;
}

export interface StraightShape extends Shape {
  readonly shape: 'line';
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

export interface RoundShape extends Shape {
  readonly shape: 'arc';
  readonly cx: number;
  readonly cy: number;
  /** From the centre to the end of the long axis. */
  readonly mx: number;
  readonly my: number;
  /** The short axis over the long one: 1 for a circle. */
  readonly ratio: number;
  /** Counter-clockwise from the long axis, in radians, as an ellipse's own parameter; a whole one runs from 0 to 2π. */
  readonly from: number;
  readonly to: number;
}

export type ViewShape = StraightShape | RoundShape;

const TURN = 2 * Math.PI;

export function viewShapes(bodies: readonly Body[], facing: Facing, options: LineOptions = {}): ViewShape[] {
  const out: ViewShape[] = [];
  /** The pieces of each feature that are seen, or that are hidden, as parts of that feature. */
  const parts = new Map<string, { readonly shape: Shape; readonly at: [number, number][] }>();
  for (const { body, edge, kind, hidden, from, to, ax, ay, bx, by } of viewLines(bodies, facing, options)) {
    const { list, ofEdge, along } = featuresOf(bodies[body]);
    const feature = ofEdge[edge];
    if (feature === NONE) {
      out.push({ shape: 'line', body, feature, kind, hidden, ax, ay, bx, by });
      continue;
    }
    const [start, end] = [along[edge * 2], along[edge * 2 + 1]];
    const at = [from, to].map((t) => (list[feature].kind === 'line' ? start + t * (end - start) : angleOnChord(start, end, t)));
    const key = `${body} ${feature} ${hidden ? 1 : 0}`;
    const have = parts.get(key) ?? { shape: { body, feature, kind, hidden }, at: [] };
    have.at.push(at[0] < at[1] ? [at[0], at[1]] : [at[1], at[0]]);
    parts.set(key, have);
  }
  for (const { shape, at } of parts.values()) {
    const feature = featuresOf(bodies[shape.body]).list[shape.feature];
    const seen = projection(bodies[shape.body], facing);
    if (feature.kind === 'line') {
      const [a, b] = [seen.point(feature.a), seen.point(feature.b)];
      for (const [from, to] of joined(at, 1e-6)) {
        out.push({ ...shape, shape: 'line', ax: a[0] + from * (b[0] - a[0]), ay: a[1] + from * (b[1] - a[1]), bx: a[0] + to * (b[0] - a[0]), by: a[1] + to * (b[1] - a[1]) });
      }
    } else out.push(...roundShapes(shape, feature, seen, joined(at, 1e-6, feature.whole)));
  }
  return out;
}

/** The angle of a place on a chord, seen from the circle's centre. */
function angleOnChord(start: number, end: number, t: number): number {
  if (t === 0) return start;
  if (t === 1) return end;
  const half = (end - start) / 2;
  return start + half + Math.atan((2 * t - 1) * Math.tan(half));
}

/** Parts that touch become one; on a circle also over its beginning. */
function joined(parts: [number, number][], gap: number, round = false): [number, number][] {
  parts.sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [from, to] of parts) {
    const last = out[out.length - 1];
    if (last !== undefined && from <= last[1] + gap) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  if (round && out.length > 1 && out[0][0] <= gap && out[out.length - 1][1] >= TURN - gap) {
    const [, to] = out.shift()!;
    out[out.length - 1][1] = TURN + to;
  }
  return out;
}

interface Seen {
  point(p: Vec3): readonly [number, number];
  way(d: Vec3): readonly [number, number];
}

function projection({ place }: Body, { right, up, origin }: Facing): Seen {
  const m = place ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const turned = (d: Vec3): Vec3 => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];
  const on = (d: Vec3): readonly [number, number] => [d[0] * right[0] + d[1] * right[1] + d[2] * right[2], d[0] * up[0] + d[1] * up[1] + d[2] * up[2]];
  return {
    point: (p) => {
      const t = turned(p);
      return on([t[0] + (m[12] - origin[0]), t[1] + (m[13] - origin[1]), t[2] + (m[14] - origin[2])]);
    },
    way: (d) => on(turned(d)),
  };
}

function roundShapes(shape: Shape, { center, radius, u, v }: Extract<Feature, { kind: 'arc' }>, seen: Seen, parts: readonly [number, number][]): ViewShape[] {
  const [cx, cy] = seen.point(center);
  // A place on the circle is centre + p cos(a) + q sin(a); the ellipse's own axes are where that is longest and shortest.
  const [p, q] = [u, v].map((d) => seen.way(d).map((c) => c * radius));
  const shift = Math.atan2(2 * (p[0] * q[0] + p[1] * q[1]), p[0] ** 2 + p[1] ** 2 - q[0] ** 2 - q[1] ** 2) / 2;
  const at = (a: number): [number, number] => [p[0] * Math.cos(a) + q[0] * Math.sin(a), p[1] * Math.cos(a) + q[1] * Math.sin(a)];
  const [mx, my] = at(shift);
  const [nx, ny] = at(shift + Math.PI / 2);
  const long = Math.hypot(mx, my);
  const ratio = Math.hypot(nx, ny) / long;
  if (ratio < 1e-5) {
    // Seen from its side it is a straight line, from the least to the most of a cosine.
    return parts.map(([from, to]) => {
      const ends = [Math.cos(from - shift), Math.cos(to - shift)];
      for (let k = Math.ceil((from - shift) / Math.PI); k * Math.PI <= to - shift; k++) ends.push(k % 2 === 0 ? 1 : -1);
      const [low, high] = [Math.min(...ends), Math.max(...ends)];
      return { ...shape, shape: 'line', ax: cx + low * mx, ay: cy + low * my, bx: cx + high * mx, by: cy + high * my };
    });
  }
  // Seen from behind it runs the other way round.
  const other = mx * ny - my * nx < 0;
  return parts.map(([from, to]) => {
    if (to - from >= TURN - 1e-6) return { ...shape, shape: 'arc', cx, cy, mx, my, ratio, from: 0, to: TURN };
    const [first, last] = other ? [shift - to, shift - from] : [from - shift, to - shift];
    const start = ((first % TURN) + TURN) % TURN;
    return { ...shape, shape: 'arc', cx, cy, mx, my, ratio, from: start, to: start + (last - first) };
  });
}
