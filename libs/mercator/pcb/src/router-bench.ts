import { Router, type RouteResult } from './generated/router';
import { percentiles, type Percentiles } from './bench';

// S6's scene and benchmark (docs/mercator_pcb_PRD.md §5): the router on a real-shaped board, a 48-pin QFN with its fan-out, a dense bus of
// 16 parallel tracks and filler obstacles to about 5,000. The scene keeps its own list of obstacles so that a result can be checked by
// brute force, apart from the router's own grid and hulls.

export const TOP = 1;

export interface Obstacle {
  id: number;
  net: number;
  layers: number;
  kind: 'cap' | 'poly' | 'track';
  /** x, y pairs: a track's vertices, a capsule's two ends, a polygon's corners. */
  pts: number[];
  /** A track's or capsule's radius. */
  r: number;
}

/** The router and, beside it, the same world as plain data. */
export class RouterScene {
  readonly router: Router;
  readonly obstacles: Obstacle[] = [];
  private nextId = 1;

  constructor(readonly clearance = 0.2, cell = 1.0) {
    this.router = new Router(cell, clearance);
  }

  id(): number {
    return this.nextId++;
  }

  track(net: number, width: number, pts: number[], layers = TOP): number {
    const id = this.id();
    this.router.addTrack(id, layers, net, width, pts);
    this.obstacles.push({ id, net, layers, kind: 'track', pts: [...pts], r: width / 2 });
    return id;
  }

  capsule(net: number, x0: number, y0: number, x1: number, y1: number, r: number, layers = TOP): number {
    const id = this.id();
    this.router.addCapsule(id, layers, net, x0, y0, x1, y1, r);
    this.obstacles.push({ id, net, layers, kind: 'cap', pts: [x0, y0, x1, y1], r });
    return id;
  }

  polygon(net: number, pts: number[], layers = TOP): number {
    const id = this.id();
    this.router.addPolygon(id, layers, net, pts);
    this.obstacles.push({ id, net, layers, kind: 'poly', pts: [...pts], r: 0 });
    return id;
  }

  /** Makes a result real, in the router and in the list. */
  commit(result: RouteResult): void {
    this.router.commit(result);
    for (const line of result.lines) {
      const at = this.obstacles.findIndex(o => o.id === line.id);
      const o: Obstacle = { id: line.id, net: line.net, layers: line.layers, kind: 'track', pts: [...line.points], r: line.width / 2 };
      if (at >= 0) this.obstacles[at] = o;
      else this.obstacles.push(o);
    }
  }

  /**
   * The smallest amount by which a result breaks the clearance, by brute force: 0 or less is clean. Every segment of every line is
   * checked against every obstacle the result does not replace and against the other lines.
   */
  worstViolation(result: RouteResult): number {
    const replaced = new Set(result.lines.map(l => l.id));
    let worst = -Infinity;
    for (const line of result.lines) {
      const r = line.width / 2;
      for (let s = 0; s + 3 < line.points.length; s += 2) {
        const [ax, ay, bx, by] = [line.points[s], line.points[s + 1], line.points[s + 2], line.points[s + 3]];
        const lo = [Math.min(ax, bx) - r - this.clearance - 3, Math.min(ay, by) - r - this.clearance - 3];
        const hi = [Math.max(ax, bx) + r + this.clearance + 3, Math.max(ay, by) + r + this.clearance + 3];
        for (const o of this.obstacles) {
          if (replaced.has(o.id) || (o.net !== 0 && o.net === line.net) || (o.layers & line.layers) === 0) continue;
          if (!overlaps(o, lo, hi)) continue;
          worst = Math.max(worst, this.clearance + r + o.r - distanceTo(o, ax, ay, bx, by));
        }
      }
    }
    for (let i = 0; i < result.lines.length; i++) {
      for (let j = i + 1; j < result.lines.length; j++) {
        const a = result.lines[i];
        const b = result.lines[j];
        if ((a.net !== 0 && a.net === b.net) || (a.layers & b.layers) === 0) continue;
        for (let s = 0; s + 3 < a.points.length; s += 2) {
          for (let t = 0; t + 3 < b.points.length; t += 2) {
            const d = segSeg(a.points[s], a.points[s + 1], a.points[s + 2], a.points[s + 3], b.points[t], b.points[t + 1], b.points[t + 2], b.points[t + 3]);
            worst = Math.max(worst, this.clearance + a.width / 2 + b.width / 2 - d);
          }
        }
      }
    }
    return worst;
  }
}

function overlaps(o: Obstacle, lo: number[], hi: number[]): boolean {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < o.pts.length; i += 2) {
    minX = Math.min(minX, o.pts[i]);
    maxX = Math.max(maxX, o.pts[i]);
    minY = Math.min(minY, o.pts[i + 1]);
    maxY = Math.max(maxY, o.pts[i + 1]);
  }
  return maxX + o.r >= lo[0] && minX - o.r <= hi[0] && maxY + o.r >= lo[1] && minY - o.r <= hi[1];
}

function pointSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

