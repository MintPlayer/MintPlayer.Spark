import { polar, type Vec2 } from '@mintplayer/mercator-core';
import { Circle, seededRandom, syntheticSurvey, XYZ, type CadDocument, type Entity } from '@mintplayer/mercator-cad';
import { DrawContext } from '@mintplayer/mercator-render';
import { packSnaps, SnapCellSet } from './cell-snaps';
import type { MeasureContext } from './measure-tool';
import { EntityGeometry, type Primitive } from './primitives';
import { SnapIndex } from './snap-index';
import { StationFinder } from './station-finder';

export interface SnapBenchResult {
  entities: number;
  buildMs: number;
  /** Per cursor move, in milliseconds. */
  query: { p50: number; p95: number; max: number };
  /** The same with 1,000 edited entities waiting in the overlay. */
  queryWithOverlay: { p50: number; p95: number; max: number };
  compactMs: number;
  /** How many queries found a snap, as a sanity check that the cursors were near geometry. */
  hits: number;
  queries: number;
}

/**
 * S2's benchmark, shared by the node test and the browser's lab page: build the index over the model space, then time
 * `queries` cursor moves near geometry, each a snap query with every object snap on and a `from` point, so
 * perpendicular, tangent and intersection are all computed. `radius` is the snap tolerance in metres: 10 px at a zoom of
 * 2 cm per pixel by default. Ids are the entities' handles in hex.
 */
export function benchSnap(document: CadDocument, queries = 10_000, radius = 0.2, seed = 7): SnapBenchResult {
  const random = seededRandom(seed);
  const geometry = new EntityGeometry(new DrawContext(document));
  const entities = new Map<string, Entity>((document.modelSpace()?.entities ?? []).map((e) => [e.handle.toString(16), e]));
  const t0 = performance.now();
  const index = new SnapIndex(geometry, entities);
  const buildMs = performance.now() - t0;

  const all = [...entities.values()];
  const cursors: Vec2[] = [];
  for (let i = 0; i < queries; i++) {
    const [x, y] = anchor(geometry.primitives(all[Math.floor(random() * all.length)], 0)[0]);
    cursors.push([x + (random() - 0.5) * radius, y + (random() - 0.5) * radius]);
  }

  let hits = 0;
  const run = (): { p50: number; p95: number; max: number } => {
    const times = new Float64Array(cursors.length);
    let from: Vec2 = cursors[0];
    for (let i = 0; i < cursors.length; i++) {
      const s = performance.now();
      const result = index.snap(cursors[i], radius, { from });
      times[i] = performance.now() - s;
      if (result) hits++;
      from = cursors[i];
    }
    times.sort();
    return { p50: times[Math.floor(times.length * 0.5)], p95: times[Math.floor(times.length * 0.95)], max: times[times.length - 1] };
  };

  const query = run();
  const ids = [...entities.keys()];
  for (let i = 0; i < 1_000; i++) {
    const id = ids[Math.floor(random() * ids.length)];
    index.upsert(id, entities.get(id)!);
  }
  const queryWithOverlay = run();
  const c0 = performance.now();
  index.compact();
  const compactMs = performance.now() - c0;
  return { entities: entities.size, buildMs, query, queryWithOverlay, compactMs, hits, queries: queries * 2 };
}

/** A point on a primitive, to put a cursor near. */
function anchor(p: Primitive | undefined): Vec2 {
  if (p === undefined) return [0, 0];
  if (p.k === 'point') return p.p;
  if (p.k === 'segment') return p.a;
  return polar(p.c, p.start, p.r);
}

export interface StationBenchResult {
  entities: number;
  /** The crossings the circle has in the dense drawing. */
  crossings: number;
  /** One hover's snap, as the page asks it (all object snaps, through the cells' set), in milliseconds. */
  snap: { p50: number; p95: number };
  /** The same hover with its station: the snap carries its curve, so this is the snap and the neighbours of a segment. */
  hoverOnLine: { p50: number; p95: number };
  /** The first hover on a circle, which finds its crossings: the cost of one snap query, about (S2). */
  circleFirst: { p50: number; p95: number };
  /** Every later hover on the same circle: its crossings are kept. */
  circleKept: { p50: number; p95: number };
}

const percentile = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
};

/**
 * S2's second benchmark (point-on-shape PRD): a dense drawing, `count` entities in a square of `size` metres, with a circle of
 * radius `radius` across it. Times one hover's snap, the hover's station on a line, and a circle's crossings, found on the
 * first hover and kept for the rest.
 */
export function benchStations(count = 20_000, size = 150, radius = 60, seed = 7): StationBenchResult {
  const random = seededRandom(seed);
  const [ox, oy] = [150_000, 170_000];
  const document = syntheticSurvey(count, { size });
  const circle = new Circle();
  circle.center = new XYZ(ox + size / 2, oy + size / 2, 0);
  circle.radius = radius;
  const model = document.modelSpace()!;
  circle.layer = document.layers.get('0') ?? null;
  circle.owner = model;
  model.entities.push(circle);
  const entities = model.entities.map((e): [string, Entity] => [e === circle ? 'circle' : e.handle.toString(16), e]);
  const geometry = new EntityGeometry(new DrawContext(document), 'all');
  const snaps = new SnapCellSet();
  snaps.add(0, packSnaps(geometry, entities));
  const context: MeasureContext = { radius: 0.2, snaps, drawn: [0] };

  const finder = new StationFinder();
  const onCircle = (angle: number) => [circle.center.x + radius * Math.cos(angle), circle.center.y + radius * Math.sin(angle)] as const;
  const snapTimes: number[] = [];
  const lineTimes: number[] = [];
  const all = entities.filter(([id]) => id !== 'circle').map(([, e]) => e);
  for (let i = 0; i < 400; i++) {
    const [x, y] = anchor(geometry.primitives(all[Math.floor(random() * all.length)], 0)[0]);
    const cursor: [number, number] = [x + (random() - 0.5) * 0.2, y + (random() - 0.5) * 0.2];
    const t0 = performance.now();
    const snap = snaps.snap(cursor, context.radius, { from: cursor }, context.drawn);
    snapTimes.push(performance.now() - t0);
    const t1 = performance.now();
    const hit = snaps.snap(cursor, context.radius, { from: cursor }, context.drawn);
    if (hit?.on !== undefined) finder.stationFor(hit.on, hit.point, context);
    lineTimes.push(performance.now() - t1);
    void snap;
  }
  const first: number[] = [];
  const kept: number[] = [];
  let crossings = 0;
  for (let i = 0; i < 60; i++) {
    const point = onCircle(random() * Math.PI * 2);
    const hit = snaps.snap(point, 0.2, { kinds: new Set(['nearest' as const]) }, context.drawn);
    if (hit?.on === undefined) continue;
    const cold = new StationFinder();
    const t0 = performance.now();
    const station = cold.stationFor(hit.on, hit.point, context);
    first.push(performance.now() - t0);
    if (station !== null) crossings = Math.max(crossings, 1);
    const t1 = performance.now();
    cold.stationFor(hit.on, hit.point, context);
    kept.push(performance.now() - t1);
  }
  return {
    entities: entities.length,
    crossings,
    snap: { p50: percentile(snapTimes, 0.5), p95: percentile(snapTimes, 0.95) },
    hoverOnLine: { p50: percentile(lineTimes, 0.5), p95: percentile(lineTimes, 0.95) },
    circleFirst: { p50: percentile(first, 0.5), p95: percentile(first, 0.95) },
    circleKept: { p50: percentile(kept, 0.5), p95: percentile(kept, 0.95) },
  };
}
