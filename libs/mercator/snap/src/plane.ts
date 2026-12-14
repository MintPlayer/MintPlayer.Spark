import {
  Ellipse,
  Hatch,
  HatchArcEdge,
  HatchBoundaryPath,
  HatchLineEdge,
  BoundaryPathFlags,
  XY,
  type Draft,
  type Entity,
} from '@mintplayer/mercator-cad';
import {
  arcOf,
  closestParameter,
  distance,
  ellipseOutline,
  GEOMETRY_TOLERANCE,
  intersectSegments,
  normalizeAngle,
  pointAt,
  reverseSegment,
  segmentsOf,
  subSegment,
  TAU,
  type Segment,
  type Vec2,
} from '@mintplayer/mercator-core';
import { isOption, isPoint, type CommandIo, type CommandOption, type CommandRun } from './command-session';
import { entityPolyline } from './entity-polyline';
import { DEFAULT_PLANE_FILL, type PlaneFill } from './fill-patterns';
import { findRegion, interiorPoint, type PlaneDraft, type PlaneLoop, type PlaneSource } from './plane-region';
import type { PropertyTables } from './properties';
import { applyPlaneFill, DEFAULT_PRINT_SCALE } from './styles';

export type { PlaneDraft, PlaneLoop, PlanePiece, PlaneSource } from './plane-region';

// The Plane command (styles PRD D7, D33), Pythagoras' polygon tool: a plane is an associative HATCH, made by picking the
// lines, arcs and polyline segments of its boundary one by one, by double-clicking a line to follow the lines connected
// to it, by clicking a circle, an ellipse or a closed polyline, or by clicking inside an enclosed area.

/** Two ends closer than this are connected: what a double-click follows. */
const CONNECTED = 1e-5;

/** The chords an ellipse is drawn in per turn, as the snaps and the renderer draw it. */
const ELLIPSE_CHORDS = 128;

/**
 * An entity as a source of a boundary: the kernel's segments for a line, an arc, a circle, a polyline, and an ellipse as
 * chords. Null for anything a boundary cannot name (a spline, text, a hatch).
 */
export function planeSourceOf(entity: Entity, id: string): PlaneSource | null {
  if (entity instanceof Ellipse) {
    const turn = Math.abs(entity.endParameter - entity.startParameter);
    const whole = turn < 1e-9 || Math.abs(turn - TAU) < 1e-9;
    const outline = ellipseOutline([entity.center.x, entity.center.y], [entity.majorAxisEndPoint.x, entity.majorAxisEndPoint.y], entity.radiusRatio, entity.startParameter, entity.endParameter, ELLIPSE_CHORDS);
    const points = whole ? outline.slice(0, -1) : outline;
    return { id, segments: segmentsOf(points.map(([x, y]) => [x, y, 0] as const), whole), closed: whole };
  }
  const polyline = entityPolyline(entity);
  return polyline === null ? null : { id, segments: segmentsOf(polyline.vertices, polyline.closed), closed: polyline.closed };
}

/** A pick: a source and where it was picked. */
export interface PlanePick {
  readonly source: PlaneSource;
  readonly at: Vec2;
}

/** The source nearest `point` within `reach`, and the point of it nearest; null when none is that near. */
export function nearestSource(sources: readonly PlaneSource[], point: Vec2, reach: number): { source: PlaneSource; at: Vec2 } | null {
  let best: { source: PlaneSource; at: Vec2 } | null = null;
  let bestDistance = reach;
  for (const source of sources) {
    for (const segment of source.segments) {
      const at = pointAt(segment, closestParameter(segment, point));
      const d = distance(point, at);
      if (d <= bestDistance) {
        bestDistance = d;
        best = { source, at };
      }
    }
  }
  return best;
}

/** The position of a point on a source: the segment's index plus its parameter; and how far the point is from it. */
function locate(source: PlaneSource, p: Vec2): number {
  let best = 0;
  let bestDistance = Infinity;
  source.segments.forEach((segment, i) => {
    const t = closestParameter(segment, p);
    const d = distance(p, pointAt(segment, t));
    if (d < bestDistance) {
      bestDistance = d;
      best = i + t;
    }
  });
  return best;
}