export function segSeg(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const d1 = cross(cx, cy, dx, dy, ax, ay);
  const d2 = cross(cx, cy, dx, dy, bx, by);
  const d3 = cross(ax, ay, bx, by, cx, cy);
  const d4 = cross(ax, ay, bx, by, dx, dy);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(pointSeg(ax, ay, cx, cy, dx, dy), pointSeg(bx, by, cx, cy, dx, dy), pointSeg(cx, cy, ax, ay, bx, by), pointSeg(dx, dy, ax, ay, bx, by));
}

function inside(poly: number[], x: number, y: number): boolean {
  let result = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi, xj, yj] = [poly[2 * i], poly[2 * i + 1], poly[2 * j], poly[2 * j + 1]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
  }
  return result;
}

/** The distance from segment a-b to an obstacle's centre line or outline. */
function distanceTo(o: Obstacle, ax: number, ay: number, bx: number, by: number): number {
  if (o.kind === 'poly') {
    if (inside(o.pts, ax, ay) || inside(o.pts, bx, by)) return 0;
    let best = Infinity;
    const n = o.pts.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      best = Math.min(best, segSeg(ax, ay, bx, by, o.pts[2 * i], o.pts[2 * i + 1], o.pts[2 * j], o.pts[2 * j + 1]));
    }
    return best;
  }
  let best = Infinity;
  for (let i = 0; i + 3 < o.pts.length; i += 2) best = Math.min(best, segSeg(ax, ay, bx, by, o.pts[i], o.pts[i + 1], o.pts[i + 2], o.pts[i + 3]));
  return best;
}

/** A repeatable random number in [0, 1). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Board {
  scene: RouterScene;
  /** The bus tracks, top to bottom (each three segments, so the middle one can be dragged). */
  bus: number[];
  /** The fan-out stubs. */
  stubs: number[];
  obstacles: number;
}

/**
 * A QFN-48 (7 x 7 mm body, 0.5 mm pitch, pads 0.25 x 0.8, 12 a side) with a stub of 0.2 mm track on each pad, a bus of 16 parallel
 * tracks (0.2 mm wide on a 0.4 mm pitch, so exactly the clearance apart) above it, and round filler pads round them to `target`
 * obstacles in all.
 */
export function buildBoard(target = 5000, seed = 7): Board {
  const scene = new RouterScene(0.2, 1.0);
  const stubs: number[] = [];
  let net = 100;
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < 12; k++) {
      const along = -2.75 + 0.5 * k;
      // The pad's centre and its extent: top (y > 0), right, bottom, left.
      const [cx, cy, w, h, ox, oy] = [
        [along, 3.4, 0.25, 0.8, 0, 1],
        [3.4, along, 0.8, 0.25, 1, 0],
        [along, -3.4, 0.25, 0.8, 0, -1],
        [-3.4, along, 0.8, 0.25, -1, 0],
      ][side];
      net++;
      scene.polygon(net, [cx - w / 2, cy - h / 2, cx + w / 2, cy - h / 2, cx + w / 2, cy + h / 2, cx - w / 2, cy + h / 2]);
      // The stub leaves the pad's outer end and runs 1.4 mm out.
      const sx = cx + (ox * h) / 2;
      const sy = cy + (oy * h) / 2;
      // The pad's outer end is where its long side ends: for a top pad that is y = 3.8.
      stubs.push(scene.track(net, 0.2, [ox === 0 ? cx : sx, oy === 0 ? cy : sy, ox === 0 ? cx : sx + ox * 1.4, oy === 0 ? cy : sy + oy * 1.4]));
    }
  }
  scene.polygon(1, [-2.5, -2.5, 2.5, -2.5, 2.5, 2.5, -2.5, 2.5]);
  const bus: number[] = [];
  for (let k = 0; k < 16; k++) {
    const y = 7 + 0.4 * k;
    bus.push(scene.track(200 + k, 0.2, [-25, y, -5, y, 5, y, 25, y]));
  }
  // Fillers on a jittered lattice outside the active area, so the grid holds about `target` obstacles.
  const rnd = random(seed);
  const have = scene.obstacles.length;
  const pitch = Math.sqrt((120 * 120) / Math.max(1, target - have)) * 0.97;
  for (let x = -60; x < 60 && scene.obstacles.length < target; x += pitch) {
    for (let y = -55; y < 65 && scene.obstacles.length < target; y += pitch) {
      const px = x + (rnd() - 0.5) * pitch * 0.5;
      const py = y + (rnd() - 0.5) * pitch * 0.5;
      if (px > -30 && px < 30 && py > -14 && py < 26) continue;
      scene.capsule(500 + Math.floor(rnd() * 400), px, py, px, py, 0.25 + rnd() * 0.15);
    }
  }
  return { scene, bus, stubs, obstacles: scene.obstacles.length };
}

export interface RouterBenchRow {
  case: string;
  moves: number;
  ms: Percentiles;
  ok: number;
  shoved: number;
  failedOver: number;
  /** Results that stopped short of the cursor because a shove could not go further (clean, but incomplete). */
  limited: number;
  incomplete: number;
  notOk: number;
  violations: number;
  nonOctilinear: number;
  worstPushes: number;
  worstDetours: number;
  failures: Record<string, number>;
}

