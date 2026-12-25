import { along, beside, circleThrough, lineThrough, placeAt, type Fitted, type Place } from './fit';
import { surfaceOf, type Points } from './surface';

// The straight lines and arcs in the points of a thin strip (docs/mercator_3d_views_PRD.md D48). Each point knows the direction of the points round it.
// Lines and circles are tried through one or two of them; the one with the longest unbroken row of points wins, is fitted to them, and takes them out.

/** A line or an arc that the points show. It never goes over a gap: a door stays open. All lengths in metres. */
export interface FoundShape {
  readonly kind: 'line' | 'arc';
  readonly from: Place;
  readonly to: Place;
  /** Of an arc, which goes counterclockwise from `from` to `to`. One that is whole ends where it begins. */
  readonly arc?: { readonly center: Place; readonly radius: number; readonly start: number; readonly sweep: number };
  readonly length: number;
  /** How many points it is laid through, and how far they are from it (the root of the mean square). */
  readonly points: number;
  readonly rms: number;
  /** How much of its length has points, from 0 to 1. */
  readonly covered: number;
  /** Few points, a poor fit, or a short piece that touches nothing longer, as leaves give: to be looked at. */
  readonly doubtful: boolean;
}

export interface FindOptions {
  /** The shortest piece, in metres. */
  readonly shortest?: number;
  /** For which places are tried: the same number gives the same lines. */
  readonly seed?: number;
  readonly signal?: { readonly aborted: boolean };
}

/** The least break that ends a piece; where the points are further apart, it is longer. */
const GAP = 0.06;
const LEAST_POINTS = 14;
/** A shorter piece is only sure when it meets a longer one. */
const SHORT = 0.5;
const LINES = 70;
const CIRCLES = 110;

interface Run {
  /** How far along the shape, and which point. */
  readonly on: readonly (readonly [number, number])[];
  readonly from: number;
  readonly to: number;
}

