import { type Body, NONE, type Topology, type Vec3, topologyOf } from './body';

// The edges of a body as a draughtsman names them (docs/mercator_3d_views_PRD.md D14, S4): a straight edge that a mesh cut into
// pieces is one line, and a chain of short chords round one centre is one arc or circle. It belongs to the body, not to a view.

export type Feature =
  | { readonly kind: 'line'; readonly a: Vec3; readonly b: Vec3 }
  | {
      readonly kind: 'arc';
      readonly center: Vec3;
      readonly radius: number;
      /** Two directions of length 1 in its plane: it runs from u towards v. */
      readonly u: Vec3;
      readonly v: Vec3;
      /** In radians from u; `whole` for a circle, which runs from 0 to 2π. */
      readonly to: number;
      readonly whole: boolean;
    };

export interface Features {
  readonly list: readonly Feature[];
  /** The feature of each edge of the topology, or NONE. */
  readonly ofEdge: Int32Array;
  /** Where each edge's two ends lie on its feature: from 0 to 1 on a line, in radians on an arc. */
  readonly along: Float64Array;
}

/** From this angle between its faces an edge is sharp, in degrees. */
export const SHARP = 30;
/** The most that one chord of an arc turns, in degrees: a shape of twelve sides is taken for a circle, one of eight isn't. */
const CHORD = 31;
/** The fewest chords that are taken for an arc: through three points there is always a circle, through five there isn't. */
const CHORDS = 4;

const known = new WeakMap<object, { readonly indices: Uint32Array; readonly features: Features }>();

export function featuresOf(body: Pick<Body, 'positions' | 'indices'>): Features {
  const have = known.get(body.positions);
  if (have?.indices === body.indices) return have.features;
  const features = new Finder(body, topologyOf(body)).find();
  known.set(body.positions, { indices: body.indices, features });
  return features;
}

interface Circle {
  readonly center: Vec3;
  readonly radius: number;
  readonly normal: Vec3;
}

interface Chain {
  readonly chords: number[];
  readonly corners: number[];
}

class Finder {
  private readonly list: Feature[] = [];
  private readonly ofEdge: Int32Array;
  private readonly along: Float64Array;
  /** The sharp edges at each corner: where they start in `at`. */
  private readonly starts: Int32Array;
  private readonly at: Int32Array;
  private readonly near: number;

  constructor(
    private readonly body: Pick<Body, 'positions' | 'indices'>,
    private readonly topology: Topology,
  ) {
    const { edges, ends } = topology;
    this.ofEdge = new Int32Array(edges).fill(NONE);
    this.along = new Float64Array(edges * 2);
    const { positions } = body;
    let [low, high] = [Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
      low = Math.min(low, positions[i]);
      high = Math.max(high, positions[i]);
    }
    // Some ten steps of the 32-bit numbers that a mesh is stored in, and of the largest of them, not of the body's size.
    this.near = Math.max(Math.abs(low), Math.abs(high)) * 1e-5;
    const sharp = this.sharpEdges();
    const starts = new Int32Array(positions.length / 3 + 1);
    for (const e of sharp) for (let k = 0; k < 2; k++) starts[ends[e * 2 + k] + 1]++;
    for (let i = 1; i < starts.length; i++) starts[i] += starts[i - 1];
    this.starts = starts;
    this.at = new Int32Array(sharp.length * 2);
    const next = starts.slice();
    for (const e of sharp) for (let k = 0; k < 2; k++) this.at[next[ends[e * 2 + k]]++] = e;
  }

  find(): Features {
    for (let corner = 0; corner + 1 < this.starts.length; corner++) this.arcsAt(corner);
    for (const e of this.at) if (this.ofEdge[e] === NONE) this.line(e);
    return { list: this.list, ofEdge: this.ofEdge, along: this.along };
  }

