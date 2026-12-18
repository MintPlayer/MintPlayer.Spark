import { BoxGrid, segmentBox, type Box } from './box-index';
import { arcOf, arcSegment, GEOMETRY_TOLERANCE, pointAt, polylineOf, reverseSegment, segmentLength, segmentsOf, subSegment, tangentAt, type Polyline, type Segment } from './curves';
import { add, angleOf, cross, distance, dot, normalizeAngle, perp, scale, sub, TAU, type Vec2 } from './geometry';
import { intersectSegments } from './intersect';

// Closed shapes joined, subtracted and intersected (docs/mercator_command_ui_PRD.md D38). Lines stay lines and arcs stay arcs, so a round
// corner is still one arc afterwards, and an outline can go on to the fab as it was drawn.
//
// One rule decides everything. Every edge is cut where shapes meet, and a piece belongs to the result's edge when the result lies on exactly
// one side of it. Shared edges, touching corners, holes and a shape that crosses itself need no cases of their own.

/** `union`: what lies in any of the shapes. `subtract`: that, without what lies in the tools. `intersect`: what lies in all of them. */
export type CombineHow = 'union' | 'subtract' | 'intersect';

/** One closed edge of the result: counter-clockwise around it, clockwise around a hole. */
export interface CombinedShape {
  readonly polyline: Polyline;
  /** The shape this one goes on from: the first of `shapes` that the result lies in along this edge. */
  readonly from: number;
  /** It is that shape, as it was. */
  readonly same: boolean;
}

/** How close two ends are when they are one place: the meeting points of two shapes are computed on each of them. */
const NODE_TOLERANCE = GEOMETRY_TOLERANCE * 10;

/** A stretch of one segment between two cuts. */
interface Piece {
  readonly segment: Segment;
  /** The segment of its shape that it is a part of. */
  readonly source: number;
}

/** Consecutive pieces of one shape that nothing else meets between their ends, so the result lies on the same side of all of them. */
interface Run {
  readonly shape: number;
  readonly pieces: readonly Piece[];
  /** The places it starts and ends at; -1 for a whole shape that nothing meets. */
  readonly start: number;
  readonly end: number;
  readonly from: number;
}

/**
 * The shapes joined, subtracted or intersected. Every polyline is a closed shape, filled: a hole drawn as a shape of its own is filled too.
 * Empty when nothing is left. Null when the edges found do not close, which must never pass for a result.
 */
export function combineShapes(how: CombineHow, shapes: readonly Polyline[], tools: readonly Polyline[] = [], tolerance = GEOMETRY_TOLERANCE): CombinedShape[] | null {
  const all = [...shapes, ...tools].map((shape) => segmentsOf(shape.vertices, true).filter((s) => segmentLength(s) > tolerance));
  const boxes = all.map(boxAround);
  const within = (p: Vec2): boolean[] => all.map((segments, i) => inBox(p, boxes[i]) && windingOf(segments, p) !== 0);
  const inResult = (inside: readonly boolean[]): boolean => {
    const own = inside.slice(0, shapes.length);
    if (how === 'intersect') return own.every(Boolean);
    return own.some(Boolean) && !(how === 'subtract' && inside.slice(shapes.length).some(Boolean));
  };

  const places = new Places(NODE_TOLERANCE);
  const runs: Run[] = [];
  for (const [shape, stretches] of cutAtMeetings(all, places, tolerance).entries()) {
    for (const stretch of stretches) {
      // The longest piece says it best: its middle is the farthest from any corner.
      const longest = stretch.pieces.reduce((best, piece) => (segmentLength(piece.segment) > segmentLength(best.segment) ? piece : best)).segment;
      const middle = pointAt(longest, 0.5);
      const aside = scale(perp(tangentAt(longest, 0.5)), Math.max(2 * tolerance, Math.min(NODE_TOLERANCE, segmentLength(longest) / 4)));
      const left = within(add(middle, aside));
      const right = within(sub(middle, aside));
      if (inResult(left) === inResult(right)) continue;
      const ahead = inResult(left);
      const from = Math.max(0, (ahead ? left : right).indexOf(true));
      runs.push(ahead ? { shape, from, ...stretch } : { shape, from, ...reversed(stretch) });
    }
  }
  return closed(once(runs, tolerance), shapes.length, tolerance);
}