/** The stretch of segments from position `a` forward to `b`, wrapping when `a` is past `b`. */
function walk(segments: readonly Segment[], a: number, b: number): Segment[] {
  if (a > b) return [...walk(segments, a, segments.length), ...walk(segments, 0, b)];
  const out: Segment[] = [];
  for (let i = Math.floor(a); i < segments.length && i <= b; i++) {
    const t0 = i === Math.floor(a) ? a - i : 0;
    const t1 = i + 1 > b ? b - i : 1;
    if (t1 - t0 > 1e-12) out.push(subSegment(segments[i], t0, t1));
  }
  return out;
}

/** The stretch of a source from one position to another that holds `via`: along an open one, the way round a closed one. */
function stretch(source: PlaneSource, from: number, to: number, via: number): Segment[] {
  const n = source.segments.length;
  const backward = (a: number, b: number): Segment[] => walk(source.segments, b, a).reverse().map(reverseSegment);
  if (!source.closed) return from <= to ? walk(source.segments, from, to) : backward(from, to);
  const span = (a: number, b: number): number => (((b - a) % n) + n) % n;
  return span(from, via) <= span(from, to) ? walk(source.segments, from, to) : backward(from, to);
}

/** Where two sources meet: their crossings, and the ends of what they share. */
function corners(a: PlaneSource, b: PlaneSource): Vec2[] {
  const found: Vec2[] = [];
  for (const sa of a.segments) {
    for (const sb of b.segments) {
      const meet = intersectSegments(sa, sb);
      for (const c of meet.points) found.push(c.point);
      for (const o of meet.overlaps) found.push(pointAt(sa, o.t1[0]), pointAt(sa, o.t1[1]));
    }
  }
  return found;
}

/**
 * The closed loop of picked sources, each cut between its crossings with the sources before and after it (the last
 * meets the first): Pythagoras' "each pick adds the piece between consecutive intersections". The crossing nearest the
 * two picks is the corner; the piece is the stretch that holds the pick. Null when two neighbours do not meet.
 */
export function chainLoop(picks: readonly PlanePick[]): PlaneLoop | null {
  const n = picks.length;
  if (n < 2) return null;
  const corner: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let options = corners(picks[i].source, picks[j].source);
    // Two sources meet twice to make a loop, at two different corners.
    if (n === 2 && i === 1) options = options.filter((c) => distance(c, corner[0]) > GEOMETRY_TOLERANCE);
    let best: Vec2 | null = null;
    let cost = Infinity;
    for (const c of options) {
      const d = distance(c, picks[i].at) + distance(c, picks[j].at);
      if (d < cost) {
        cost = d;
        best = c;
      }
    }
    if (best === null) return null;
    corner.push(best);
  }
  const pieces = [];
  for (let i = 0; i < n; i++) {
    const { source, at } = picks[i];
    const segments = stretch(source, locate(source, corner[(i + n - 1) % n]), locate(source, corner[i]), locate(source, at));
    if (segments.length === 0) return null;
    for (const segment of segments) pieces.push({ source: source.id, segment });
  }
  return { pieces };
}

/** A closed source (a circle, an ellipse, a closed polyline) as a plane at once; null for an open one. */
export function wholeLoop(source: PlaneSource): PlaneDraft | null {
  if (!source.closed) return null;
  const segments = source.segments;
  const seed = interiorPoint(segments);
  if (seed === null) return null;
  return { loops: [{ pieces: segments.map((segment) => ({ source: source.id, segment })) }], seeds: [seed] };
}

/** The end of an open source that is at `p`, or null. */
const endAt = (source: PlaneSource, p: Vec2): 'start' | 'end' | null => {
  if (source.closed) return null;
  if (distance(source.segments[0].a, p) <= CONNECTED) return 'start';
  if (distance(source.segments[source.segments.length - 1].b, p) <= CONNECTED) return 'end';
  return null;
};

/** The far end of an open source from the end at `p`. */
const otherEnd = (source: PlaneSource, p: Vec2): Vec2 => (endAt(source, p) === 'start' ? source.segments[source.segments.length - 1].b : source.segments[0].a);

/**
 * What a double-click follows (Pythagoras' "dubbel klikken"): from `first`, leaving by the end farther from `from`, the
 * open sources joined end to end, as long as exactly one other meets the end; each with the end it leaves by. It stops
 * at a junction, at a dead end, and where it meets a source it has had.
 */