  private sharpEdges(): number[] {
    const { corner, edges, sides, twisted, stands } = this.topology;
    const { indices } = this.body;
    const normals = new Float64Array(indices.length);
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => this.point(corner[indices[t + k]]));
      const n = unit(cross(minus(b, a), minus(c, a)));
      normals.set(n, t);
    }
    stands.forEach((other, t) => {
      if (other !== t) normals.copyWithin(t * 3, other * 3, other * 3 + 3);
    });
    const least = Math.cos((SHARP * Math.PI) / 180);
    const out: number[] = [];
    for (let e = 0; e < edges; e++) {
      const one = sides[e * 2] * 3;
      const other = sides[e * 2 + 1] * 3;
      const turn = twisted[e] === 1 ? -1 : 1;
      if (other < 0 || (normals[one] * normals[other] + normals[one + 1] * normals[other + 1] + normals[one + 2] * normals[other + 2]) * turn < least) out.push(e);
    }
    return out;
  }

  /** Two chords of one length that meet here at a small angle give a circle; it is followed both ways as far as it goes. */
  private arcsAt(corner: number): void {
    for (let i = this.starts[corner]; i < this.starts[corner + 1]; i++) {
      for (let j = i + 1; j < this.starts[corner + 1]; j++) {
        const [one, other] = [this.at[i], this.at[j]];
        if (this.ofEdge[one] !== NONE) break;
        if (this.ofEdge[other] !== NONE) continue;
        const points = [this.point(this.across(one, corner)), this.point(corner), this.point(this.across(other, corner))];
        const [l1, l2] = [length(minus(points[1], points[0])), length(minus(points[2], points[1]))];
        if (Math.abs(l1 - l2) > 0.05 * Math.max(l1, l2)) continue;
        const circle = circleThrough(points[0], points[1], points[2]);
        if (circle === null || !stepOn(circle, points[0], points[1]) || !stepOn(circle, points[1], points[2])) continue;
        this.arc(corner, one, other, circle);
      }
    }
  }

  private arc(corner: number, one: number, other: number, first: Circle): void {
    // Chords in order, and the corners between them: one corner more than chords, and the last is the first when it closes.
    const chain: Chain = { chords: [one, other], corners: [this.across(one, corner), corner, this.across(other, corner)] };
    let circle = this.follow(chain, first);
    const closed = chain.corners.at(-1) === chain.corners[0];
    if (!closed) {
      const back: Chain = { chords: chain.chords.reverse(), corners: chain.corners.reverse() };
      const turned = this.follow(back, { ...circle, normal: times(circle.normal, -1) });
      circle = { ...turned, normal: times(turned.normal, -1) };
      chain.chords.reverse();
      chain.corners.reverse();
    }
    const { chords, corners } = chain;
    if (chords.length < CHORDS || corners.some((c) => !this.isOn(circle, this.point(c)))) return;

    if (!closed && (this.goesOn(chain, true) || this.goesOn(chain, false))) return;

    const { center, radius, normal } = circle;
    const u = unit(minus(this.point(corners[0]), center));
    const v = cross(normal, u);
    let angle = 0;
    const id = this.list.length;
    chords.forEach((e, i) => {
      const [from, to] = [corners[i], corners[i + 1]];
      const step = angleBetween(minus(this.point(from), center), minus(this.point(to), center), normal);
      const end = closed && i === chords.length - 1 ? 2 * Math.PI : angle + step;
      const turned = this.topology.ends[e * 2] !== from;
      this.along[e * 2] = turned ? end : angle;
      this.along[e * 2 + 1] = turned ? angle : end;
      this.ofEdge[e] = id;
      angle = end;
    });
    this.list.push({ kind: 'arc', center, radius, u, v, to: angle, whole: closed });
  }

  /**
   * Adds the chords that go on from the chain's end, and gives the circle through all of it. The circle is found again after each
   * chord, through corners far apart: the first two chords of a small hole far from the origin give it only roughly.
   */
  private follow(chain: Chain, first: Circle): Circle {
    const { chords, corners } = chain;
    let circle = first;
    for (;;) {
      const corner = corners[corners.length - 1];
      if (corner === corners[0]) return circle;
      const here = this.point(corner);
      let found = NONE;
      for (let i = this.starts[corner]; i < this.starts[corner + 1]; i++) {
        const e = this.at[i];
        if (this.ofEdge[e] !== NONE || chords.includes(e)) continue;
        const there = this.point(this.across(e, corner));
        if (this.isOn(circle, there) && stepOn(circle, here, there)) found = e;
      }
      if (found === NONE) return circle;
      chords.push(found);
      corners.push(this.across(found, corner));
      const closed = corners[corners.length - 1] === corners[0];
      const [n, parts] = closed ? [corners.length - 1, 3] : [corners.length - 1, 2];
      const better = circleThrough(this.point(corners[0]), this.point(corners[Math.round(n / parts)]), this.point(corners[Math.round((n * (closed ? 2 : 1)) / (closed ? 3 : 1))]));
      if (better !== null) circle = dot(better.normal, circle.normal) < 0 ? { ...better, normal: times(better.normal, -1) } : better;
    }
  }

  /**
   * Whether the curve goes on past an end of the chain in steps like its own, though not on its circle: then it is an ellipse or
   * another free curve, and this was only where it bends like a circle for a while. One that bends back is an S of two arcs.
   */
  private goesOn({ chords, corners }: Chain, atEnd: boolean): boolean {
    const [end, before, earlier] = atEnd ? corners.slice(-3).reverse() : corners;
    const last = minus(this.point(end), this.point(before));
    const first = minus(this.point(before), this.point(earlier));
    const turn = turnOf(first, last);
    for (let i = this.starts[end]; i < this.starts[end + 1]; i++) {
      const e = this.at[i];
      if (chords.includes(e)) continue;
      const next = minus(this.point(this.across(e, end)), this.point(end));
      if (dot(cross(first, last), cross(last, next)) <= 0) continue;
      if (Math.abs(length(next) / length(last) - 1) < 0.2 && Math.abs(turnOf(last, next) / turn - 1) < 0.2) return true;
    }
    return false;
  }

  private isOn({ center, radius, normal }: Circle, p: Vec3): boolean {
    const d = minus(p, center);
    // Hardly more than the rounding, or a piece of an ellipse is taken for an arc, and a dimension on it says a false radius.
    const near = this.near + radius * 1e-4;
    return Math.abs(length(d) - radius) <= near && Math.abs(dot(d, normal)) <= near;
  }

  private line(first: number): void {
    const [a, b] = [this.topology.ends[first * 2], this.topology.ends[first * 2 + 1]];
    const way = unit(minus(this.point(b), this.point(a)));
    const forward = this.straightOn(b, first, a, way);
    const back = this.straightOn(a, first, b, times(way, -1));
    const corners = [...back.corners.reverse(), a, b, ...forward.corners];
    const chords = [...back.chords.reverse(), first, ...forward.chords];
    const [start, end] = [this.point(corners[0]), this.point(corners[corners.length - 1])];
    const whole = length(minus(end, start));
    const id = this.list.length;
    chords.forEach((e, i) => {
      const [from, to] = [corners[i], corners[i + 1]].map((c) => length(minus(this.point(c), start)) / whole);
      const turned = this.topology.ends[e * 2] !== corners[i];
      this.along[e * 2] = turned ? to : from;
      this.along[e * 2 + 1] = turned ? from : to;
      this.ofEdge[e] = id;
    });
    this.list.push({ kind: 'line', a: start, b: end });
  }

  private straightOn(from: number, first: number, start: number, way: Vec3): { chords: number[]; corners: number[] } {
    const chords: number[] = [];
    const corners: number[] = [];
    const origin = this.point(start);
    for (let corner = from, before = first; ; ) {
      const here = this.point(corner);
      let found = NONE;
      for (let i = this.starts[corner]; i < this.starts[corner + 1]; i++) {
        const e = this.at[i];
        if (e === before || this.ofEdge[e] !== NONE) continue;
        const there = this.point(this.across(e, corner));
        const far = minus(there, origin);
        if (dot(minus(there, here), way) > 0 && length(minus(far, times(way, dot(far, way)))) <= this.near) found = e;
      }
      if (found === NONE) return { chords, corners };
      chords.push(found);
      corner = this.across(found, corner);
      corners.push(corner);
      before = found;
    }
  }

  private across(e: number, corner: number): number {
    const { ends } = this.topology;
    return ends[e * 2] === corner ? ends[e * 2 + 1] : ends[e * 2];
  }

  private point(corner: number): Vec3 {
    const { positions } = this.body;
    return [positions[corner * 3], positions[corner * 3 + 1], positions[corner * 3 + 2]];
  }
}