/** Each shape's edge in stretches, cut at every place where it meets another edge. */
function cutAtMeetings(all: readonly Segment[][], places: Places, tolerance: number): Pick<Run, 'pieces' | 'start' | 'end'>[][] {
  const edges = all.flatMap((segments, shape) => segments.map((segment, index) => ({ segment, shape, index, cuts: [] as number[] })));
  // The shapes' own corners first: a meeting at a corner is that corner, to the last digit.
  for (const edge of edges) places.at(edge.segment.a);
  // Two segments of a shape meet at the corner between them: that is no meeting.
  const isCorner = (a: (typeof edges)[number], t1: number, b: (typeof edges)[number], t2: number): boolean =>
    a.shape === b.shape && (a.index + 1) % all[a.shape].length === b.index && (1 - t1) * segmentLength(a.segment) <= NODE_TOLERANCE && t2 * segmentLength(b.segment) <= NODE_TOLERANCE;
  new BoxGrid(edges.map((edge) => segmentBox(edge.segment)), tolerance).pairs((i, j) => {
    const [first, second] = [edges[i], edges[j]];
    const { points, overlaps } = intersectSegments(first.segment, second.segment, tolerance);
    for (const { t1, t2 } of points) {
      if (isCorner(first, t1, second, t2) || isCorner(second, t2, first, t1)) continue;
      first.cuts.push(t1);
      second.cuts.push(t2);
    }
    for (const { t1, t2 } of overlaps) {
      first.cuts.push(...t1);
      second.cuts.push(...t2);
    }
  });

  let next = 0;
  return all.map((segments) => {
    const pieces: (Piece & { readonly cutBefore: boolean })[] = [];
    let cut = false;
    for (let index = 0; index < segments.length; index++) {
      const { segment, cuts } = edges[next++];
      const length = segmentLength(segment);
      let from = 0;
      for (const t of cuts.sort((a, b) => a - b)) {
        if (t * length <= NODE_TOLERANCE) cut = true;
        else if ((t - from) * length > NODE_TOLERANCE && (1 - t) * length > NODE_TOLERANCE) {
          pieces.push({ segment: subSegment(segment, from, t), source: index, cutBefore: cut });
          cut = true;
          from = t;
        }
      }
      pieces.push({ segment: from === 0 ? segment : subSegment(segment, from, 1), source: index, cutBefore: cut });
      cut = cuts.some((t) => (1 - t) * length <= NODE_TOLERANCE);
    }
    if (pieces.length === 0) return [];
    if (cut) pieces[0] = { ...pieces[0], cutBefore: true };
    const first = pieces.findIndex((piece) => piece.cutBefore);
    if (first < 0) return [{ pieces, start: -1, end: -1 }];
    const stretches: Piece[][] = [];
    for (const piece of [...pieces.slice(first), ...pieces.slice(0, first)]) {
      if (piece.cutBefore) stretches.push([]);
      stretches[stretches.length - 1].push(piece);
    }
    return stretches.map((stretch) => {
      const [start, end] = [places.at(stretch[0].segment.a), places.at(stretch[stretch.length - 1].segment.b)];
      // Both shapes' stretches end at the very same place, so the result has no hair's breadth between them.
      stretch[0] = { ...stretch[0], segment: { ...stretch[0].segment, a: places.points[start] } };
      const last = stretch.length - 1;
      stretch[last] = { ...stretch[last], segment: { ...stretch[last].segment, b: places.points[end] } };
      return { pieces: stretch, start, end };
    });
  });
}

const reversed = ({ pieces, start, end }: Pick<Run, 'pieces' | 'start' | 'end'>): Pick<Run, 'pieces' | 'start' | 'end'> => ({
  pieces: pieces.map((piece) => ({ ...piece, segment: reverseSegment(piece.segment) })).reverse(),
  start: end,
  end: start,
});

