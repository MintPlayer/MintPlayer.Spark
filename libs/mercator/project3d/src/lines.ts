import { type Body, NONE, type Topology, type Vec3, topologyOf } from './body';

// The lines of a view (docs/mercator_3d_views_PRD.md D13, S3): bodies seen in parallel projection, as the edges that a draughtsman
// draws, each cut where something hides it. It is calculated, not read from a picture, so a line ends exactly where it goes behind.
//
// An edge is held against every triangle that may lie before it. Three things can happen along the part that they share:
// - it lies on the triangle, or before it: the triangle hides nothing;
// - it lies behind, or touches and goes behind from there: that whole part is hidden;
// - it really passes through: it is hidden from the exact place where it does.

/** How a view looks: two directions on the sheet, the way it looks, and the place in the model that is the sheet's 0, 0. */
export interface Facing {
  readonly right: Vec3;
  readonly up: Vec3;
  readonly forward: Vec3;
  readonly origin: Vec3;
}

export type LineKind =
  /** Two faces meet at an angle. */
  | 'sharp'
  /** A round surface turns away. */
  | 'outline'
  /** The surface ends, or more than two faces meet. */
  | 'open';

/** A piece of an edge, on the sheet, at true size. */
export interface ViewLine {
  readonly body: number;
  /** The edge it is a piece of, in the body's topology. */
  readonly edge: number;
  readonly kind: LineKind;
  readonly hidden: boolean;
  /** Which part of the edge, from 0 at its first end to 1. */
  readonly from: number;
  readonly to: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

export interface LineOptions {
  /** From which angle between two faces, in degrees, their edge is drawn. */
  readonly sharp?: number;
  /** Leaves out what is hidden, which takes less time. */
  readonly visibleOnly?: boolean;
}

/** Within this part of the scene's size two things touch. A mesh in 32-bit numbers is a few times finer than that. */
const TOUCH = 2e-6;
/** A line that runs along a triangle's side, this close beside it, counts as behind it, or it would slip through between two. */
const BESIDE = 1e-7;
/** Shorter than this a piece of line is dust: 0.001 mm on a board of 100 mm. */
const DUST = 1e-5;

export function viewLines(bodies: readonly Body[], facing: Facing, { sharp = 30, visibleOnly = false }: LineOptions = {}): ViewLine[] {
  const seen = bodies.map((body) => seenBody(body, facing));
  const size = sizeOf(seen);
  if (size === 0) return [];
  const cover = new Cover(seen, size);
  const crease = Math.cos((sharp * Math.PI) / 180);
  const out: ViewLine[] = [];
  seen.forEach((body, b) => {
    const { topology, xyd } = body;
    for (let e = 0; e < topology.edges; e++) {
      const kind = kindOf(body, e, crease);
      if (kind === null) continue;
      const p = topology.ends[e * 2] * 3;
      const q = topology.ends[e * 2 + 1] * 3;
      const [ax, ay, bx, by] = [xyd[p], xyd[p + 1], xyd[q], xyd[q + 1]];
      // Seen from its end it is a point.
      const length = Math.hypot(bx - ax, by - ay);
      if (length <= size * TOUCH) continue;
      const hidden = cover.hides(b, e, ax, ay, xyd[p + 2], bx, by, xyd[q + 2]);
      const piece = (from: number, to: number, isHidden: boolean): void => {
        if (from >= to || (isHidden && visibleOnly)) return;
        out.push({
          body: b,
          edge: e,
          kind,
          hidden: isHidden,
          from,
          to,
          ax: ax + from * (bx - ax),
          ay: ay + from * (by - ay),
          bx: ax + to * (bx - ax),
          by: ay + to * (by - ay),
        });
      };
      const dust = Math.min(0.5, (size * DUST) / length);
      let done = 0;
      for (const [from, to] of hidden) {
        if (to - from <= dust) continue;
        // What would be left of the line before or after it is dust too.
        const start = from <= done + dust ? done : from;
        const end = to >= 1 - dust ? 1 : to;
        piece(done, start, false);
        piece(start, end, true);
        done = end;
      }
      piece(done, 1, false);
    }
  });
  return out;
}

/** A body in the view's own directions: x to the right, y up, and the depth away from the eye. */
interface SeenBody {
  readonly topology: Topology;
  readonly indices: Uint32Array;
  readonly xyd: Float64Array;
  /** The direction each triangle faces, of length 1; the last of the three is negative for one that faces the eye. */
  readonly normals: Float64Array;
}

function seenBody(body: Body, { right, up, forward, origin }: Facing): SeenBody {
  const { positions, indices, place } = body;
  const topology = topologyOf(body);
  const m = place ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  // The place and the view in one, so a far place cancels out against the view's origin first.
  const rows = [right, up, forward].map((d) => [
    d[0] * m[0] + d[1] * m[1] + d[2] * m[2],
    d[0] * m[4] + d[1] * m[5] + d[2] * m[6],
    d[0] * m[8] + d[1] * m[9] + d[2] * m[10],
    d[0] * (m[12] - origin[0]) + d[1] * (m[13] - origin[1]) + d[2] * (m[14] - origin[2]),
  ]);
  const xyd = new Float64Array(positions.length);
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let r = 0; r < 3; r++) {
      const row = rows[r];
      xyd[i + r] = row[0] * positions[i] + row[1] * positions[i + 1] + row[2] * positions[i + 2] + row[3];
    }
  }
  // A mirrored place turns the winding round, and so do directions that make a left hand.
  const [r0, r1, r2] = rows;
  const hand = r0[0] * (r1[1] * r2[2] - r1[2] * r2[1]) - r0[1] * (r1[0] * r2[2] - r1[2] * r2[0]) + r0[2] * (r1[0] * r2[1] - r1[1] * r2[0]);
  const side = (hand < 0 ? -1 : 1) * topology.outward;
  const normals = new Float64Array(indices.length);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = topology.corner[indices[t]] * 3;
    const b = topology.corner[indices[t + 1]] * 3;
    const c = topology.corner[indices[t + 2]] * 3;
    const [ux, uy, ud] = [xyd[b] - xyd[a], xyd[b + 1] - xyd[a + 1], xyd[b + 2] - xyd[a + 2]];
    const [vx, vy, vd] = [xyd[c] - xyd[a], xyd[c + 1] - xyd[a + 1], xyd[c + 2] - xyd[a + 2]];
    const nx = uy * vd - ud * vy;
    const ny = ud * vx - ux * vd;
    const nd = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nd) * side || 1;
    normals[t] = nx / length;
    normals[t + 1] = ny / length;
    normals[t + 2] = nd / length;
  }
  topology.stands.forEach((other, t) => {
    if (other !== t) normals.copyWithin(t * 3, other * 3, other * 3 + 3);
  });
  return { topology, indices, xyd, normals };
}

