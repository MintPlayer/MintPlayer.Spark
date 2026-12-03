import { arcBounds, bulgeToArc, ccwSweep, type Entity, type PolylineVertex, type Vec2 } from '@mintplayer/mercator-core';

/** What an entity is made of, as far as snapping and picking are concerned. */
export type Primitive =
  | { k: 'point'; p: Vec2; kind: 'node' | 'insertion' }
  | { k: 'segment'; a: Vec2; b: Vec2 }
  /** A counter-clockwise arc; `full` for a circle, which has no ends. */
  | { k: 'arc'; c: Vec2; r: number; start: number; end: number; full: boolean };

/**
 * Polylines and hatch loops are indexed in runs of this many segments, so a long road edge or a hatch with 10k
 * boundary vertices doesn't make every query near it walk all its segments (S2).
 */
export const RUN = 32;

/** The index items of an entity: -1 for the whole entity, or `loop * 65536 + run` for a run of a polyline or loop. */
export function* items(entity: Entity): Generator<number> {
  const loops = vertexLoops(entity);
  if (!loops) {
    yield -1;
    return;
  }
  for (let l = 0; l < loops.length; l++) {
    const segments = loops[l].closed ? loops[l].vertices.length : loops[l].vertices.length - 1;
    for (let run = 0; run * RUN < Math.max(segments, 1); run++) yield l * 65536 + run;
  }
}

function vertexLoops(entity: Entity): { vertices: readonly PolylineVertex[]; closed: boolean }[] | null {
  if (entity.type === 'polyline') return [{ vertices: entity.vertices, closed: !!entity.closed }];
  if (entity.type === 'hatch') return entity.loops.map((vertices) => ({ vertices, closed: true }));
  return null;
}

/** The primitives of one index item of an entity. */
export function primitives(entity: Entity, item: number, out: Primitive[] = []): Primitive[] {
  switch (entity.type) {
    case 'point':
      out.push({ k: 'point', p: [entity.at[0], entity.at[1]], kind: 'node' });
      break;
    case 'text':
      out.push({ k: 'point', p: [entity.at[0], entity.at[1]], kind: 'insertion' });
      break;
    case 'line':
      out.push({ k: 'segment', a: [entity.a[0], entity.a[1]], b: [entity.b[0], entity.b[1]] });
      break;
    case 'arc':
      out.push({ k: 'arc', c: [entity.center[0], entity.center[1]], r: entity.radius, start: entity.start, end: entity.end, full: false });
      break;
    case 'circle':
      out.push({ k: 'arc', c: [entity.center[0], entity.center[1]], r: entity.radius, start: 0, end: 2 * Math.PI, full: true });
      break;
    case 'polyline':
    case 'hatch': {
      const loops = vertexLoops(entity)!;
      const loop = loops[Math.floor(item / 65536)];
      const run = item % 65536;
      const n = loop.vertices.length;
      const segments = loop.closed ? n : n - 1;
      if (segments < 1) {
        if (n === 1) out.push({ k: 'point', p: [loop.vertices[0][0], loop.vertices[0][1]], kind: 'node' });
        break;
      }
      for (let i = run * RUN; i < Math.min(segments, (run + 1) * RUN); i++) {
        const v = loop.vertices[i];
        const w = loop.vertices[(i + 1) % n];
        const a: Vec2 = [v[0], v[1]];
        const b: Vec2 = [w[0], w[1]];
        const arc = bulgeToArc(a, b, v[2]);
        if (arc) out.push({ k: 'arc', c: arc.center, r: arc.radius, start: arc.start, end: arc.end, full: false });
        else out.push({ k: 'segment', a, b });
      }
      break;
    }
    case 'unknown':
      break;
  }
  return out;
}

/** The box of one index item, or null when it has no geometry to snap to. */
export function itemBounds(entity: Entity, item: number): [number, number, number, number] | null {
  if (entity.type === 'text') {
    // The insertion point is what snaps; picking uses a circle about it as big as the text could be.
    const reach = entity.height * (entity.value.length * (entity.widthFactor ?? 1) + 1);
    return [entity.at[0] - reach, entity.at[1] - reach, entity.at[0] + reach, entity.at[1] + reach];
  }
  if (entity.type === 'unknown') {
    if (!entity.extents) return null;
    const [min, max] = entity.extents;
    return [min[0], min[1], max[0], max[1]];
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of primitives(entity, item)) {
    if (p.k === 'point') {
      minX = Math.min(minX, p.p[0]);
      minY = Math.min(minY, p.p[1]);
      maxX = Math.max(maxX, p.p[0]);
      maxY = Math.max(maxY, p.p[1]);
    } else if (p.k === 'segment') {
      minX = Math.min(minX, p.a[0], p.b[0]);
      minY = Math.min(minY, p.a[1], p.b[1]);
      maxX = Math.max(maxX, p.a[0], p.b[0]);
      maxY = Math.max(maxY, p.a[1], p.b[1]);
    } else {
      const [lo, hi] = p.full ? [[p.c[0] - p.r, p.c[1] - p.r], [p.c[0] + p.r, p.c[1] + p.r]] : arcBounds({ center: p.c, radius: p.r, start: p.start, end: p.end });
      minX = Math.min(minX, lo[0]);
      minY = Math.min(minY, lo[1]);
      maxX = Math.max(maxX, hi[0]);
      maxY = Math.max(maxY, hi[1]);
    }
  }
  return minX === Infinity ? null : [minX, minY, maxX, maxY];
}

/** The angle halfway along a counter-clockwise arc. */
export const arcMiddle = (start: number, end: number): number => start + ccwSweep(start, end) / 2;