/** The runs without the second of two that lie on each other: an edge two shapes share is in the result once. */
function once(runs: readonly Run[], tolerance: number): Run[] {
  const middleOf = (run: Run): Vec2 => pointAt(run.pieces[Math.floor(run.pieces.length / 2)].segment, 0.5);
  const kept = new Map<string, Run[]>();
  const alone: Run[] = [];
  for (const run of runs) {
    if (run.start < 0) {
      // A shape drawn twice never gets here: its two edges overlap, so they are cut.
      alone.push(run);
      continue;
    }
    const key = `${run.start}:${run.end}`;
    const alike = kept.get(key) ?? [];
    const double = alike.findIndex((other) => distance(middleOf(other), middleOf(run)) <= 10 * tolerance);
    if (double < 0) alike.push(run);
    else if (run.from < alike[double].from) alike[double] = run;
    kept.set(key, alike);
  }
  return [...alone, ...[...kept.values()].flat()];
}

/** The runs chained into closed edges; null when one does not close. */
function closed(runs: readonly Run[], own: number, tolerance: number): CombinedShape[] | null {
  const leaving = new Map<number, Run[]>();
  const arriving = new Map<number, number>();
  const out: CombinedShape[] = [];
  for (const run of runs) {
    if (run.start < 0) {
      out.push({ polyline: polylineOf(run.pieces.map((piece) => piece.segment), true), from: run.from, same: run.shape < own && run.shape === run.from });
      continue;
    }
    leaving.set(run.start, [...(leaving.get(run.start) ?? []), run]);
    arriving.set(run.end, (arriving.get(run.end) ?? 0) + 1);
  }
  for (const [place, count] of arriving) if ((leaving.get(place)?.length ?? 0) !== count) return null;

  const used = new Set<Run>();
  for (const first of runs) {
    if (first.start < 0 || used.has(first)) continue;
    const loop: Run[] = [];
    let run: Run | null = first;
    do {
      used.add(run);
      loop.push(run);
      run = following(run, (leaving.get(run.end) ?? []).filter((next) => !used.has(next) || next === first));
      if (run === null) return null;
    } while (run !== first);
    const polyline = polylineOf(straightenedOut(loop), true);
    // Two edges a hair apart can leave a sliver of nothing between them.
    if (polyline.vertices.length < 2 || isSliver(polyline, tolerance)) continue;
    out.push({ polyline, from: Math.min(...loop.map((part) => part.from)), same: false });
  }
  return out;
}

/** The run that goes on after `run`: the sharpest turn to the left, so shapes that touch in one corner stay two shapes. */
function following(run: Run, candidates: readonly Run[]): Run | null {
  if (candidates.length <= 1) return candidates[0] ?? null;
  const back = reverseSegment(run.pieces[run.pieces.length - 1].segment);
  const ahead = candidates.map((candidate) => candidate.pieces[0].segment);
  // Seen a little way along, so a line and the arc it runs into are told apart.
  const reach = Math.min(segmentLength(back), ...ahead.map((s) => segmentLength(s))) / 2;
  const direction = (s: Segment): number => angleOf(sub(pointAt(s, reach / segmentLength(s)), s.a));
  const from = direction(back);
  let best: Run | null = null;
  let least = Infinity;
  ahead.forEach((segment, i) => {
    const turn = normalizeAngle(from - direction(segment)) || TAU;
    if (turn < least) {
      least = turn;
      best = candidates[i];
    }
  });
  return best;
}

/**
 * A loop's segments, with one segment where two run on into each other. A corner on a straight side that one shape had itself stays; on an
 * arc it goes, because a circle's two halves meet at places nobody drew.
 */
function straightenedOut(loop: readonly Run[]): Segment[] {
  const pieces = loop.flatMap((run) => run.pieces.map((piece) => ({ ...piece, shape: run.shape })));
  const out: typeof pieces = [];
  const joined = (a: (typeof pieces)[number], b: (typeof pieces)[number]): Segment | null => (a.shape === b.shape && a.source !== b.source && a.segment.bulge === 0 ? null : oneSegment(a.segment, b.segment));
  for (const piece of pieces) {
    const last = out[out.length - 1];
    const one = last === undefined ? null : joined(last, piece);
    if (one === null) out.push(piece);
    else out[out.length - 1] = { ...last, segment: one };
  }
  if (out.length > 2) {
    const one = joined(out[out.length - 1], out[0]);
    if (one !== null) out.splice(0, out.length, { ...out[out.length - 1], segment: one }, ...out.slice(1, -1));
  }
  return out.map((piece) => piece.segment);
}