function sizeOf(seen: readonly SeenBody[]): number {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (const { xyd } of seen) {
    for (let i = 0; i < xyd.length; i++) {
      if (xyd[i] < low[i % 3]) low[i % 3] = xyd[i];
      if (xyd[i] > high[i % 3]) high[i % 3] = xyd[i];
    }
  }
  return low[0] > high[0] ? 0 : Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
}

/** Below this a triangle is seen from its side. */
const EDGE_ON = 1e-6;

function kindOf({ topology, normals }: SeenBody, e: number, crease: number): LineKind | null {
  const one = topology.sides[e * 2] * 3;
  const other = topology.sides[e * 2 + 1] * 3;
  if (other < 0) return 'open';
  const turn = topology.twisted[e] === 1 ? -1 : 1;
  const together = (normals[one] * normals[other] + normals[one + 1] * normals[other + 1] + normals[one + 2] * normals[other + 2]) * turn;
  if (together < crease) return 'sharp';
  // One from its side counts as facing away, so the outline of a cylinder stays one line and never two.
  const faces = normals[one + 2] < -EDGE_ON;
  const otherFaces = normals[other + 2] * turn < -EDGE_ON;
  return faces === otherFaces ? null : 'outline';
}

/** Every triangle that can hide something, in a grid over the view, the nearest first. */
class Cover {
  /** x, y and depth of three corners a triangle. */
  private readonly corners: Float64Array;
  private readonly nearest: Float64Array;
  /** Which triangle of which body it is. */
  private readonly body: Int32Array;
  private readonly triangle: Int32Array;
  private readonly tried: Int32Array;
  private tries = 0;

  private readonly x0: number;
  private readonly y0: number;
  private readonly cell: number;
  private readonly wide: number;
  private readonly high: number;
  /** Where each cell's triangles start in `inside`. */
  private readonly starts: Int32Array;
  private readonly inside: Int32Array;

