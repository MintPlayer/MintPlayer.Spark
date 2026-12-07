import {
  Arc,
  Circle,
  Ellipse,
  Line,
  LineWeightType,
  LwPolyline,
  Point,
  readKeyValues,
  Spline,
  STYLE_APP,
  type Draft,
  type Entity,
} from '@mintplayer/mercator-cad';
import type { StyleDrawingData, StyleLayerData, StyleShapeData } from './styles-library';

// A style drawing as the worker reads it (docs/mercator_styles_symbols_PRD.md D23): the entities of its cells and edit
// layers become `StyleShapeData`, so `styleItems` can list the items and check them. Plain functions on decoded entities,
// as nodes.ts's are; the worker gives them the entities and the layer records' settings.

/** The handle of an object as the head's records and the cells' names write it. */
const hex = (handle: number): string => handle.toString(16).toUpperCase();

/**
 * The geometry of an entity as a draft, or null for an entity an item cannot hold (text, hatches, inserts). An ellipse and
 * a spline are kept, so an item that holds one is listed (a pattern skips them, `PatternPlan.skipped`).
 */
export function draftOfEntity(entity: Entity): Draft | null {
  if (entity instanceof Point) return { kind: 'point', at: [entity.location.x, entity.location.y] };
  if (entity instanceof Line) return { kind: 'line', from: [entity.startPoint.x, entity.startPoint.y], to: [entity.endPoint.x, entity.endPoint.y] };
  if (entity instanceof Arc) return { kind: 'arc', center: [entity.center.x, entity.center.y], radius: entity.radius, start: entity.startAngle, end: entity.endAngle };
  if (entity instanceof Circle) return { kind: 'circle', center: [entity.center.x, entity.center.y], radius: entity.radius };
  if (entity instanceof LwPolyline) {
    return { kind: 'polyline', vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const), closed: entity.isClosed };
  }
  if (entity instanceof Ellipse) {
    return {
      kind: 'ellipse',
      center: [entity.center.x, entity.center.y],
      major: [entity.majorAxisEndPoint.x, entity.majorAxisEndPoint.y],
      ratio: entity.radiusRatio,
      start: entity.startParameter,
      end: entity.endParameter,
    };
  }
  if (entity instanceof Spline) {
    const through = entity.fitPoints.length > 0 ? entity.fitPoints : entity.controlPoints;
    return { kind: 'spline', fit: through.map((p) => [p.x, p.y] as const), closed: false };
  }
  return null;
}

/** The role of a hotspot or snap point: a POINT's STYLE_APP `role`, or null. */
function roleOf(entity: Entity): 'hotspot' | 'snap' | null {
  if (!(entity instanceof Point)) return null;
  const role = readKeyValues(entity, STYLE_APP).get('role');
  return role === 'hotspot' || role === 'snap' ? role : null;
}

/** An entity as a shape of its layer, or null when it has no layer or no geometry an item holds. */
export function styleShapeOf(entity: Entity): StyleShapeData | null {
  const draft = draftOfEntity(entity);
  if (draft === null || entity.layer === null) return null;
  return {
    handle: hex(entity.handle),
    layer: hex(entity.layer.handle),
    draft,
    role: roleOf(entity),
    byLayer: { color: entity.color.isByLayer, lineType: entity.lineType === null || entity.lineType.name.toUpperCase() === 'BYLAYER', lineWeight: entity.lineWeight === LineWeightType.ByLayer },
  };
}

/**
 * The style drawing's data: its layers (with the settings the head's records carry) and its entities' shapes. `id` and
 * `version` name the drawing as a copy's source does (D25).
 */
export function styleDrawingData(id: string, name: string, version: string, layers: readonly StyleLayerData[], entities: Iterable<Entity>): StyleDrawingData {
  const shapes: StyleShapeData[] = [];
  for (const entity of entities) {
    const shape = styleShapeOf(entity);
    if (shape !== null) shapes.push(shape);
  }
  return { id, name, version, layers, shapes };
}