export function followSteps(sources: readonly PlaneSource[], first: PlaneSource, from: Vec2): { source: PlaneSource; exit: Vec2 }[] {
  if (first.closed) return [{ source: first, exit: from }];
  const start = first.segments[0].a;
  const end = first.segments[first.segments.length - 1].b;
  let exit = distance(start, from) <= distance(end, from) ? end : start;
  const steps = [{ source: first, exit }];
  const had = new Set([first.id]);
  for (;;) {
    const meeting = sources.filter((s) => s.id !== steps[steps.length - 1].source.id && endAt(s, exit) !== null);
    if (meeting.length !== 1) break;
    const next = meeting[0];
    if (had.has(next.id)) break;
    had.add(next.id);
    exit = otherEnd(next, exit);
    steps.push({ source: next, exit });
  }
  return steps;
}

/** The sources a double-click follows, `first` included; see {@link followSteps}. */
export const followConnected = (sources: readonly PlaneSource[], first: PlaneSource, from: Vec2): PlaneSource[] => followSteps(sources, first, from).map((s) => s.source);

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/**
 * The hatch of a plane (D7): associative, its path naming each loop's source entities (`resolve` gives the entity of a
 * source's handle), the first loop the outer one and the others islands, one seed point each, with the fill style
 * `fill` at the drawing's scale `1:printScale`; `tables` gives the patterns that aren't built in.
 */
export function hatchFromDraft(draft: PlaneDraft, fill: PlaneFill, resolve: (id: string) => Entity, printScale = DEFAULT_PRINT_SCALE, tables?: Pick<PropertyTables, 'pattern'>): Hatch {
  const hatch = new Hatch();
  draft.loops.forEach((loop, index) => {
    const path = new HatchBoundaryPath();
    path.flags = index === 0 ? BoundaryPathFlags.External : BoundaryPathFlags.Default;
    for (const { segment } of loop.pieces) path.edges.push(edgeOf(segment));
    for (const id of unique(loop.pieces.map((p) => p.source))) path.entities.push(resolve(id));
    hatch.paths.push(path);
  });
  for (const [x, y] of draft.seeds) hatch.seedPoints.push(new XY(x, y));
  hatch.isAssociative = true;
  applyPlaneFill(hatch, fill, printScale, tables);
  return hatch;
}

/**
 * A segment as a boundary edge, run from `a` to `b`. A clockwise arc keeps its angles mirrored and its flag cleared,
 * as DXF and `draw.ts` read a hatch's arc edge.
 */
export function edgeOf(segment: Segment): HatchLineEdge | HatchArcEdge {
  const arc = arcOf(segment);
  if (arc === null) {
    const edge = new HatchLineEdge();
    edge.start = new XY(segment.a[0], segment.a[1]);
    edge.end = new XY(segment.b[0], segment.b[1]);
    return edge;
  }
  const edge = new HatchArcEdge();
  edge.center = new XY(arc.center[0], arc.center[1]);
  edge.radius = arc.radius;
  edge.counterClockWise = arc.sweep > 0;
  const from = arc.startAngle;
  const to = arc.startAngle + arc.sweep;
  edge.startAngle = normalizeAngle(arc.sweep > 0 ? from : -from);
  edge.endAngle = normalizeAngle(arc.sweep > 0 ? to : -to);
  return edge;
}

const option = (key: string, alias: string): CommandOption => ({ key, alias });
const UNDO = option('undo', 'U');
const CLOSE = option('close', 'C');

/** The distances a region search reaches for curves, in drawing units: grown until it finds an area or no more curves. */
const REGION_REACHES = [25, 100, 400, 1600];

const draftOf = (segment: Segment): Draft => {
  const arc = arcOf(segment);
  if (arc === null) return { kind: 'line', from: segment.a, to: segment.b };
  const start = arc.sweep > 0 ? arc.startAngle : arc.startAngle + arc.sweep;
  return { kind: 'arc', center: arc.center, radius: arc.radius, start, end: start + Math.abs(arc.sweep) };
};

/**
 * PLANE (Pythagoras' polygoon): pick the boundary's lines, arcs and polyline segments one by one, and close by picking
 * the first again (or Enter, or Close); Backspace takes the last pick back; a double-click follows the connected lines; a
 * click on a circle, an ellipse or a closed polyline makes a plane at once; a click inside an enclosed area finds its
 * boundary, and Ctrl with it the islands. The plane's hatch is made by the page, in the current fill style.
 */