function octilinearLine(points: number[]): boolean {
  for (let i = 0; i + 3 < points.length; i += 2) {
    const dx = Math.abs(points[i + 2] - points[i]);
    const dy = Math.abs(points[i + 3] - points[i + 1]);
    if (dx > 1e-6 && dy > 1e-6 && Math.abs(dx - dy) > 1e-6) return false;
  }
  return true;
}

/** Runs a list of pointer moves and reports the time of each, and every case that misbehaved. */
function measure(name: string, board: Board, moves: Array<() => RouteResult>): RouterBenchRow {
  const times: number[] = [];
  const row: RouterBenchRow = {
    case: name, moves: moves.length, ms: { p50: 0, p95: 0, max: 0 }, ok: 0, shoved: 0, failedOver: 0, limited: 0, incomplete: 0, notOk: 0,
    violations: 0, nonOctilinear: 0, worstPushes: 0, worstDetours: 0, failures: {},
  };
  for (const move of moves) {
    const t0 = performance.now();
    const result = move();
    times.push(performance.now() - t0);
    if (result.failure) row.failures[result.failure] = (row.failures[result.failure] ?? 0) + 1;
    row.worstPushes = Math.max(row.worstPushes, result.pushes);
    row.worstDetours = Math.max(row.worstDetours, result.detours);
    if (!result.ok) {
      row.notOk++;
      continue;
    }
    row.ok++;
    if (result.shoved) row.shoved++;
    if (result.limited) row.limited++;
    else if (result.failure) row.failedOver++;
    if (!result.complete) row.incomplete++;
    if (board.scene.worstViolation(result) > 1e-4) row.violations++;
    if (result.lines.some(l => !octilinearLine(l.points) && l.id !== 0 && board.scene.obstacles.some(o => o.id === l.id && octilinearLine(o.pts)))) row.nonOctilinear++;
  }
  row.ms = percentiles(times);
  return row;
}

/** The cursor positions along a polyline, `step` mm apart. */
function along(path: number[], step: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i + 3 < path.length; i += 2) {
    const len = Math.hypot(path[i + 2] - path[i], path[i + 3] - path[i + 1]);
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) out.push([path[i] + ((path[i + 2] - path[i]) * k) / n, path[i + 1] + ((path[i + 3] - path[i + 1]) * k) / n]);
  }
  out.push([path[path.length - 2], path[path.length - 1]]);
  return out;
}

/** S6: pointer moves in walkaround and shove mode along paths through the bus and the fan-out, and segment drags. */
export function benchRouter(target = 5000, only = ''): { board: { obstacles: number; buildMs: number }; rows: RouterBenchRow[] } {
  const t0 = performance.now();
  const board = buildBoard(target);
  const buildMs = performance.now() - t0;
  const router = board.scene.router;
  const rows: RouterBenchRow[] = [];
  const paths: Record<string, number[]> = {
    // Up into the bus from below it, above the QFN's top fan-out, then on along it.
    'through the bus': [-1.25, 6, -1.25, 9, 3, 11, 8, 10],
    // A short push into the bus, then along it.
    'nudge the bus': [-1.25, 6, -1.25, 8.1, 4, 8.1],
    // Round the QFN's left fan-out, in from the left.
    'into the left fan-out': [-14, -6, -9, -3, -5, -0.4],
    // A diagonal sweep across the right-hand fan-out.
    'across the right fan-out': [14, 5.5, 8, 5, 6.2, 1, 6.2, -3],
  };
  const starts: Record<string, [number, number]> = { 'nudge the bus': [-1.25, 6], 'through the bus': [-1.25, 6], 'into the left fan-out': [-14, -6], 'across the right fan-out': [14, 5.5] };
  for (const mode of ['walkaround', 'shove']) {
    for (const [name, path] of Object.entries(paths)) {
      if (only && !(mode + ': ' + name).includes(only)) continue;
      const [sx, sy] = starts[name];
      const moves = along(path, 0.05).map(([cx, cy], k) => () => router.route(9000, TOP, 999, 0.2, sx, sy, cx, cy, mode === 'shove', k % 2 === 0));
      rows.push(measure(`${mode}: ${name}`, board, moves));
    }
  }
  // Drags: the middle segment of bus tracks, to and fro.
  for (const mode of ['walkaround', 'shove']) {
    const moves: Array<() => RouteResult> = [];
    for (const k of [3, 8, 12]) {
      for (let i = 0; i <= 40; i++) {
        const offset = -1.4 + 0.07 * i;
        moves.push(() => router.dragSegment(board.bus[k], 1, offset, mode === 'shove'));
      }
    }
    if (!only || (mode + ': drag a bus segment').includes(only)) rows.push(measure(`${mode}: drag a bus segment`, board, moves));
  }
  return { board: { obstacles: board.obstacles, buildMs }, rows };
}
