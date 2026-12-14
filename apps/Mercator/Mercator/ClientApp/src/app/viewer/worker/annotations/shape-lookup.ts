import type { ShapeGeometry, ShapeLookup } from '@mintplayer/mercator-annotate';
import { Arc, Circle, Line, LwPolyline, Point, type Entity } from '@mintplayer/mercator-cad';
import type { StylesHost } from '../../styles/styles-host';
import { locate } from './apply-annotate';

// The geometry of the shapes a dimension follows (D6), as the builder's `ShapeLookup` wants it. A shape that is moved in the command
// being made is given by the caller (`moved`): the drawing does not hold its new place yet.

/** The geometry of one entity; undefined for a kind that a reference cannot name. */
export function geometryOf(entity: Entity): ShapeGeometry | undefined {
  if (entity instanceof Arc) return { kind: 'arc', center: [entity.center.x, entity.center.y], radius: entity.radius, start: entity.startAngle, end: entity.endAngle };
  if (entity instanceof Circle) return { kind: 'circle', center: [entity.center.x, entity.center.y], radius: entity.radius };
  if (entity instanceof Line) return { kind: 'line', a: [entity.startPoint.x, entity.startPoint.y], b: [entity.endPoint.x, entity.endPoint.y] };
  if (entity instanceof Point) return { kind: 'point', at: [entity.location.x, entity.location.y] };
  if (entity instanceof LwPolyline) {
    return { kind: 'polyline', points: entity.vertices.map((v) => [v.location.x, v.location.y] as const), closed: (entity.flags & 1) !== 0, bulges: entity.vertices.map((v) => v.bulge) };
  }
  return undefined;
}

/** The lookup over these shape ids: read from the drawing (every cell is searched for one that is not in memory), the moved ones first. */
export async function shapeLookupOf(host: StylesHost, ids: Iterable<string>, moved: ReadonlyMap<string, Entity> = new Map()): Promise<ShapeLookup> {
  const found = new Map<string, ShapeGeometry>();
  for (const id of new Set(ids)) {
    const entity = moved.get(id) ?? (await host.readShapes(await locate(host, id), false))[0]?.entity;
    const geometry = entity === undefined ? undefined : geometryOf(entity);
    if (geometry !== undefined) found.set(id, geometry);
  }
  return { shape: (id) => found.get(id) };
}