function circleThrough(a: Vec3, b: Vec3, c: Vec3): Circle | null {
  const [ab, ac] = [minus(b, a), minus(c, a)];
  const n = cross(ab, ac);
  const nn = dot(n, n);
  // Three points in line.
  if (nn <= dot(ab, ab) * dot(ac, ac) * 1e-8) return null;
  const to = times(plus(times(cross(n, ab), dot(ac, ac)), times(cross(ac, n), dot(ab, ab))), 1 / (2 * nn));
  return { center: plus(a, to), radius: length(to), normal: times(n, 1 / Math.sqrt(nn)) };
}

/** Whether a chord goes on round the circle, in its direction and by a small angle. */
function stepOn({ center, normal }: Circle, from: Vec3, to: Vec3): boolean {
  const angle = angleBetween(minus(from, center), minus(to, center), normal);
  return angle > 1e-4 && angle <= (CHORD * Math.PI) / 180;
}

/** How far a direction turns, whichever way. */
const turnOf = (a: Vec3, b: Vec3): number => Math.atan2(length(cross(a, b)), dot(a, b));
/** From -π to π, counter-clockwise round the axis. */
const angleBetween = (a: Vec3, b: Vec3, axis: Vec3): number => Math.atan2(dot(cross(a, b), axis), dot(a, b));

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => times(a, 1 / (length(a) || 1));