/** What is found, the longest row of points first. */
export function findShapes(points: Points, options: FindOptions = {}): FoundShape[] {
  const steps = finding(points, options);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/** The same in small steps, each of which gives the part that is done, for who has to do something else between them. */
export function* finding(points: Points, options: FindOptions = {}): Generator<number, FoundShape[]> {
  // Half of it for the surface of each point, and half for the lines.
  const surfaces = surfaceOf(points);
  let surface = surfaces.next();
  while (surface.done !== true) {
    yield surface.value / 2;
    if (options.signal?.aborted === true) return [];
    surface = surfaces.next();
  }
  const { places, normals, spacing, rough } = surface.value;
  const shortest = options.shortest ?? 0.1;
  const random = randomOf(options.seed ?? 1);
  const wide = Math.max(0.004, 2.8 * rough);
  const free = new Uint8Array(places.length).fill(1);
  let left = places.flatMap((_, i) => (normals[i] === null ? [] : [i]));
  const all = Math.max(1, left.length);
  const found: { readonly shape: Fitted; readonly run: Run }[] = [];

  const runOn = (shape: Fitted): Run | null => {
    const near: [number, number][] = [];
    for (const i of left) {
      if (Math.abs(beside(shape, places[i])) > wide) continue;
      const [nx, ny] = normals[i]!;
      const [ox, oy] = shape.kind === 'line' ? [-shape.d[1], shape.d[0]] : [(places[i][0] - shape.c[0]) / shape.r, (places[i][1] - shape.c[1]) / shape.r];
      if (Math.abs(nx * ox + ny * oy) >= 0.85) near.push([along(shape, places[i]), i]);
    }
    return longest(shape, near, spacing);
  };

  while (left.length >= LEAST_POINTS) {
    yield 1 - left.length / all / 2;
    if (options.signal?.aborted === true) break;
    const pick = (): number => left[Math.floor(random() * left.length)];
    let best: { readonly shape: Fitted; readonly run: Run } | null = null;
    const attempt = (shape: Fitted): void => {
      const run = runOn(shape);
      if (run !== null && (best === null || run.on.length > best.run.on.length)) best = { shape, run };
    };
    for (let i = 0; i < LINES; i++) {
      const at = pick();
      const [nx, ny] = normals[at]!;
      attempt({ kind: 'line', c: places[at], d: [ny, -nx], rms: 0 });
    }
    for (let i = 0; i < CIRCLES; i++) {
      const circle = circleBy(places, normals, pick(), pick(), wide);
      if (circle !== null) attempt(circle);
    }
    if (best === null) break;
    const { shape, run } = settled(best, places, runOn);
    if (run.on.length < LEAST_POINTS) break;
    const taken = pointsBeside(shape, run, left, places, 1.4 * wide);
    const lone = standsAlone(shape, run, free, places, wide);
    for (const i of taken) free[i] = 0;
    // What a heap of leaves gives goes too, or it would be found again.
    left = left.filter((i) => free[i] === 1);
    if (taken.length === 0) break;
    if (lone && run.to - run.from >= shortest) found.push({ shape, run });
  }
  return withCorners(joined(found, places, wide), places, spacing, rough);
}

/** Pieces of one line with less than this between them are one: thinner than any opening. */
const APART = 0.12;

function joined(found: readonly { readonly shape: Fitted; readonly run: Run }[], places: readonly Place[], wide: number) {
  const pieces = [...found];
  for (let i = 0; i < pieces.length; i++)
    for (let j = pieces.length - 1; j > i; j--) {
      const [p, q] = [pieces[i], pieces[j]];
      if (p.shape.kind !== 'line' || q.shape.kind !== 'line' || Math.abs(p.shape.d[0] * q.shape.d[1] - p.shape.d[1] * q.shape.d[0]) > 0.02) continue;
      const ends = [placeAt(q.shape, q.run.from), placeAt(q.shape, q.run.to)];
      const far = ends.map((end) => along(p.shape, end));
      if (Math.max(...far) < p.run.from - APART || Math.min(...far) > p.run.to + APART || ends.some((end) => Math.abs(beside(p.shape, end)) > wide)) continue;
      const own = [...p.run.on, ...q.run.on].map(([, k]) => k);
      const shape = lineThrough(own.map((k) => places[k]));
      if (shape === null) continue;
      const on = own.map((k): [number, number] => [along(shape, places[k]), k]).sort((a, b) => a[0] - b[0]);
      pieces[i] = { shape, run: { on, from: on[0][0], to: on[on.length - 1][0] } };
      pieces.splice(j, 1);
      // It is longer now, so those that were too far can be near.
      j = pieces.length;
    }
  return pieces;
}

/** Fitted to its own points, again and again, because it then has others. An arc has to be clearly better than a line: a circle fits any line. */
function settled(start: { readonly shape: Fitted; readonly run: Run }, places: readonly Place[], runOn: (shape: Fitted) => Run | null) {
  const settle = (from: { readonly shape: Fitted; readonly run: Run }) => {
    let now = from;
    for (let i = 0; i < 4; i++) {
      const mine = now.run.on.map(([, k]) => places[k]);
      const shape = now.shape.kind === 'line' ? lineThrough(mine) : circleThrough(mine, now.shape);
      const run = shape === null ? null : runOn(shape);
      if (shape === null || run === null || run.on.length < 0.9 * now.run.on.length) break;
      now = { shape, run };
    }
    return now;
  };
  const best = settle(start);
  if (best.shape.kind === 'line') return best;
  const mine = best.run.on.map(([, k]) => places[k]);
  const line = lineThrough(mine);
  const run = line === null ? null : runOn(line);
  if (line === null || run === null) return best;
  const straight = settle({ shape: line, run });
  // Within its row, or nearly as long a row, a line is the plainer answer.
  const bow = best.shape.r * (1 - Math.cos(Math.min(Math.PI, (best.run.to - best.run.from) / (2 * best.shape.r))));
  const clear = bow > 6 * best.shape.rms && line.rms > 1.6 * best.shape.rms && straight.run.on.length < 0.85 * best.run.on.length;
  return clear ? best : straight;
}

/** The circle whose centre is where the directions of two points cross. */
function circleBy(places: readonly Place[], normals: readonly (Place | null)[], a: number, b: number, wide: number): Fitted | null {
  const [p, q, n, m] = [places[a], places[b], normals[a]!, normals[b]!];
  const apart = Math.hypot(p[0] - q[0], p[1] - q[1]);
  const cross = n[0] * m[1] - n[1] * m[0];
  if (apart < 0.05 || apart > 4 || Math.abs(cross) < 0.1) return null;
  const t = ((q[0] - p[0]) * m[1] - (q[1] - p[1]) * m[0]) / cross;
  const c: Place = [p[0] + n[0] * t, p[1] + n[1] * t];
  const [r, other] = [Math.abs(t), Math.hypot(q[0] - c[0], q[1] - c[1])];
  return r > 0.04 && r < 30 && Math.abs(r - other) < 0.05 * r + wide ? { kind: 'arc', c, r: (r + other) / 2, rms: 0 } : null;
}

/** The longest row of points without a break. */
function longest(shape: Fitted, near: [number, number][], spacing: Float64Array): Run | null {
  if (near.length < LEAST_POINTS) return null;
  near.sort((a, b) => a[0] - b[0]);
  // A circle has no first point: it starts after its widest gap.
  if (shape.kind === 'arc') {
    const round = 2 * Math.PI * shape.r;
    let [at, widest] = [0, near[0][0] + round - near[near.length - 1][0]];
    for (let i = 1; i < near.length; i++) {
      if (near[i][0] - near[i - 1][0] <= widest) continue;
      widest = near[i][0] - near[i - 1][0];
      at = i;
    }
    near.push(...near.splice(0, at).map(([far, i]): [number, number] => [far + round, i]));
  }
  let [best, begin] = [[0, 0], 0];
  for (let i = 1; i <= near.length; i++) {
    if (i < near.length && near[i][0] - near[i - 1][0] <= Math.max(GAP, 5 * Math.max(spacing[near[i][1]], spacing[near[i - 1][1]]))) continue;
    if (i - begin > best[1] - best[0]) best = [begin, i];
    begin = i;
  }
  const on = near.slice(...best);
  return on.length < LEAST_POINTS ? null : { on, from: on[0][0], to: on[on.length - 1][0] };
}

function pointsBeside(shape: Fitted, run: Run, among: readonly number[], places: readonly Place[], wide: number): number[] {
  return among.filter((i) => {
    if (Math.abs(beside(shape, places[i])) > wide) return false;
    const far = along(shape, places[i]);
    const at = shape.kind === 'arc' && far < run.from - 0.01 ? far + 2 * Math.PI * shape.r : far;
    return at >= run.from - 0.01 && at <= run.to + 0.01;
  });
}

/** Whether its points lie on it rather than all round it. Beside a wall it is empty on at least one side; in a plant it is as full there. A short piece needs more. */
function standsAlone(shape: Fitted, run: Run, free: Uint8Array, places: readonly Place[], wide: number): boolean {
  let [on, left, right] = [0, 0, 0];
  for (let i = 0; i < places.length; i++) {
    if (free[i] === 0) continue;
    const off = beside(shape, places[i]);
    if (Math.abs(off) > 5 * wide) continue;
    const far = along(shape, places[i]);
    const at = shape.kind === 'arc' && far < run.from ? far + 2 * Math.PI * shape.r : far;
    if (at < run.from || at > run.to) continue;
    if (Math.abs(off) <= wide) on++;
    else if (Math.abs(off) >= 2 * wide) off > 0 ? left++ : right++;
  }
  // Each side strip is 1.5 times as wide as the shape's own.
  const crowd = (left + right) / 3;
  const long = run.to - run.from;
  return on > (long < 0.3 ? 6 : long < 0.8 ? 4 : 2.5) * crowd;
}

/** Straight lines whose ends come near each other get the corner where they cross. */
function withCorners(found: readonly { readonly shape: Fitted; readonly run: Run }[], places: readonly Place[], spacing: Float64Array, rough: number): FoundShape[] {
  const ends = found.map(({ shape, run }) => [placeAt(shape, run.from), placeAt(shape, run.to)]);
  for (let i = 0; i < found.length; i++)
    for (let j = i + 1; j < found.length; j++) {
      const [p, q] = [found[i].shape, found[j].shape];
      if (p.kind !== 'line' || q.kind !== 'line') continue;
      const cross = p.d[0] * q.d[1] - p.d[1] * q.d[0];
      if (Math.abs(cross) < 0.3) continue;
      const t = ((q.c[0] - p.c[0]) * q.d[1] - (q.c[1] - p.c[1]) * q.d[0]) / cross;
      const at = placeAt(p, t);
      const close = (k: number, end: number): boolean => Math.hypot(ends[k][end][0] - at[0], ends[k][end][1] - at[1]) < 0.08;
      for (const e of [0, 1]) for (const f of [0, 1]) if (close(i, e) && close(j, f)) ends[i][e] = ends[j][f] = at;
    }
  const long = found.map(({ run }) => run.to - run.from);
  const touches = (i: number): boolean =>
    found.some((_, j) => j !== i && long[j] >= SHORT && ends[i].some((p) => ends[j].some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.1)));
  return found.map(({ shape, run }, i): FoundShape => {
    const own = run.on.map(([, k]) => k);
    const rms = Math.sqrt(own.reduce((sum, k) => sum + beside(shape, places[k]) ** 2, 0) / own.length);
    let bare = 0;
    for (let k = 1; k < run.on.length; k++) bare += Math.max(0, run.on[k][0] - run.on[k - 1][0] - 4 * spacing[run.on[k][1]]);
    const covered = 1 - bare / Math.max(1e-9, run.to - run.from);
    const poor = own.length < 30 || covered < 0.7 || rms > 1.8 * Math.max(rough, 0.002);
    const [from, to] = ends[i];
    const loose = long[i] < SHORT && !touches(i);
    const said = { points: own.length, rms, covered };
    if (shape.kind === 'line') return { kind: 'line', from, to, length: Math.hypot(to[0] - from[0], to[1] - from[1]), ...said, doubtful: poor || loose };
    const round = 2 * Math.PI * shape.r;
    // Whole, when what is left open is no more than a gap.
    const whole = round - (run.to - run.from) < Math.max(GAP, 0.02 * round);
    const start = run.from / shape.r;
    const sweep = whole ? 2 * Math.PI : (run.to - run.from) / shape.r;
    return { kind: 'arc', from, to: whole ? from : to, arc: { center: shape.c, radius: shape.r, start, sweep }, length: sweep * shape.r, ...said, doubtful: poor || (loose && !whole) };
  });
}

/** The same row of numbers every time (Lehmer's). */
export function randomOf(seed: number): () => number {
  let state = Math.max(1, Math.floor(seed) % 2_147_483_647);
  return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
}