/** Two segments as one, when they are one line or lie on one circle; null otherwise. */
function oneSegment(a: Segment, b: Segment): Segment | null {
  const [first, second] = [arcOf(a), arcOf(b)];
  if (first === null && second === null) {
    const [u, v] = [sub(a.b, a.a), sub(b.b, a.a)];
    return dot(u, sub(b.b, b.a)) > 0 && Math.abs(cross(u, v)) <= NODE_TOLERANCE * distance(a.a, b.b) ? { a: a.a, b: b.b, bulge: 0 } : null;
  }
  if (first === null || second === null) return null;
  if (distance(first.center, second.center) > NODE_TOLERANCE || Math.abs(first.radius - second.radius) > NODE_TOLERANCE) return null;
  const sweep = first.sweep + second.sweep;
  // Half a turn at most, so every program reads the arc well.
  if (Math.sign(first.sweep) !== Math.sign(second.sweep) || Math.abs(sweep) > Math.PI + 1e-9) return null;
  return { a: a.a, b: b.b, bulge: arcSegment(first.center, first.radius, first.startAngle, sweep).bulge };
}

/** A closed edge with nothing in it: its area is less than a hair's breadth along its length. */
function isSliver(polyline: Polyline, tolerance: number): boolean {
  const segments = segmentsOf(polyline.vertices, true);
  const origin = segments[0].a;
  let area = 0;
  let length = 0;
  for (const s of segments) {
    area += cross(sub(s.a, origin), sub(s.b, origin)) / 2;
    const arc = arcOf(s);
    if (arc !== null) area += (arc.radius * arc.radius * (arc.sweep - Math.sin(arc.sweep))) / 2;
    length += segmentLength(s, arc);
  }
  return Math.abs(area) <= tolerance * length;
}

/**
 * How many times a closed edge runs around `p`, which does not lie on it: 0 outside. Summed from the angle each segment is seen under, which,
 * unlike counting crossings of a ray, has no special cases at corners.
 */
function windingOf(segments: readonly Segment[], p: Vec2): number {
  let angle = 0;
  let turns = 0;
  for (const s of segments) {
    const [a, b] = [sub(s.a, p), sub(s.b, p)];
    const side = cross(a, b);
    angle += Math.atan2(side === 0 ? 0 : side, dot(a, b));
    const arc = arcOf(s);
    // Between the arc and its chord, the arc runs around `p` once more than the chord does. On the chord counts as left of it, as above.
    if (arc !== null && arc.sweep > 0 === side < 0 && distance(p, arc.center) < arc.radius) turns += Math.sign(arc.sweep);
  }
  return Math.round(angle / TAU) + turns;
}

function boxAround(segments: readonly Segment[]): Box {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of segments) {
    const box = segmentBox(s);
    minX = Math.min(minX, box[0]);
    minY = Math.min(minY, box[1]);
    maxX = Math.max(maxX, box[2]);
    maxY = Math.max(maxY, box[3]);
  }
  return [minX, minY, maxX, maxY];
}

const inBox = (p: Vec2, box: Box): boolean => p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];

/** Numbers places, one number for all that lie within `tolerance` of each other. */
class Places {
  readonly points: Vec2[] = [];
  private readonly cells = new Map<string, number[]>();

  constructor(private readonly tolerance: number) {}

  at(p: Vec2): number {
    const [x, y] = [Math.floor(p[0] / this.tolerance), Math.floor(p[1] / this.tolerance)];
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        for (const known of this.cells.get(`${i}:${j}`) ?? []) if (distance(this.points[known], p) <= this.tolerance) return known;
      }
    }
    const key = `${x}:${y}`;
    const number = this.points.push(p) - 1;
    this.cells.set(key, [...(this.cells.get(key) ?? []), number]);
    return number;
  }
}