  constructor(
    private readonly bodies: readonly SeenBody[],
    size: number,
    private readonly touch = size * TOUCH,
    private readonly beside = size * BESIDE,
    private readonly dust = size * DUST,
  ) {
    const all: { b: number; t: number; near: number }[] = [];
    bodies.forEach(({ topology, indices, xyd, normals }, b) => {
      for (let t = 0; t + 2 < indices.length; t += 3) {
        const facing = normals[t + 2];
        // What faces away in a body that has an inside always lies behind what faces the eye.
        if (topology.closed ? facing > -EDGE_ON : Math.abs(facing) < EDGE_ON) continue;
        const [i, j, k] = [indices[t], indices[t + 1], indices[t + 2]];
        all.push({ b, t: t / 3, near: Math.min(xyd[i * 3 + 2], xyd[j * 3 + 2], xyd[k * 3 + 2]) });
      }
    });
    all.sort((p, q) => p.near - q.near);
    const n = all.length;
    this.corners = new Float64Array(n * 9);
    this.nearest = new Float64Array(n);
    this.body = new Int32Array(n);
    this.triangle = new Int32Array(n);
    this.tried = new Int32Array(n);
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    all.forEach(({ b, t, near }, f) => {
      const { indices, xyd } = bodies[b];
      for (let k = 0; k < 3; k++) {
        const from = indices[t * 3 + k] * 3;
        for (let a = 0; a < 3; a++) this.corners[f * 9 + k * 3 + a] = xyd[from + a];
        x0 = Math.min(x0, xyd[from]);
        x1 = Math.max(x1, xyd[from]);
        y0 = Math.min(y0, xyd[from + 1]);
        y1 = Math.max(y1, xyd[from + 1]);
      }
      this.nearest[f] = near;
      this.body[f] = b;
      this.triangle[f] = t;
    });
    this.x0 = x0;
    this.y0 = y0;
    // Some triangles a cell; a scene of one box still gets a few cells.
    this.cell = n === 0 ? 1 : Math.max(Math.sqrt(((x1 - x0) * (y1 - y0)) / (n + 16)), size * 1e-4);
    this.wide = n === 0 ? 0 : Math.floor((x1 - x0) / this.cell) + 1;
    this.high = n === 0 ? 0 : Math.floor((y1 - y0) / this.cell) + 1;

    // Counted first and filled second, so each cell keeps the order from near to far.
    const counts = new Int32Array(this.wide * this.high + 1);
    for (let f = 0; f < n; f++) this.cellsOf(f, (c) => counts[c + 1]++);
    for (let c = 0; c < this.wide * this.high; c++) counts[c + 1] += counts[c];
    this.starts = counts;
    this.inside = new Int32Array(counts[this.wide * this.high]);
    const next = counts.slice();
    for (let f = 0; f < n; f++) this.cellsOf(f, (c) => (this.inside[next[c]++] = f));
  }

  /** The hidden parts of an edge from a to b, from 0 to 1, in order and apart. */
  hides(ofBody: number, edge: number, ax: number, ay: number, ad: number, bx: number, by: number, bd: number): [number, number][] {
    const { sides } = this.bodies[ofBody].topology;
    const own = sides[edge * 2];
    const other = sides[edge * 2 + 1];
    const [dx, dy, dd] = [bx - ax, by - ay, bd - ad];
    const deepest = Math.max(ad, bd) - this.touch;
    const parts: [number, number][] = [];
    const stamp = ++this.tries;
    let whole = false;
    this.cellsAlong(ax, ay, bx, by, (c) => {
      for (let i = this.starts[c]; i < this.starts[c + 1]; i++) {
        const f = this.inside[i];
        if (this.nearest[f] > deepest) break;
        if (this.tried[f] === stamp) continue;
        this.tried[f] = stamp;
        if (this.body[f] === ofBody && (this.triangle[f] === own || (other !== NONE && this.triangle[f] === other))) continue;
        const part = this.behind(f, ax, ay, ad, dx, dy, dd);
        if (part === null) continue;
        if (part[0] <= 0 && part[1] >= 1) {
          whole = true;
          return true;
        }
        parts.push(part);
      }
      return false;
    });
    if (whole) return [[0, 1]];
    if (parts.length < 2) return parts;
    parts.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [parts[0]];
    const gap = this.dust / Math.hypot(dx, dy);
    for (const part of parts) {
      const last = merged[merged.length - 1];
      if (part[0] <= last[1] + gap) last[1] = Math.max(last[1], part[1]);
      else merged.push(part);
    }
    return merged;
  }