export const plane: CommandRun = async (io: CommandIo) => {
  const picks: PlanePick[] = [];
  const finish = (): boolean => {
    const loop = chainLoop(picks);
    const seed = loop === null ? null : interiorPoint(loop.pieces.map((p) => p.segment));
    if (loop === null || seed === null) {
      io.say('planeOpen');
      return false;
    }
    io.plane('plane', { loops: [loop], seeds: [seed] });
    return true;
  };
  for (;;) {
    const answer = await io.point({
      prompt: picks.length === 0 ? 'planeFirst' : 'planeNext',
      options: picks.length === 0 ? [] : [UNDO, ...(picks.length >= 2 ? [CLOSE] : [])],
      enter: true,
      raw: true,
      preview: () => picks.flatMap((p) => p.source.segments.map(draftOf)),
    });
    if (answer === null || isOption(answer, 'close')) {
      if (picks.length < 2) return;
      if (finish()) return;
      continue;
    }
    if (isOption(answer, 'undo')) {
      picks.pop();
      continue;
    }
    if (!isPoint(answer)) continue;
    const keys = io.picked();
    const aperture = keys?.aperture ?? GEOMETRY_TOLERANCE * 10;
    const near = io.sourcesNear(answer, Math.max(aperture, REGION_REACHES[0]));
    const hit = nearestSource(near, answer, aperture);
    if (hit === null) {
      if (picks.length > 0) {
        io.say('planeNoPick');
        continue;
      }
      const draft = regionAround(io, answer, keys?.ctrl === true);
      if (draft === null) {
        io.say('planeNoArea');
        continue;
      }
      io.plane('plane', draft);
      return;
    }
    if (picks.length === 0 && hit.source.closed) {
      const whole = wholeLoop(hit.source);
      if (whole !== null) {
        io.plane('plane', whole);
        return;
      }
    }
    const last = picks[picks.length - 1];
    // The first source again closes the loop; the second click of a double-click lands on the last pick: nothing new.
    if (last?.source.id !== hit.source.id && picks.length >= 2 && picks[0].source.id === hit.source.id) {
      if (finish()) return;
      continue;
    }
    if (last?.source.id !== hit.source.id) {
      if (picks.some((p) => p.source.id === hit.source.id)) {
        io.say('planeUsed');
        continue;
      }
      picks.push({ source: hit.source, at: hit.at });
    }
    if (keys?.double === true) {
      const from = picks.length >= 2 ? nearEnd(picks[picks.length - 1].source, picks[picks.length - 2].source) : farEnd(hit.source, hit.at);
      const steps = followSteps(near, hit.source, from);
      const closed = steps.slice(1).some((s) => picks.some((p) => p.source.id === s.source.id));
      for (const [i, step] of steps.entries()) {
        const at = nearExit(step.source, step.exit);
        if (i === 0) picks[picks.length - 1] = { source: step.source, at };
        else if (!picks.some((p) => p.source.id === step.source.id)) picks.push({ source: step.source, at });
      }
      if (closed && picks.length >= 2 && finish()) return;
    }
  }
};

/** The loop around a click: the sources within growing reaches, until an enclosed area is found. */
function regionAround(io: CommandIo, point: Vec2, islands: boolean): PlaneDraft | null {
  let seen = -1;
  for (const reach of REGION_REACHES) {
    const sources = io.sourcesNear(point, reach);
    if (sources.length === seen) continue;
    seen = sources.length;
    const draft = findRegion(sources, point, islands);
    if (draft !== null) return draft;
  }
  return null;
}

/** The end of `source` farther from `p`: a double-click leaves a first pick toward the end it is nearer to. */
function farEnd(source: PlaneSource, p: Vec2): Vec2 {
  const start = source.segments[0].a;
  const end = source.segments[source.segments.length - 1].b;
  return distance(start, p) <= distance(end, p) ? end : start;
}

/** The end of `source` that is nearest `other`: where a double-click comes into it. */
function nearEnd(source: PlaneSource, other: PlaneSource): Vec2 {
  const start = source.segments[0].a;
  const end = source.segments[source.segments.length - 1].b;
  const reach = (p: Vec2): number => Math.min(...other.segments.map((s) => distance(p, pointAt(s, closestParameter(s, p)))));
  return reach(start) <= reach(end) ? start : end;
}

/** A point of the source close to the end it leaves by, which a followed pick stands for. */
function nearExit(source: PlaneSource, exit: Vec2): Vec2 {
  const first = source.segments[0];
  const last = source.segments[source.segments.length - 1];
  if (distance(last.b, exit) <= distance(first.a, exit)) return pointAt(last, 0.99);
  return pointAt(first, 0.01);
}
