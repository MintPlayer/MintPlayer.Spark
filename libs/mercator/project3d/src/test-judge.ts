import type { Body } from './body';
import type { Facing, ViewLine } from './lines';

// The judge of the projector's tests (docs/mercator_3d_views_PRD.md S3). It knows nothing of edges or of what hides them: it sends
// rays through all triangles, sees which body and which face comes first, and holds the drawn lines against that, both ways round.

interface Hit {
  readonly depth: number;
  readonly body: number;
  /** The direction of the face, of length 1, towards the eye. */
  readonly normal: readonly [number, number, number];
}

export interface Verdict {
  /** Pieces of line looked at, and those of which the rays say otherwise. */
  readonly pieces: number;
  readonly wrongPieces: readonly string[];
  /** Places where the rays see an edge, and those without a visible line. */
  readonly places: number;
  readonly missing: readonly string[];
  /** Places where two bodies pass through each other or touch, without an edge of either; that is S5's. */
  readonly meetings: number;
}

export class Judge {
  private readonly triangles: Float64Array;
  private readonly bodyOf: Int32Array;
  private readonly cells = new Map<number, number[]>();
  private readonly cell: number;
  readonly low: readonly [number, number];
  readonly high: readonly [number, number];
  readonly size: number;

  constructor(bodies: readonly Body[], { right, up, forward, origin }: Facing) {
    const flat: number[] = [];
    const owners: number[] = [];
    bodies.forEach(({ positions, indices, place }, b) => {
      for (const i of indices) {
        const [x, y, z] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
        const m = place ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const p = [0, 1, 2].map((a) => m[a] * x + m[4 + a] * y + m[8 + a] * z + (m[12 + a] - origin[a]));
        for (const d of [right, up, forward]) flat.push(p[0] * d[0] + p[1] * d[1] + p[2] * d[2]);
      }
      for (let t = 0; t < indices.length / 3; t++) owners.push(b);
    });
    this.triangles = Float64Array.from(flat);
    this.bodyOf = Int32Array.from(owners);
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    flat.forEach((v, i) => {
      low[i % 3] = Math.min(low[i % 3], v);
      high[i % 3] = Math.max(high[i % 3], v);
    });
    this.low = [low[0], low[1]];
    this.high = [high[0], high[1]];
    this.size = Math.max(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
    this.cell = Math.max(high[0] - low[0], high[1] - low[1]) / Math.max(4, Math.sqrt(owners.length));
    for (let t = 0; t < owners.length; t++) {
      const [xs, ys] = [0, 1].map((a) => [0, 3, 6].map((k) => this.triangles[t * 9 + k + a]));
      for (let r = this.at(Math.min(...ys), 1); r <= this.at(Math.max(...ys), 1); r++) {
        for (let c = this.at(Math.min(...xs), 0); c <= this.at(Math.max(...xs), 0); c++) {
          const key = r * 100_003 + c;
          const have = this.cells.get(key);
          if (have) have.push(t);
          else this.cells.set(key, [t]);
        }
      }
    }
  }

  private at(v: number, axis: 0 | 1): number {
    return Math.floor((v - this.low[axis]) / this.cell);
  }

  /** The first thing on the ray at x, y, no nearer than `after`. */
  first(x: number, y: number, after = -Infinity): Hit | null {
    let found = -1;
    let nearest = Infinity;
    const T = this.triangles;
    for (const t of this.cells.get(this.at(y, 1) * 100_003 + this.at(x, 0)) ?? []) {
      const o = t * 9;
      const area = (T[o + 3] - T[o]) * (T[o + 7] - T[o + 1]) - (T[o + 6] - T[o]) * (T[o + 4] - T[o + 1]);
      if (Math.abs(area) < 1e-14) continue;
      const v = ((x - T[o]) * (T[o + 7] - T[o + 1]) - (T[o + 6] - T[o]) * (y - T[o + 1])) / area;
      const w = ((T[o + 3] - T[o]) * (y - T[o + 1]) - (x - T[o]) * (T[o + 4] - T[o + 1])) / area;
      if (v < 0 || w < 0 || v + w > 1) continue;
      const depth = T[o + 2] + v * (T[o + 5] - T[o + 2]) + w * (T[o + 8] - T[o + 2]);
      if (depth >= after && depth < nearest) {
        nearest = depth;
        found = t;
      }
    }
    if (found < 0) return null;
    const o = found * 9;
    const u = [T[o + 3] - T[o], T[o + 4] - T[o + 1], T[o + 5] - T[o + 2]];
    const v = [T[o + 6] - T[o], T[o + 7] - T[o + 1], T[o + 8] - T[o + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n) * (n[2] > 0 ? -1 : 1);
    return { depth: nearest, body: this.bodyOf[found], normal: [n[0] / length, n[1] / length, n[2] / length] };
  }
}

/** Holds lines against rays: `samples` pieces, and `samples` places where the rays see an edge. */
export function judged(bodies: readonly Body[], facing: Facing, lines: readonly ViewLine[], depthAt: (line: ViewLine, t: number) => number, samples = 2000): Verdict {
  const judge = new Judge(bodies, facing);
  const random = seeded(7);
  const fine = judge.size * 1e-5;
  const wrongPieces: string[] = [];
  let pieces = 0;
  for (let i = 0; i < samples && lines.length > 0; i++) {
    const line = lines.length <= samples ? lines[i % lines.length] : lines[Math.floor(random() * lines.length)];
    const t = 0.1 + random() * 0.8;
    const [x, y] = [line.ax + t * (line.bx - line.ax), line.ay + t * (line.by - line.ay)];
    const depth = depthAt(line, t);
    // An edge lies at the rim of things, so the rays go just beside it, on both sides: it is hidden when both are stopped before it.
    const length = Math.hypot(line.bx - line.ax, line.by - line.ay);
    const [nx, ny] = [(-(line.by - line.ay) / length) * fine, ((line.bx - line.ax) / length) * fine];
    const stopped = [1, -1].map((s) => {
      const hit = judge.first(x + nx * s, y + ny * s);
      // A face that starts at the edge itself is a little nearer beside it, the more so when it is steep.
      return hit !== null && hit.depth < depth - (slopeOf(hit) * fine * 1.5 + judge.size * 3e-6);
    });
    pieces++;
    const says = stopped[0] && stopped[1];
    if (says !== line.hidden && !(stopped[0] !== stopped[1] && line.hidden)) {
      wrongPieces.push(`${line.hidden ? 'hidden' : 'visible'} ${line.kind} of ${bodies[line.body].name} at ${x.toFixed(4)}, ${y.toFixed(4)}`);
    }
  }

  const visible = lineIndex(lines.filter((line) => !line.hidden), judge.size / 200);
  const missing: string[] = [];
  let [places, meetings] = [0, 0];
  const step = judge.size / 1500;
  for (let tries = 0; places < samples && tries < 4000; tries++) {
    // Across the picture along a line at any angle and place, one step at a time.
    const angle = random() * Math.PI;
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    let x = judge.low[0] + random() * (judge.high[0] - judge.low[0]) - (ux * judge.size) / 2;
    let y = judge.low[1] + random() * (judge.high[1] - judge.low[1]) - (uy * judge.size) / 2;
    let before = judge.first(x, y);
    for (let s = 0; s < 1500 && places < samples; s++) {
      const [nextX, nextY] = [x + ux * step, y + uy * step];
      const after = judge.first(nextX, nextY);
      if (differs(before, after, step)) {
        // Halved until it is a jump within a hair's breadth; what then turns out to be a curve is none.
        let [ax, ay, a] = [x, y, before];
        let [bx, by, b] = [nextX, nextY, after];
        let gap = step;
        while (gap > fine / 4) {
          const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
          const middle = judge.first(mx, my);
          gap /= 2;
          if (differs(a, middle, gap)) [bx, by, b] = [mx, my, middle];
          else [ax, ay, a] = [mx, my, middle];
        }
        if (differs(a, b, gap)) {
          const [px, py] = [(ax + bx) / 2, (ay + by) / 2];
          const drawn = visible(px, py, fine * 4);
          const touching = a !== null && b !== null && a.body !== b.body && Math.abs(a.depth - b.depth) < fine * 20;
          if (!drawn && touching) meetings++;
          else {
            places++;
            if (!drawn) missing.push(`${a === null ? 'nothing' : bodies[a.body].name} | ${b === null ? 'nothing' : bodies[b.body].name} at ${px.toFixed(4)}, ${py.toFixed(4)}`);
          }
        }
      }
      [x, y, before] = [nextX, nextY, after];
    }
  }
  return { pieces, wrongPieces, places, missing, meetings };
}

/** How fast the depth runs across the face that was hit. */
const slopeOf = ({ normal }: Hit): number => Math.hypot(normal[0], normal[1]) / Math.max(-normal[2], 1e-3);

/** Whether there is an edge between two places this far apart: another body, a jump in depth, or a face at another angle. */
function differs(a: Hit | null, b: Hit | null, apart: number): boolean {
  if (a === null || b === null) return a !== b;
  if (a.body !== b.body) return true;
  // Where faces are steep the depth runs fast by itself.
  if (Math.abs(a.depth - b.depth) > (Math.max(slopeOf(a), slopeOf(b)) * 1.5 + 1) * apart + 1e-4) return true;
  return a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] + a.normal[2] * b.normal[2] < Math.cos((31 * Math.PI) / 180);
}

function lineIndex(lines: readonly ViewLine[], cell: number): (x: number, y: number, within: number) => boolean {
  const cells = new Map<string, ViewLine[]>();
  for (const line of lines) {
    const steps = Math.ceil(Math.hypot(line.bx - line.ax, line.by - line.ay) / cell) * 2;
    const keys = new Set<string>();
    for (let i = 0; i <= steps; i++) {
      const [x, y] = [line.ax + ((line.bx - line.ax) * i) / steps, line.ay + ((line.by - line.ay) * i) / steps];
      for (const [ox, oy] of [[0, 0], [-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]]) keys.add(`${Math.floor(x / cell + ox)},${Math.floor(y / cell + oy)}`);
    }
    for (const key of keys) {
      const have = cells.get(key);
      if (have) have.push(line);
      else cells.set(key, [line]);
    }
  }
  return (x, y, within) =>
    (cells.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`) ?? []).some(({ ax, ay, bx, by }) => {
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - ax - t * dx, y - ay - t * dy) <= within;
    });
}

export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