  /** The part of a line that a triangle hides, or null. */
  private behind(f: number, ax: number, ay: number, ad: number, dx: number, dy: number, dd: number): [number, number] | null {
    const c = this.corners;
    const o = f * 9;
    const [x0, y0, d0] = [c[o], c[o + 1], c[o + 2]];
    const [ux, uy, ud] = [c[o + 3] - x0, c[o + 4] - y0, c[o + 5] - d0];
    const [vx, vy, vd] = [c[o + 6] - x0, c[o + 7] - y0, c[o + 8] - d0];
    const area = ux * vy - uy * vx;
    if (area === 0) return null;
    const side = area > 0 ? 1 : -1;
    let from = 0;
    let to = 1;
    for (let k = 0; k < 3; k++) {
      const p = o + k * 3;
      const q = o + ((k + 1) % 3) * 3;
      const ex = c[q] - c[p];
      const ey = c[q + 1] - c[p + 1];
      const at = side * (ex * (ay - c[p + 1]) - ey * (ax - c[p]));
      const end = at + side * (ex * dy - ey * dx);
      // Only a line that runs along this side has the hair. One that starts at a corner and leaves would be hidden for a while.
      const hair = -this.beside * (Math.abs(ex) + Math.abs(ey));
      if (at >= hair && end >= hair) continue;
      if (at <= 0 && end <= 0) return null;
      if (at < 0) from = Math.max(from, at / (at - end));
      else if (end < 0) to = Math.min(to, at / (at - end));
      if (from >= to) return null;
    }
    // How far the line lies behind the triangle at both ends of what they share. An end may lie a hair beside the triangle, and
    // the plane of a steep one runs far forward within a hair: so the depth is taken on the triangle's rim there.
    const depth = (t: number): number => {
      const [x, y] = [ax + t * dx - x0, ay + t * dy - y0];
      const v = Math.max(0, (x * vy - vx * y) / area);
      const w = Math.max(0, (ux * y - x * uy) / area);
      const over = Math.max(1, v + w);
      return ad + t * dd - (d0 + (v * ud + w * vd) / over);
    };
    const first = depth(from);
    const last = depth(to);
    if (first <= this.touch && last <= this.touch) return null;
    if (first >= -this.touch && last >= -this.touch) return [from, to];
    const through = from + ((to - from) * first) / (first - last);
    return first > 0 ? [from, through] : [through, to];
  }

  /** The cells that a triangle covers, row by row, so that a long thin one takes few. */
  private cellsOf(f: number, use: (cell: number) => void): void {
    const c = this.corners;
    const o = f * 9;
    const low = Math.min(c[o + 1], c[o + 4], c[o + 7]) - this.beside;
    const high = Math.max(c[o + 1], c[o + 4], c[o + 7]) + this.beside;
    for (let row = this.row(low); row <= this.row(high); row++) {
      const y0 = this.y0 + row * this.cell - this.beside;
      const y1 = y0 + this.cell + 2 * this.beside;
      let left = Infinity;
      let right = -Infinity;
      for (let k = 0; k < 3; k++) {
        const p = o + k * 3;
        const q = o + ((k + 1) % 3) * 3;
        const [px, py, qx, qy] = [c[p], c[p + 1], c[q], c[q + 1]];
        if ((py < y0 && qy < y0) || (py > y1 && qy > y1)) continue;
        const at = (y: number): number => (qy === py ? px : px + ((qx - px) * (Math.min(Math.max(y, Math.min(py, qy)), Math.max(py, qy)) - py)) / (qy - py));
        const ends = qy === py ? [px, qx] : [at(y0), at(y1)];
        left = Math.min(left, ends[0], ends[1]);
        right = Math.max(right, ends[0], ends[1]);
      }
      if (left > right) continue;
      for (let col = this.col(left - this.beside); col <= this.col(right + this.beside); col++) use(row * this.wide + col);
    }
  }

  /** The cells under a line; `use` says whether it has enough. */
  private cellsAlong(ax: number, ay: number, bx: number, by: number, use: (cell: number) => boolean): void {
    if (this.wide === 0) return;
    for (let row = this.row(Math.min(ay, by) - this.beside); row <= this.row(Math.max(ay, by) + this.beside); row++) {
      let left = Math.min(ax, bx);
      let right = Math.max(ax, bx);
      if (ay !== by) {
        const at = (y: number): number => ax + ((bx - ax) * (Math.min(Math.max(y, Math.min(ay, by)), Math.max(ay, by)) - ay)) / (by - ay);
        const one = at(this.y0 + row * this.cell - this.beside);
        const two = at(this.y0 + (row + 1) * this.cell + this.beside);
        left = Math.min(one, two);
        right = Math.max(one, two);
      }
      for (let col = this.col(left - this.beside); col <= this.col(right + this.beside); col++) if (use(row * this.wide + col)) return;
    }
  }

  private row(y: number): number {
    return Math.min(this.high - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
  }

  private col(x: number): number {
    return Math.min(this.wide - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
  }
}
