import {
  Arc,
  Circle,
  Ellipse,
  Entity,
  Line,
  LwPolyline,
  LwPolylineFlags,
  PartEncoder,
  Point,
  readKeyValues,
  Solid,
  STYLE_APP,
  type CadDocument,
  type Draft,
  type RecordObject,
} from '@mintplayer/mercator-cad';
import type { StyleDrawingData, StyleShapeData } from '@mintplayer/mercator-snap';

// A style drawing read as the plain data the library works on (styles PRD D23): its layers with their STYLE_APP pairs,
// its shapes as drafts with their roles, and the original records of the shapes, which a symbol's block is built from so
// that a SOLID or a colour survives (a `Draft` has no solid).

const hex = (handle: number): string => handle.toString(16).toUpperCase();

/** A shape as a draft, or null for a kind the library's items do not hold (an INSERT, a HATCH, text). */
export function draftOf(entity: Entity): Draft | null {
  if (entity instanceof Point) return { kind: 'point', at: [entity.location.x, entity.location.y] };
  if (entity instanceof Line) return { kind: 'line', from: [entity.startPoint.x, entity.startPoint.y], to: [entity.endPoint.x, entity.endPoint.y] };
  if (entity instanceof Circle) return { kind: 'circle', center: [entity.center.x, entity.center.y], radius: entity.radius };
  if (entity instanceof Arc) return { kind: 'arc', center: [entity.center.x, entity.center.y], radius: entity.radius, start: entity.startAngle, end: entity.endAngle };
  if (entity instanceof LwPolyline) {
    return {
      kind: 'polyline',
      vertices: entity.vertices.map((v) => [v.location.x, v.location.y, v.bulge] as const),
      closed: (entity.flags & LwPolylineFlags.Closed) !== 0,
    };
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
  if (entity instanceof Solid) {
    // A SOLID's corners go 1, 2, 4, 3 around it; a triangle repeats its third.
    const corners = [entity.firstCorner, entity.secondCorner, entity.fourthCorner, entity.thirdCorner].filter(
      (c, i, all) => i === 0 || c.x !== all[i - 1].x || c.y !== all[i - 1].y,
    );
    return { kind: 'polyline', vertices: corners.map((c) => [c.x, c.y, 0] as const), closed: true };
  }
  return null;
}

/** A style drawing's data, and the records of its shapes by shape handle. */
export interface ReadStyleDrawing {
  readonly data: StyleDrawingData;
  readonly records: Record<string, [string, RecordObject][]>;
}

/** Reads a whole style drawing: `id` is its key, `version` what a copy of its items compares against (D25). */
export function readStyleDrawing(id: string, name: string, version: string, document: CadDocument): ReadStyleDrawing {
  const layers = document.layers.entries().map((layer) => ({ handle: hex(layer.handle), name: layer.name, settings: readKeyValues(layer, STYLE_APP) }));
  const shapes: StyleShapeData[] = [];
  const records: Record<string, [string, RecordObject][]> = {};
  const encoder = new PartEncoder();
  const model = document.modelSpace();
  for (const entity of model === null ? [] : model.entities) {
    const draft = draftOf(entity);
    if (draft === null || entity.layer === null) continue;
    const role = readKeyValues(entity, STYLE_APP).get('role');
    const handle = hex(entity.handle);
    shapes.push({
      handle,
      layer: hex(entity.layer.handle),
      draft,
      role: role === 'hotspot' || role === 'snap' ? role : null,
      byLayer: {
        color: entity.color.isByLayer,
        lineType: entity.lineType === null || entity.lineType.name.toUpperCase() === 'BYLAYER',
        lineWeight: entity.lineWeight === -1,
      },
    });
    records[handle] = encoder.entity(entity, 0);
  }
  return { data: { id, name, version, layers, shapes }, records };
}
