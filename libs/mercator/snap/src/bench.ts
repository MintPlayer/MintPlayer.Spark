import { seededRandom, type Entity, type Vec2 } from '@mintplayer/mercator-core';
import { SnapIndex } from './snap-index';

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
 * S2's benchmark, shared by the node test and the browser's lab page: build the index over `entities`, then time
 * `queries` cursor moves near geometry, each a snap query with every object snap on and a `from` point, so
 * perpendicular, tangent and intersection are all computed. `radius` is the snap tolerance in metres: 10 px at a zoom of
 * 2 cm per pixel by default.
 */
export function benchSnap(entities: ReadonlyMap<string, Entity>, queries = 10_000, radius = 0.2, seed = 7): SnapBenchResult {
  const random = seededRandom(seed);
  const t0 = performance.now();
  const index = new SnapIndex(entities);
  const buildMs = performance.now() - t0;

  const all = [...entities.values()];
  const cursors: Vec2[] = [];
  for (let i = 0; i < queries; i++) {
    const [x, y] = anchor(all[Math.floor(random() * all.length)]);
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

/** A point on the entity, to put a cursor near. */
function anchor(entity: Entity): Vec2 {
  switch (entity.type) {
    case 'point':
    case 'text':
      return [entity.at[0], entity.at[1]];
    case 'line':
      return [entity.a[0], entity.a[1]];
    case 'polyline':
      return [entity.vertices[0][0], entity.vertices[0][1]];
    case 'arc':
      return [entity.center[0] + entity.radius * Math.cos(entity.start), entity.center[1] + entity.radius * Math.sin(entity.start)];
    case 'circle':
      return [entity.center[0] + entity.radius, entity.center[1]];
    case 'hatch':
      return [entity.loops[0][0][0], entity.loops[0][0][1]];
    case 'unknown':
      return entity.extents ? entity.extents[0] : [0, 0];
  }
}
